import { TranscoderOrDelegateType } from "@components/DelegatingWidget";
import { EnsIdentity } from "@lib/api/types/get-ens";
import {
  getDelegatorStatus,
  getHint,
  simulateNewActiveSetOrder,
} from "@lib/utils";
import { Box, Button } from "@livepeer/design-system";
import { parseAmountToWei } from "@utils/web3";
import { AccountQueryResult, OrchestratorsSortedQueryResult } from "apollo";
import {
  StakingAction,
  useAccountAddress,
  useAccountBalanceData,
  useDelegationReview,
  useExpectedChainId,
  usePendingFeesAndStakeData,
} from "hooks";
import { CHAIN_INFO } from "lib/chains";
import { useMemo } from "react";

import DelegationReview from "../DelegationReview";
import Delegate from "./Delegate";
import Footnote from "./Footnote";
import Undelegate from "./Undelegate";

type FooterData = {
  isTransferStake: boolean;
  isMyTranscoder: boolean;
  isDelegated: boolean;

  action: StakingAction;
  amount: string;
  isWrongRouteChain: boolean;

  currentRound:
    | NonNullable<
        NonNullable<AccountQueryResult["data"]>["protocol"]
      >["currentRound"]
    | undefined;

  transcoders:
    | NonNullable<OrchestratorsSortedQueryResult["data"]>["transcoders"]
    | undefined;
  transcoder: TranscoderOrDelegateType;
  delegator?: NonNullable<AccountQueryResult["data"]>["delegator"];
  account: EnsIdentity;
};
interface Props {
  reset: () => void;
  data: FooterData;
  css?: object;
}

