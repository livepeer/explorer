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

/** An action that settles earnings, as a note names it. */
export type Settling = { doing: string; verb: string };

/**
 * Why the action costs this round's rewards as well, before the wallet's
 * orchestrator has called reward, and when it won't.
 */
export function missesRewardsMessage(
  { doing }: Settling,
  orchestrator: string
) {
  return `${doing} collects your earnings, which happens once per round, and ${orchestrator} hasn't called reward yet. You'd miss this round's rewards and later fees. Wait until it has to keep the rewards.`;
}

/**
 * Why the action costs the fees the rest of the round brings, and when to
 * act instead. A transfer collects the receiving wallet's earnings too. Null
 * when nobody's are collected.
 */
export function missesFeesMessage(
  { doing, verb }: Settling,
  {
    you,
    receiver,
    left,
    advise = false,
  }: {
    /** This wallet's are. */
    you: boolean;
    /** The receiving wallet, when its are. */
    receiver?: string;
    /** Time left in the round, when known. */
    left?: string;
    /** Say to act closer to the end of the round. */
    advise?: boolean;
  }
) {
  const whose =
    you && receiver
      ? "both wallets'"
      : you
      ? "your"
      : receiver
      ? `${receiver}'s`
      : null;
  if (!whose) return null;
  return `${doing} collects ${whose} earnings, which happens once per round. Fees that come in before the next round${
    left ? ` (in about ${left})` : ""
  } won't count${advise ? `, so ${verb} closer to then to miss less` : ""}.`;
}

/** The receiver's part, under a warning that has already said why. */
export function receiverMissesFeesMessage(receiver: string, left?: string) {
  return `It also collects ${receiver}'s earnings, so fees that come in before the next round${
    left ? ` (in about ${left})` : ""
  } won't count for it.`;
}
