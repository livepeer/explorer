import sharp from "sharp";

import { ensAvatarResponse, resizeAvatar } from "./ens-avatar";

const originalFetch = global.fetch;
const fetchMock = jest.fn() as jest.MockedFunction<typeof fetch>;

const serve = (body: BodyInit, contentType: string, status = 200) =>
  fetchMock.mockResolvedValue(
    new Response(body, { status, headers: { "content-type": contentType } })
  );

const bodyOf = async (res: Response) => Buffer.from(await res.arrayBuffer());

/** A 400px GIF of three frames (red, green, blue): 160K pixels each. */
const threeFrames = async () => {
  const frames = await Promise.all(
    ["#f00", "#0f0", "#00f"].map((background) =>
      sharp({ create: { width: 400, height: 400, channels: 3, background } })
        .png()
        .toBuffer()
    )
  );
  return sharp(frames, { join: { animated: true } })
    .gif()
    .toBuffer();
};

describe("ensAvatarResponse", () => {
  beforeEach(() => {
    fetchMock.mockReset();
    global.fetch = fetchMock;
  });

  afterAll(() => {
    global.fetch = originalFetch;
  });

  it("asks only the ENS metadata service, refusing redirects", async () => {
    const image = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
    serve(image, "image/png");

    const res = await ensAvatarResponse("alice.eth");

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, options] = fetchMock.mock.calls[0];
    expect(url.toString()).toBe(
      "https://metadata.ens.domains/mainnet/avatar/alice.eth"
    );
    expect(options).toEqual(
      expect.objectContaining({
        redirect: "error",
        signal: expect.any(AbortSignal),
      })
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("content-security-policy")).toBe(
      "default-src 'none'; sandbox"
    );
    expect(await bodyOf(res)).toEqual(image);
  });

  it("normalizes the name before asking", async () => {
    serve(Buffer.from([0x89, 0x50, 0x4e, 0x47]), "image/png");

    await ensAvatarResponse("Alice.eth");

    expect(fetchMock.mock.calls[0][0].toString()).toBe(
      "https://metadata.ens.domains/mainnet/avatar/alice.eth"
    );
  });

  it("percent-encodes a non-ASCII name for the metadata service", async () => {
    serve(Buffer.from([0x89, 0x50, 0x4e, 0x47]), "image/png");

    await ensAvatarResponse("🔥.eth");

    expect(fetchMock.mock.calls[0][0].toString()).toBe(
      "https://metadata.ens.domains/mainnet/avatar/%F0%9F%94%A5.eth"
    );
  });

  it.each(["", "has space.eth", "two..dots.eth"])(
    "rejects the invalid name %j without fetching",
    async (name) => {
      const res = await ensAvatarResponse(name);
      expect(res.status).toBe(400);
      expect(fetchMock).not.toHaveBeenCalled();
    }
  );

  it("serves large raster avatars as 160px WebP", async () => {
    const image = await sharp({
      create: {
        width: 704,
        height: 704,
        channels: 3,
        background: "#000",
        noise: { type: "gaussian", mean: 128, sigma: 30 },
      },
    })
      .png()
      .toBuffer();
    serve(image, "image/png");

    const res = await ensAvatarResponse("alice.eth");

    expect(res.headers.get("content-type")).toBe("image/webp");
    expect(res.headers.get("content-security-policy")).toBe(
      "default-src 'none'; sandbox"
    );
    expect(res.headers.get("cache-control")).toContain("s-maxage=604800");
    const body = await bodyOf(res);
    expect(body.length).toBeLessThan(image.length);
    expect(await sharp(body).metadata()).toEqual(
      expect.objectContaining({ format: "webp", width: 160, height: 160 })
    );
  });

  it("keeps animated avatars animated", async () => {
    serve(await threeFrames(), "image/gif");

    const res = await ensAvatarResponse("alice.eth");

    expect(res.headers.get("content-type")).toBe("image/webp");
    expect(
      await sharp(await bodyOf(res), { animated: true }).metadata()
    ).toEqual(
      expect.objectContaining({
        format: "webp",
        width: 160,
        pageHeight: 160,
        pages: 3,
      })
    );
  });

  it("serves SVG avatars unchanged", async () => {
    const image = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><rect width="24" height="24"/></svg>'
    );
    serve(image, "image/svg+xml");

    const res = await ensAvatarResponse("alice.eth");

    expect(res.headers.get("content-type")).toBe("image/svg+xml");
    expect(await bodyOf(res)).toEqual(image);
  });

  it("applies EXIF orientation before re-encoding", async () => {
    // Stored as 400x200, left half red and right half blue. Orientation 6
    // displays it rotated 90° clockwise: red on top, blue at the bottom.
    const red = await sharp({
      create: { width: 200, height: 200, channels: 3, background: "#f00" },
    })
      .png()
      .toBuffer();
    const image = await sharp({
      create: { width: 400, height: 200, channels: 3, background: "#00f" },
    })
      .composite([{ input: red, left: 0, top: 0 }])
      .jpeg()
      .withMetadata({ orientation: 6 })
      .toBuffer();
    serve(image, "image/jpeg");

    const res = await ensAvatarResponse("alice.eth");

    expect(res.headers.get("content-type")).toBe("image/webp");
    const { data, info } = await sharp(await bodyOf(res))
      .raw()
      .toBuffer({ resolveWithObject: true });
    const pixel = (x: number, y: number) => {
      const i = (y * info.width + x) * info.channels;
      return { r: data[i], b: data[i + 2] };
    };
    const top = pixel(80, 5);
    const bottom = pixel(80, info.height - 5);
    expect(top.r).toBeGreaterThan(200);
    expect(top.b).toBeLessThan(50);
    expect(bottom.b).toBeGreaterThan(200);
    expect(bottom.r).toBeLessThan(50);
  });

  it("serves images over the pixel limit unchanged", async () => {
    const image = await sharp({
      create: { width: 4200, height: 4200, channels: 3, background: "#888" },
    })
      .png()
      .toBuffer();
    serve(image, "image/png");

    const res = await ensAvatarResponse("alice.eth");

    expect(res.headers.get("content-type")).toBe("image/png");
    expect(await bodyOf(res)).toEqual(image);
  });

  it("serves an image Sharp can't read as it came, cached briefly", async () => {
    const image = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
    serve(image, "image/png");

    const res = await ensAvatarResponse("alice.eth");

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("cache-control")).toBe("public, s-maxage=600");
    expect(await bodyOf(res)).toEqual(image);
  });

  it("answers 404 when the name has no avatar", async () => {
    serve(JSON.stringify({ message: "not found" }), "application/json", 404);

    const res = await ensAvatarResponse("alice.eth");

    expect(res.status).toBe(404);
    expect(res.headers.get("cache-control")).toBe("public, s-maxage=600");
  });

  it("rejects non-image responses", async () => {
    serve("not an image", "text/html");

    const res = await ensAvatarResponse("alice.eth");

    expect(res.status).toBe(404);
  });

  it("rejects image bodies that exceed the byte limit", async () => {
    serve(new Uint8Array(5 * 1024 * 1024 + 1), "image/png");

    const res = await ensAvatarResponse("alice.eth");

    expect(res.status).toBe(404);
  });

  it("answers 404 when the metadata service can't be reached", async () => {
    const error = jest.spyOn(console, "error").mockImplementation(() => {});
    fetchMock.mockRejectedValue(new DOMException("timed out", "TimeoutError"));

    const res = await ensAvatarResponse("alice.eth");

    expect(res.status).toBe(404);
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });
});

