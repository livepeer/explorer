/**
 * Whether the protocol would hold stake moving into a wallet right now
 * (ILLEGAL_CLAIM_EARNINGS). Stake arriving in a wallet claims its earnings
 * first, and the BondingManager refuses that while the wallet's current
 * orchestrator still has this round's reward to call, so the wallet doesn't
 * miss it. The check is on the receiving wallet and its own orchestrator,
 * whoever sends the stake.
 *
 * Never held: a wallet with nothing delegated, one whose orchestrator isn't
 * active, or one that has already claimed this round.
 */
export function claimHeld({
  bonded,
  lastClaimRound,
  currentRound,
  orchestratorActive,
  lastRewardRound,
}: {
  /** The wallet's delegated stake, in wei. */
  bonded: bigint;
  /** The last round the wallet claimed its earnings through. */
  lastClaimRound: number;
  currentRound: number;
  /** Whether the wallet's current orchestrator is in the active set. */
  orchestratorActive: boolean;
  /** The last round that orchestrator called reward in. */
  lastRewardRound: number;
}) {
  if (bonded <= 0n || !orchestratorActive) return false;
  return lastRewardRound < currentRound && lastClaimRound < currentRound;
}

/** The revert a held claim or transfer ends in. */
export function isClaimHeldError(e: unknown) {
  // The revert reason is on a later line of viem's message.
  const msg = e instanceof Error ? e.message : String(e);
  return /ILLEGAL_CLAIM_EARNINGS/.test(msg);
}

/** Why it's held, naming the wallet's current orchestrator. */
export function claimHeldMessage(orchestrator: string) {
  return `${orchestrator} hasn't called reward yet this round. The protocol holds stake moving into this wallet until it does, so the wallet doesn't miss this round's rewards. Try again later this round.`;
}
