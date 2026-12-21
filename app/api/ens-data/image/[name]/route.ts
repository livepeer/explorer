import { ensAvatarResponse } from "@/lib/server/ens-avatar";
import { clientKey, rateLimiter } from "@/lib/server/memo";

/**
 * A page can show a hundred avatars, and the CDN answers most requests
 * before they get here: this leaves room for browsing with a cold cache, not
 * for loops that dodge it with query strings.
 */
const allow = rateLimiter({ limit: 300, windowMs: 60_000 });

/**
 * An ENS name's avatar, resized for the explorer's lists and pages. See
 * lib/server/ens-avatar.ts. The path is the previous explorer's, so links to
 * its avatars keep working.
 *
 * GET /api/ens-data/image/<name> → image
 */
export async function GET(
  req: Request,
  { params }: { params: Promise<{ name: string }> }
) {
  if (!allow(clientKey(req))) {
    return Response.json(
      { error: "Too many requests. Try again in a minute." },
      { status: 429 }
    );
  }
  const { name } = await params;
  return ensAvatarResponse(name);
}
