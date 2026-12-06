import { CurrentRoundInfo } from "@lib/api/types/get-current-round";
import { AVERAGE_L1_BLOCK_TIME } from "@lib/chains";
import { AccountQueryResult } from "apollo";
import { useMemo } from "react";

import { useCurrentRoundData, useEnsData } from "./useSwr";

type Delegator = NonNullable<AccountQueryResult["data"]>["delegator"];
type CurrentRound = NonNullable<
  NonNullable<AccountQueryResult["data"]>["protocol"]
>["currentRound"];

/** The actions that collect the wallet's earnings first, as a note names them. */
const SETTLING = {
  delegate: { doing: "Delegating", verb: "delegate" },
  moveStake: { doing: "Switching", verb: "switch" },
  undelegate: { doing: "Undelegating", verb: "undelegate" },
  redelegate: { doing: "Redelegating", verb: "redelegate" },
  withdrawFees: { doing: "Withdrawing", verb: "withdraw" },
} as const;

export type DelegationAction = keyof typeof SETTLING;

export type EarningsAtRisk = "rewards" | "fees";

export type DelegationNote = {
  tone: "neutral" | "warning";
  message: string;
};

type DelegationReviewParams = {
  delegator?: Delegator | null;
  currentRound?: CurrentRound | null;
};

/**
 * What acting now gives up. Every action on delegated stake, and withdrawing
 * fees, collects the wallet's earnings through the current round first
 * (LIP-36), so earnings that come in later in the round aren't credited to it.
 * Until its orchestrator calls reward, that includes the round's rewards.
 *
 * Null when nothing is at risk: no stake, an inactive orchestrator (it can't
 * earn), or earnings already collected this round. Bonding collects them too,
 * so stake that only starts earning next round is covered by that last check.
 */
export const getEarningsAtRisk = ({
  delegator,
  currentRound,
}: DelegationReviewParams): EarningsAtRisk | null => {
  if (!delegator || !currentRound) {
    return null;
  }

  const currentRoundNum = Number(currentRound.id);
  const lastClaimRound = Number(delegator.lastClaimRound?.id ?? 0);
  const orchestrator = delegator.delegate;

  if (
    !(Number(delegator.bondedAmount) > 0) ||
    !orchestrator?.active ||
    !(Number(delegator.startRound) > 0) ||
    lastClaimRound >= currentRoundNum
  ) {
    return null;
  }

  const lastRewardRound = Number(orchestrator.lastRewardRound?.id ?? 0);
  return lastRewardRound < currentRoundNum ? "rewards" : "fees";
};

/**
 * Seconds until the round is due to end, estimated the same way as
 * RoundStatus. Null when the round data hasn't loaded or the round isn't
 * initialized yet.
 */
export const getRoundSecondsLeft = (round?: CurrentRoundInfo | null) => {
  if (!round?.initialized || !round.roundLength) {
    return null;
  }

  const blocksElapsed = round.currentL1Block - round.startBlock;
  return Math.max(round.roundLength - blocksElapsed, 0) * AVERAGE_L1_BLOCK_TIME;
};

/** The note for an action, in the same words Explorer v2 uses. */
export const getDelegationNote = ({
  atRisk,
  action,
  orchestrator,
  secondsLeft,
}: {
  atRisk: EarningsAtRisk | null;
  action: DelegationAction;
  /** The wallet's current orchestrator, as the note names it. */
  orchestrator: string;
  /** Time left in the round, in seconds, when known. */
  secondsLeft?: number | null;
}): DelegationNote | null => {
  if (!atRisk) {
    return null;
  }

  const { doing, verb } = SETTLING[action];

  if (atRisk === "rewards") {
    return {
      tone: "warning",
      message: `${doing} collects your earnings, which happens once per round, and ${orchestrator} hasn't called reward yet. You'd miss this round's rewards and later fees. Wait until it has to keep the rewards.`,
    };
  }

  // Advice only with enough of the round left for it to matter.
  const advise = secondsLeft != null && secondsLeft >= 3600;
  const left =
    secondsLeft == null || secondsLeft <= 60
      ? null
      : secondsLeft >= 3600
      ? `${Math.round(secondsLeft / 3600)}h`
      : `${Math.round(secondsLeft / 60)}m`;

  return {
    tone: "neutral",
    message: `${doing} collects your earnings, which happens once per round. Fees that come in before the next round${
      left ? ` (in about ${left})` : ""
    } won't count${advise ? `, so ${verb} closer to then to miss less` : ""}.`,
  };
};

export const useDelegationReview = ({
  delegator,
  currentRound,
  action,
}: DelegationReviewParams & { action: DelegationAction }) => {
  const atRisk = getEarningsAtRisk({ delegator, currentRound });
  // Only the rewards note names the orchestrator.
  const orchestratorIdentity = useEnsData(
    atRisk === "rewards" ? delegator?.delegate?.id : null
  );
  const orchestrator =
    orchestratorIdentity.name ||
    orchestratorIdentity.idShort ||
    "your orchestrator";
  const secondsLeft = getRoundSecondsLeft(useCurrentRoundData());

  return useMemo(
    () => getDelegationNote({ atRisk, action, orchestrator, secondsLeft }),
    [atRisk, action, orchestrator, secondsLeft]
  );
};