describe("resizeAvatar's budgets", () => {
  const pagesOf = async (image: Buffer) =>
    (await sharp(image, { animated: true }).metadata()).pages ?? 1;

  it("keeps an animation whose frames are each within the frame limit", async () => {
    // 480K pixels in all, over the frame limit, within the animation budget.
    // Sharp would refuse it if the frame limit applied to the whole animation.
    const resized = await resizeAvatar(await threeFrames(), "image/gif", {
      frame: 200_000,
      animation: 500_000,
      frames: 300,
    });
    expect(resized).not.toBeNull();
    expect(await pagesOf(resized!)).toBe(3);
  });

  it("shows an animation with too many frames as its first frame", async () => {
    // Within both pixel budgets, but one frame over the frame count.
    const resized = await resizeAvatar(await threeFrames(), "image/gif", {
      frame: 200_000,
      animation: 1_000_000,
      frames: 2,
    });
    expect(resized).not.toBeNull();
    expect(await pagesOf(resized!)).toBe(1);
  });

  it("shows an animation past its budget as its first frame", async () => {
    const resized = await resizeAvatar(await threeFrames(), "image/gif", {
      frame: 200_000,
      animation: 400_000,
      frames: 300,
    });
    expect(resized).not.toBeNull();
    expect(await pagesOf(resized!)).toBe(1);
    expect(await sharp(resized!).metadata()).toEqual(
      expect.objectContaining({ format: "webp", width: 160, height: 160 })
    );
  });

  it("serves an image whose frames exceed the frame limit unchanged", async () => {
    expect(
      await resizeAvatar(await threeFrames(), "image/gif", {
        frame: 100_000,
        animation: 1_000_000,
        frames: 300,
      })
    ).toBeNull();
  });
});
