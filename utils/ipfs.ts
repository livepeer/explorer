import { AddIpfs } from "@lib/api/types/add-ipfs";

export const addIpfs = async (content: object): Promise<string> => {
  const fetchResult = await fetch(`/api/upload-ipfs`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(content),
  });

  if (!fetchResult.ok) {
    const error = await fetchResult.json().catch(() => null);
    throw new Error(error?.error || "Failed to upload to IPFS");
  }

  const result = (await fetchResult.json()) as AddIpfs;
  return result.hash;
};

export type IpfsPoll = { gitCommitHash: string; text: string };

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

/** Reads a JSON document from IPFS. Throws when every gateway fails. */
export const catIpfsJson = async <T>(
  ipfsHash: string | undefined | null
): Promise<T | null> => {
  if (!ipfsHash) return null;

  let lastError: unknown;
  for (const { url, timeoutMs } of IPFS_GATEWAYS) {
    try {
      const response = await fetch(url + ipfsHash, {
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) {
        throw new Error(`${url} returned ${response.status}`);
      }
      return (await response.json()) as T;
    } catch (error) {
      lastError = error;
    }
  }

  throw lastError;
};
