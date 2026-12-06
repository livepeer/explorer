import { AccountQueryResult } from "apollo";
import { useMemo } from "react";

type Delegator = NonNullable<AccountQueryResult["data"]>["delegator"];
type CurrentRound = NonNullable<
  NonNullable<AccountQueryResult["data"]>["protocol"]
>["currentRound"];

type DelegationAction =
  | "delegate"
  | "undelegate"
  | "moveStake"
  | "redelegate"
  | "withdrawFees";

type DelegationReviewParams = {
  delegator?: Delegator | null;
  currentRound?: CurrentRound | null;
  action: DelegationAction;
};

export const getDelegationWarning = ({
  delegator,
  currentRound,
  action,
}: DelegationReviewParams) => {
  if (!delegator || !currentRound) {
    return null;
  }

  const currentRoundNum = Number(currentRound.id);
  const startRound = Number(delegator.startRound);
  const lastClaimRound = Number(delegator.lastClaimRound?.id ?? 0);

  // Earnings are claimed against the current delegate before stake is moved.
  const orchestratorToCheck = delegator.delegate;
  // Every action claims earnings through the current round first, so nothing
  // more is at risk once a claim has covered this round. Bonding claims too,
  // which also excludes stake that only starts earning next round.
  const hasStakeAtRisk =
    Number(delegator.bondedAmount) > 0 &&
    orchestratorToCheck?.active &&
    startRound > 0 &&
    lastClaimRound < currentRoundNum;

  if (!hasStakeAtRisk) {
    return null;
  }

  const orchestratorLastRewardRoundId =
    orchestratorToCheck?.lastRewardRound?.id;
  const orchestratorLastRewardRound = orchestratorLastRewardRoundId
    ? parseInt(orchestratorLastRewardRoundId, 10)
    : 0;
  // Per LIP-36, reward eligibility depends on reward(), while fees redeemed
  // later in the round can still be forfeited after reward() has been called.
  const orchestratorHasntCalledReward =
    orchestratorLastRewardRound < currentRoundNum;

  const actionDescription =
    action === "redelegate"
      ? "Rebonding"
      : action === "moveStake"
      ? "Moving stake to a different orchestrator"
      : "Performing this action";

  if (orchestratorHasntCalledReward) {
    return `${actionDescription} now will forfeit this round's LPT rewards on your existing stake if your current orchestrator calls reward later this round. You may also forfeit fees earned later this round.`;
  }

  return `${actionDescription} may forfeit fees earned later this round on your existing stake.`;
};

export const useDelegationReview = ({
  delegator,
  currentRound,
  action,
}: DelegationReviewParams) => {
  const delegationWarning = useMemo(
    () =>
      getDelegationWarning({
        delegator,
        currentRound,
        action,
      }),
    [delegator, currentRound, action]
  );

  return {
    delegationWarning,
  };
};
