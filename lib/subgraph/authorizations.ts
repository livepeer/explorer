import { paginate, SubgraphError } from "./client";

/** A wallet allowed to add stake to another (transferBond, bondFor). */
export type ThirdPartyBonder = {
  /** The wallet that can transfer stake in. */
  bonder: string;
  /** When it was authorized, in seconds. */
  authorizedAt: number;
};

// Read by the granting wallet's address, not through its Delegator: a wallet
// that has never delegated may not have one.
const bondersQuery = (atLeast: boolean) => /* GraphQL */ `
  query ThirdPartyBonders(
    $delegator: String!
    $first: Int!
    $lastId: ID!
    ${atLeast ? "$minBlock: Int!" : ""}
  ) {
    thirdPartyBonderAuthorizations(
      first: $first
      orderBy: id
      orderDirection: asc
      where: { delegator: $delegator, id_gt: $lastId }
      ${atLeast ? "block: { number_gte: $minBlock }" : ""}
    ) {
      id
      bonder
      authorizedTimestamp
    }
  }
`;

/**
 * The block of the last change to each wallet's authorizations that this
 * browser knows of. The list is then read as of that block or later, so an
 * indexer that is behind can't answer with the list from before the change.
 * Kept across reloads: the indexers don't catch up because the page did.
 */
const CHANGED_KEY = "authorizations-changed";
// Also in memory, for where there's no storage.
const changedHere: Record<string, number> = {};
const readChanged = (): Record<string, number> => {
  try {
    const stored = globalThis.localStorage?.getItem(CHANGED_KEY);
    return { ...JSON.parse(stored ?? "{}"), ...changedHere };
  } catch {
    return changedHere;
  }
};

export function noteAuthorizationChange(
  account: string,
  block: bigint | number
) {
  const key = account.toLowerCase();
  const number = Number(block);
  if ((readChanged()[key] ?? 0) >= number) return;
  changedHere[key] = number;
  try {
    globalThis.localStorage?.setItem(
      CHANGED_KEY,
      JSON.stringify({ ...readChanged(), [key]: number })
    );
  } catch {
    // Storage is full or off: this tab still has it.
  }
}

/**
 * `list` with `bonder` added or removed, for showing a confirmed change
 * before the subgraph has it.
 */
export function withAuthorization(
  list: ThirdPartyBonder[] | undefined,
  bonder: string,
  authorized: boolean,
  now = Math.floor(Date.now() / 1000)
): ThirdPartyBonder[] {
  const address = bonder.toLowerCase();
  const rest = (list ?? []).filter((b) => b.bonder !== address);
  if (!authorized) return rest;
  const existing = list?.find((b) => b.bonder === address);
  return existing ? list! : [{ bonder: address, authorizedAt: now }, ...rest];
}

/**
 * The wallets `address` currently lets transfer stake into it, newest first.
 * A revoked one is removed from the subgraph, so it never shows here.
 *
 * A subgraph from before these were indexed doesn't have them: that reads
 * as none, so the list simply isn't offered until it does. Any other error,
 * a schema change included, is an error and not an empty list. So is an
 * indexer that hasn't reached the wallet's last known change: the caller
 * keeps what it has and asks again.
 */
export async function fetchThirdPartyBonders(
  address: string
): Promise<ThirdPartyBonder[]> {
  const delegator = address.toLowerCase();
  const minBlock = readChanged()[delegator];
  try {
    const rows = await paginate<{
      id: string;
      bonder: string;
      authorizedTimestamp: number;
    }>(bondersQuery(minBlock != null), "thirdPartyBonderAuthorizations", {
      delegator,
      ...(minBlock != null && { minBlock }),
    });
    return rows
      .sort((a, b) => b.authorizedTimestamp - a.authorizedTimestamp)
      .map((r) => ({
        bonder: r.bonder.toLowerCase(),
        authorizedAt: r.authorizedTimestamp,
      }));
  } catch (e) {
    if (
      e instanceof SubgraphError &&
      /no field `thirdPartyBonderAuthorizations`/.test(e.message)
    ) {
      return [];
    }
    throw e;
  }
}
