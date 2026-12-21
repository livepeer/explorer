/**
 * Public IPFS gateways, tried in order. Filebase normally answers well within
 * a second but can hang on a file it hasn't found yet, so it gets less time;
 * Pinata takes 3-7 seconds. Both limit requests and are meant for light use.
 * Avoid ipfs.io, dweb.link and similar: they stopped serving files to apps.
 */
export const IPFS_GATEWAYS = [
  { url: "https://ipfs.filebase.io/ipfs/", timeoutMs: 3_000 },
  { url: "https://gateway.pinata.cloud/ipfs/", timeoutMs: 10_000 },
];

/**
 * Read a document from the first gateway that serves it. `read` fetches the
 * URL it's given, with that gateway's time limit as its signal, and throws to
 * move on to the next one. Read the body inside `read` too, or a connection
 * that drops partway won't fall back. The last error is rethrown.
 */
export async function readIpfs<T>(
  hash: string,
  read: (url: string, signal: AbortSignal) => Promise<T>
): Promise<T> {
  let lastError: unknown;
  for (const { url, timeoutMs } of IPFS_GATEWAYS) {
    try {
      return await read(url + hash, AbortSignal.timeout(timeoutMs));
    } catch (e) {
      lastError = e;
    }
  }
  throw lastError;
}
