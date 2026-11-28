import { querySubgraph, SubgraphError } from "./client";

/** A wallet allowed to add stake to another (transferBond, bondFor). */
export type ThirdPartyBonder = {
  /** The wallet that can transfer stake in. */
  bonder: string;
  /** When it was authorized, in seconds. */
  authorizedAt: number;
};

const BONDERS = /* GraphQL */ `
  query ThirdPartyBonders($id: ID!) {
    delegator(id: $id) {
      thirdPartyBonders(
        first: 100
        orderBy: authorizedTimestamp
        orderDirection: desc
      ) {
        bonder
        authorizedTimestamp
      }
    }
  }
`;

/**
 * The wallets `address` currently lets transfer stake into it. A revoked
 * one is removed from the subgraph, so it never shows here.
 *
 * A subgraph from before these were indexed doesn't have the field: that
 * reads as none, so the list simply isn't offered until it does.
 */
export async function fetchThirdPartyBonders(
  address: string
): Promise<ThirdPartyBonder[]> {
  try {
    const data = await querySubgraph<{
      delegator: {
        thirdPartyBonders: { bonder: string; authorizedTimestamp: number }[];
      } | null;
    }>(BONDERS, { id: address.toLowerCase() });
    return (data.delegator?.thirdPartyBonders ?? []).map((b) => ({
      bonder: b.bonder.toLowerCase(),
      authorizedAt: b.authorizedTimestamp,
    }));
  } catch (e) {
    if (e instanceof SubgraphError && /thirdPartyBonders/.test(e.message)) {
      return [];
    }
    throw e;
  }
}
