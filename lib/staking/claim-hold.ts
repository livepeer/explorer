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

/**
 * What an action that settles the wallet's earnings through this round gives
 * up. Every action on delegated stake, and withdrawing fees, settles them
 * first (LIP-36): later earnings in the round aren't credited to the wallet,
 * which includes the round's rewards until its orchestrator calls reward.
 *
 * Null when there's nothing to settle: no stake, or settled this round
 * already.
 */
export function settlesEarly(
  wallet: Parameters<typeof claimHeld>[0]
): "rewards" | "fees" | null {
  if (wallet.bonded <= 0n || wallet.lastClaimRound >= wallet.currentRound) {
    return null;
  }
  // The same condition the protocol holds someone else's transfer on; the
  // wallet's own actions go through, at this cost.
  return claimHeld(wallet) ? "rewards" : "fees";
}

/** The warning before reward: what it costs, and when it won't. */
export function missesRewardsMessage(orchestrator: string) {
  return `${orchestrator} hasn't called reward yet this round. If you do this now, you'll miss this round's rewards and later fees. Wait until it has to keep the rewards.`;
}

/**
 * Who misses the fees the rest of the round brings, with the time left in it
 * (how little there may be to miss). A transfer settles the receiving wallet
 * too. Null when nobody does.
 */
export function missesFeesMessage({
  you,
  receiver,
  left,
}: {
  /** This wallet, when that's what it misses. */
  you: boolean;
  /** The receiving wallet, when it misses them. */
  receiver?: string;
  /** Time left in the round, when known. */
  left?: string;
}) {
  const rest = `share of fees earned in the rest of this round${
    left ? ` (about ${left} left)` : ""
  }.`;
  if (you && receiver) return `You and ${receiver} will each miss your ${rest}`;
  if (you) return `You'll miss your ${rest}`;
  return receiver ? `${receiver} will miss its ${rest}` : null;
}
