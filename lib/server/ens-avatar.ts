import sharp from "sharp";
import { normalize } from "viem/ens";

import { readCappedBytes } from "@/lib/server/memo";

/** The most bytes read from the ENS metadata service for one avatar. */
const MAX_AVATAR_BYTES = 5 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 10_000;
/** Avatars render at 56px at most, so 160px stays sharp on dense screens. */
const AVATAR_SIZE_PX = 160;
/**
 * Bound the work a small but highly compressible image can cause. Sharp
 * counts every frame of an animation against its pixel limit, so frames and
 * whole animations get separate budgets, and frames are counted too, since
 * many tiny ones cost time without adding pixels. An animation past either
 * budget is shown as its first frame. The timeout covers whatever gets
 * through.
 */
const MAX_FRAME_PIXELS = 4096 * 4096;
const MAX_ANIMATION_PIXELS = 4 * MAX_FRAME_PIXELS;
const MAX_FRAMES = 300;
const RESIZE_TIMEOUT_SECONDS = 5;

/**
 * Kept for ten minutes: a missing or broken avatar, so a page full of them
 * doesn't send every visitor's requests on to the metadata service, and an
 * original Sharp couldn't shrink in time, so a busy moment isn't cached for
 * a week. Either clears soon after the cause does.
 */
const BRIEF_CACHE = "public, s-maxage=600";
/** Avatars rarely change: a day in browsers, a week at the CDN. */
const IMAGE_CACHE =
  "public, max-age=86400, s-maxage=604800, stale-while-revalidate=1209600";

/**
 * Shrinks a raster avatar to an AVATAR_SIZE_PX square WebP, keeping
 * animation within the animation budgets. Returns null when the original
 * should be served as is: SVGs (vector, and would rasterise at their
 * intrinsic size), images whose frames exceed the pixel limit, and images
 * that wouldn't get smaller. Throws when Sharp can't decode the image or runs
 * out of time. The limits are a parameter so tests can exercise them with
 * small images.
 */
export async function resizeAvatar(
  image: Uint8Array,
  contentType: string,
  limits = {
    frame: MAX_FRAME_PIXELS,
    animation: MAX_ANIMATION_PIXELS,
    frames: MAX_FRAMES,
  }
): Promise<Buffer | null> {
  if (contentType === "image/svg+xml") return null;
  // Read from the header, without decoding: one frame's size, and how many.
  const { width = 0, height = 0, pages = 1 } = await sharp(image).metadata();
  const frame = width * height;
  if (frame > limits.frame) return null;
  const animated =
    pages > 1 && pages <= limits.frames && frame * pages <= limits.animation;
  const resized = await sharp(image, {
    animated,
    limitInputPixels: animated ? limits.animation : limits.frame,
  })
    // Re-encoding drops EXIF, so apply its orientation to the pixels first.
    .autoOrient()
    .timeout({ seconds: RESIZE_TIMEOUT_SECONDS })
    .resize(AVATAR_SIZE_PX, AVATAR_SIZE_PX, {
      fit: "cover",
      withoutEnlargement: true,
    })
    .webp({ quality: 80 })
    .toBuffer();
  return resized.length < image.length ? resized : null;
}

/** The avatar's bytes and type from the ENS metadata service, or null. */
async function fetchAvatar(
  name: string
): Promise<{ image: Uint8Array<ArrayBuffer>; contentType: string } | null> {
  const res = await fetch(
    new URL(
      `/mainnet/avatar/${encodeURIComponent(name)}`,
      "https://metadata.ens.domains"
    ),
    { redirect: "error", signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) }
  );
  const contentType = res.headers
    .get("content-type")
    ?.split(";")[0]
    .trim()
    .toLowerCase();
  if (!res.ok || !contentType?.startsWith("image/")) {
    await res.body?.cancel();
    return null;
  }
  try {
    return { image: await readCappedBytes(res, MAX_AVATAR_BYTES), contentType };
  } catch {
    // Over MAX_AVATAR_BYTES, or the download broke off: no avatar to show.
    await res.body?.cancel().catch(() => {});
    return null;
  }
}

const notFound = () =>
  Response.json(
    { error: "This name has no avatar." },
    { status: 404, headers: { "Cache-Control": BRIEF_CACHE } }
  );

/**
 * An ENS name's avatar, as a response: the image from the ENS metadata
 * service, shrunk to a 160px WebP when that makes it smaller.
 *
 * The avatar record is set by the name's owner and can point anywhere, so
 * this never fetches it. It asks only the ENS metadata service, refusing
 * redirects; the service resolves the record (NFTs, IPFS, URLs) and returns
 * the image. SVGs and images Sharp can't shrink are served as they came,
 * with headers that stop them running as a page if opened directly.
 *
 * Each request the CDN hasn't cached fetches and resizes again, so the route
 * rate-limits callers.
 */
export async function ensAvatarResponse(rawName: string): Promise<Response> {
  let name: string;
  try {
    name = normalize(rawName);
  } catch {
    name = "";
  }
  if (!name) {
    return Response.json({ error: "Invalid ENS name." }, { status: 400 });
  }

  let avatar: Awaited<ReturnType<typeof fetchAvatar>>;
  try {
    avatar = await fetchAvatar(name);
  } catch (e) {
    console.error("ENS avatar:", e);
    return notFound();
  }
  if (!avatar) return notFound();

  let resized: Buffer | null;
  let cache = IMAGE_CACHE;
  try {
    resized = await resizeAvatar(avatar.image, avatar.contentType);
  } catch {
    // Undecodable, or out of time: serve the original, but only briefly, in
    // case the next try fits.
    resized = null;
    cache = BRIEF_CACHE;
  }
  return new Response(resized ? new Uint8Array(resized) : avatar.image, {
    headers: {
      "Content-Type": resized ? "image/webp" : avatar.contentType,
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "Cache-Control": cache,
    },
  });
}
