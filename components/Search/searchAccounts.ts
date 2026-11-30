import { EnsIdentity } from "@lib/api/types/get-ens";
import { formatAddress } from "@utils/web3";
import Fuse from "fuse.js";
import { isAddress } from "viem";

export const SEARCH_RESULT_LIMIT = 15;

const BARE_ADDRESS = /^[0-9a-f]{40}$/;
const HEX_FRAGMENT = /^0x[0-9a-f]+$/;

export const createAccountSearch = (accounts: EnsIdentity[]) =>
  new Fuse(accounts, {
    keys: [
      "id",
      "name",
      { name: "twitter", weight: 0.5 },
      { name: "github", weight: 0.5 },
      { name: "url", weight: 0.5 },
      { name: "description", weight: 0.2 },
    ],
  });

/**
 * Searches the known accounts for `query`.
 *
 * Address input is never fuzzy-matched, because a fuzzy match on a hex string
 * surfaces a different address as if it were the one entered:
 * - a full address (with or without `0x`, in any case) returns exactly that
 *   address, even when it isn't among the known accounts (e.g. a gateway), so
 *   it can still be opened;
 * - a partial address (`0x…`) returns only accounts whose address, or name,
 *   contains it.
 */
export const searchAccounts = (
  accounts: EnsIdentity[],
  fuse: Fuse<EnsIdentity>,
  query: string
): EnsIdentity[] => {
  const trimmed = query.trim();
  if (!trimmed) return [];

  const normalized = trimmed.toLowerCase();
  const address = BARE_ADDRESS.test(normalized)
    ? `0x${normalized}`
    : normalized;

  if (isAddress(address)) {
    const known = accounts.find(
      (account) => account.id.toLowerCase() === address
    );
    return [known ?? { id: address, idShort: formatAddress(address) }];
  }

  if (HEX_FRAGMENT.test(normalized)) {
    return accounts
      .filter(
        (account) =>
          account.id.toLowerCase().includes(normalized) ||
          account.name?.toLowerCase().includes(normalized)
      )
      .slice(0, SEARCH_RESULT_LIMIT);
  }

  return fuse
    .search(trimmed, { limit: SEARCH_RESULT_LIMIT })
    .map((result) => result.item);
};
