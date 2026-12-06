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
  const changed = { ...changedHere };
  try {
    const stored: Record<string, number> = JSON.parse(
      globalThis.localStorage?.getItem(CHANGED_KEY) ?? "{}"
    );
    // The later of the two: another tab may know of a newer change.
    for (const [account, block] of Object.entries(stored)) {
      changed[account] = Math.max(changed[account] ?? 0, block);
    }
  } catch {
    // Nothing readable there: what this tab knows.
  }
  return changed;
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
 * before the subgraph has it. A list that hasn't been read stays unread:
 * one built from this change alone would pass for the whole list, without
 * the wallets authorized before.
 */
export function withAuthorization(
  list: ThirdPartyBonder[] | undefined,
  bonder: string,
  authorized: boolean,
  now = Math.floor(Date.now() / 1000)
): ThirdPartyBonder[] | undefined {
  if (!list) return undefined;
  const address = bonder.toLowerCase();
  const rest = list.filter((b) => b.bonder !== address);
  if (!authorized) return rest;
  return rest.length < list.length
    ? list
    : [{ bonder: address, authorizedAt: now }, ...rest];
}

/**
 * How far behind the chain a list is still taken at its word: about a minute
 * on Arbitrum. An indexer further back can miss an authorization made
 * somewhere else, which this browser has no block for.
 */
const RECENT_BLOCKS = 240;

/**
 * The wallets `address` currently lets transfer stake into it, newest first.
 * A revoked one is removed from the subgraph, so it never shows here.
 *
 * Asked of an indexer near `head`, the chain's latest block, when it's known
 * and there is one; otherwise of any that has reached the wallet's last known
 * change. None there yet is an error, not an empty list: the caller keeps
 * what it has and asks again.
 *
 * A subgraph from before these were indexed doesn't have them: that reads
 * as none, so the list simply isn't offered until it does. Any other error,
 * a schema change included, is an error and not an empty list.
 */
export async function fetchThirdPartyBonders(
  address: string,
  head?: bigint
): Promise<ThirdPartyBonder[]> {
  const delegator = address.toLowerCase();
  const changed = readChanged()[delegator];
  const recent = head == null ? undefined : Number(head) - RECENT_BLOCKS;
  try {
    if (recent != null && recent > (changed ?? 0)) {
      try {
        return await readBonders(delegator, recent);
      } catch (e) {
        if (!isNotIndexedYet(e)) throw e;
      }
    }
    return await readBonders(delegator, changed);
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

/** No indexer has the block yet, as the gateway or a single node says it. */
const isNotIndexedYet = (e: unknown) =>
  e instanceof SubgraphError &&
  /missing block|too far behind|not yet available/i.test(e.message);

async function readBonders(
  delegator: string,
  minBlock: number | undefined
): Promise<ThirdPartyBonder[]> {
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
}
