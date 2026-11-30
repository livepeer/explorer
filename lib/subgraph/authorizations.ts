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
const BONDERS = /* GraphQL */ `
  query ThirdPartyBonders($delegator: String!, $first: Int!, $lastId: ID!) {
    thirdPartyBonderAuthorizations(
      first: $first
      orderBy: id
      orderDirection: asc
      where: { delegator: $delegator, id_gt: $lastId }
    ) {
      id
      bonder
      authorizedTimestamp
    }
  }
`;

/**
 * The wallets `address` currently lets transfer stake into it, newest first.
 * A revoked one is removed from the subgraph, so it never shows here.
 *
 * A subgraph from before these were indexed doesn't have them: that reads
 * as none, so the list simply isn't offered until it does. Any other error,
 * a schema change included, is an error and not an empty list.
 */
export async function fetchThirdPartyBonders(
  address: string
): Promise<ThirdPartyBonder[]> {
  try {
    const rows = await paginate<{
      id: string;
      bonder: string;
      authorizedTimestamp: number;
    }>(BONDERS, "thirdPartyBonderAuthorizations", {
      delegator: address.toLowerCase(),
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