const Footer = ({
  reset,
  data: {
    isTransferStake,
    isDelegated,
    isMyTranscoder,
    transcoders,
    delegator,
    transcoder,
    action,
    amount,
    isWrongRouteChain,
    currentRound,
  },
  css = {},
}: Props) => {
  const accountAddress = useAccountAddress();
  const expectedChainId = useExpectedChainId();
  const expectedChainLabel = CHAIN_INFO[expectedChainId].label;

  const delegatorPendingStakeAndFees = usePendingFeesAndStakeData(
    delegator?.id
  );
  const accountBalance = useAccountBalanceData(accountAddress);

  const tokenBalance = accountBalance?.balance;
  const transferAllowance = accountBalance?.allowance;
  const delegatorStatus = useMemo(
    () => getDelegatorStatus(delegator, currentRound),
    [currentRound, delegator]
  );
  const delegationReviewAction =
    action === "delegate"
      ? isTransferStake
        ? "moveStake"
        : "delegate"
      : "undelegate";

  const { delegationWarning } = useDelegationReview({
    delegator,
    currentRound,
    action: delegationReviewAction,
  });
  const stakeWei = useMemo(
    () =>
      delegatorPendingStakeAndFees?.pendingStake
        ? BigInt(delegatorPendingStakeAndFees.pendingStake)
        : null,
    [delegatorPendingStakeAndFees]
  );
  // null when the amount is absent or not yet a valid number.
  const amountWei = useMemo(() => parseAmountToWei(amount), [amount]);
  const sufficientStake = useMemo(() => {
    if (!delegator || amountWei === null || stakeWei === null) return false;
    return amountWei <= stakeWei;
  }, [delegator, amountWei, stakeWei]);
  const canUndelegate = useMemo(
    () => isMyTranscoder && isDelegated && amountWei !== null && amountWei > 0n,
    [isMyTranscoder, isDelegated, amountWei]
  );
  const newActiveSetOrder = useMemo(
    () =>
      simulateNewActiveSetOrder({
        action,
        transcoders: JSON.parse(JSON.stringify(transcoders)),
        amount: amountWei ?? 0n,
        newDelegate: transcoder?.id ?? "",
        oldDelegate: delegator?.delegate?.id,
      }),
    [action, transcoders, amountWei, transcoder, delegator]
  );
  const { newPosPrev, newPosNext } = useMemo(
    () => getHint(delegator?.delegate?.id, newActiveSetOrder),
    [delegator, newActiveSetOrder]
  );
  const {
    newPosPrev: currDelegateNewPosPrev,
    newPosNext: currDelegateNewPosNext,
  } = useMemo(
    () => getHint(transcoder?.id, newActiveSetOrder),
    [newActiveSetOrder, transcoder]
  );

  // Check if unbonding will deactivate the orchestrator
  const isOwnOrchestrator = useMemo(
    () =>
      accountAddress?.toLowerCase() === delegator?.delegate?.id?.toLowerCase(),
    [accountAddress, delegator?.delegate?.id]
  );
  const willDeactivate = useMemo(() => {
    // Wait for stake data to load before determining deactivation
    if (!isOwnOrchestrator || stakeWei === null || amountWei === null)
      return false;
    // Deactivates if unbonding all stake (amount >= current stake)
    return amountWei > 0n && amountWei >= stakeWei;
  }, [isOwnOrchestrator, stakeWei, amountWei]);

  if (isWrongRouteChain) {
    return (
      <>
        <Button
          size="4"
          disabled={true}
          variant="primary"
          css={{ width: "100%" }}
        >
          {action === "delegate" ? "Delegate" : "Undelegate"}
        </Button>
        <Footnote>
          Switch to {expectedChainLabel} to{" "}
          {action === "delegate" ? "delegate" : "undelegate"}.
        </Footnote>
      </>
    );
  }

  if (!accountAddress) {
    return (
      <>
        <Button
          size="4"
          disabled={true}
          variant="primary"
          css={{ width: "100%" }}
        >
          {action === "delegate" ? "Delegate" : "Undelegate"}
        </Button>
        <Footnote>
          Connect your wallet to{" "}
          {action === "delegate" ? "delegate" : "undelegate"}.
        </Footnote>
      </>
    );
  }

  if (action === "delegate") {
    return (
      <Box css={{ ...css }}>
        <Delegate
          to={transcoder?.id}
          amount={amount}
          isTransferStake={isTransferStake}
          isMyTranscoder={isMyTranscoder}
          tokenBalance={tokenBalance}
          transferAllowance={transferAllowance}
          reset={reset}
          hint={{
            oldDelegateNewPosPrev: newPosPrev,
            oldDelegateNewPosNext: newPosNext,
            currDelegateNewPosPrev: currDelegateNewPosPrev,
            currDelegateNewPosNext: currDelegateNewPosNext,
          }}
        />
        {delegationWarning && (isTransferStake || parseFloat(amount) > 0) && (
          <DelegationReview
            warning={delegationWarning}
            css={{ marginTop: "$3" }}
          />
        )}
      </Box>
    );
  }
  return (
    <Box css={{ ...css }}>
      <Undelegate
        amount={amount}
        amountWei={amountWei}
        newPosPrev={newPosPrev}
        newPosNext={newPosNext}
        disabled={!canUndelegate || delegatorStatus === "Pending"}
        willDeactivate={willDeactivate}
      />
      {renderUnstakeWarnings(
        amount,
        delegatorStatus,
        isDelegated,
        sufficientStake,
        isMyTranscoder
      )}
      {delegationWarning && parseFloat(amount) > 0 && (
        <DelegationReview
          warning={delegationWarning}
          css={{ marginTop: "$3" }}
        />
      )}
    </Box>
  );
};

export default Footer;

function renderUnstakeWarnings(
  amount,
  delegatorStatus,
  isDelegated,
  sufficientStake,
  isMyTranscoder
) {
  if (delegatorStatus === "Pending") {
    return (
      <Footnote>
        Your account is in a pending state. You can undelegate during the next
        round.
      </Footnote>
    );
  }
  if (!isDelegated) {
    return <Footnote>One must delegate before one can undelegate.</Footnote>;
  }
  if (!isMyTranscoder) {
    return <Footnote>You&apos;re not delegated to this orchestrator.</Footnote>;
  }
  if (parseFloat(amount) && !sufficientStake) {
    return <Footnote>Insufficient stake</Footnote>;
  }
  return (
    <Footnote>
      {`Looking to move your delegated stake? No need to undelegate. Navigate to the orchestrator you wish to switch to and use the \"Move Delegated Stake\" feature.`}
    </Footnote>
  );
}
