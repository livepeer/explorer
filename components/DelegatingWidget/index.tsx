import { CompromisedOrchestratorNotice } from "@components/CompromisedOrchestrator";
import LptValue from "@components/LptValue";
import { trackVercelAnalyticsEvent } from "@lib/analytics";
import { EnsIdentity } from "@lib/api/types/get-ens";
import { getCompromisedOrchestrator } from "@lib/compromisedOrchestrators";
import { Box, Card, Flex, Text } from "@livepeer/design-system";
import { fromWei } from "@utils/web3";
import { AccountQueryResult, OrchestratorsSortedQueryResult } from "apollo";
import {
  useAccountAddress,
  useEnsData,
  useExplorerStore,
  useIsWrongRouteChain,
  usePendingFeesAndStakeData,
} from "hooks";
import { useEffect, useMemo, useRef, useState } from "react";

import ArrowDown from "../../public/img/arrow-down.svg";
import Footer from "./Footer";
import Header from "./Header";
import InputBox from "./InputBox";
import ProjectionBox from "./ProjectionBox";
import { Tab, TabList, Tabs } from "./Tabs";

// Define a type for either a Transcoder or a Delegate.
export type TranscoderOrDelegateType =
  | NonNullable<AccountQueryResult["data"]>["transcoder"]
  | NonNullable<
      NonNullable<AccountQueryResult["data"]>["delegator"]
    >["delegate"];

interface Props {
  transcoders:
    | NonNullable<OrchestratorsSortedQueryResult["data"]>["transcoders"]
    | undefined;
  transcoder: TranscoderOrDelegateType | undefined;
  delegator?: NonNullable<AccountQueryResult["data"]>["delegator"] | undefined;
  protocol: NonNullable<AccountQueryResult["data"]>["protocol"] | undefined;
  treasury: { treasuryRewardCutRate: number };
  account: EnsIdentity;
  delegateProfile?: EnsIdentity;
}

const Index = ({
  transcoders,
  delegator,
  account,
  transcoder,
  protocol,
  treasury,
  delegateProfile,
}: Props) => {
  const [amount, setAmount] = useState("");
  const { selectedStakingAction, setSelectedStakingAction } =
    useExplorerStore();
  const isWrongRouteChain = useIsWrongRouteChain();
  const accountAddress = useAccountAddress();

  const pendingFeesAndStake = usePendingFeesAndStakeData(delegator?.id);

  const isMyTranscoder = useMemo(
    () => delegator?.delegate?.id === transcoder?.id,
    [delegator, transcoder]
  );

  const delegateEns = useEnsData(delegator?.delegate?.id);

  const isDelegated = useMemo(
    () => delegator?.bondedAmount && delegator?.bondedAmount !== "0",
    [delegator]
  );
  const isTransferStake = useMemo(
    () => !isMyTranscoder && isDelegated,
    [isMyTranscoder, isDelegated]
  );
  // No new stake goes to a compromised orchestrator. Undelegating still works.
  const isDelegationBlocked =
    selectedStakingAction === "delegate" &&
    Boolean(getCompromisedOrchestrator(transcoder?.id));
  const currentPendingStake =
    pendingFeesAndStake?.pendingStake == null
      ? null
      : fromWei(pendingFeesAndStake.pendingStake);

  // Fire once per delegation attempt by a connected wallet, the first time
  // the form goes from clean to dirty - not again on every clear/refill of
  // the amount. Covers both typed amounts and the "max" shortcut.
  const hasTrackedFormStart = useRef(false);
  useEffect(() => {
    if (
      !hasTrackedFormStart.current &&
      accountAddress &&
      selectedStakingAction === "delegate" &&
      parseFloat(amount) > 0
    ) {
      hasTrackedFormStart.current = true;
      trackVercelAnalyticsEvent("delegation_form_started");
    }
  }, [accountAddress, amount, selectedStakingAction]);

  // Submitting ends the attempt, so the next one is tracked again.
  const resetForm = () => {
    setAmount("");
    hasTrackedFormStart.current = false;
  };

  return (
    <Box
      css={{
        width: "100%",
        borderTopRightRadius: 16,
        borderTopLeftRadius: 16,
        backgroundColor: "$panel",
        border: "1px solid $neutral4",
        "@bp3": {
          borderBottomRightRadius: 16,
          borderBottomLeftRadius: 16,
        },
      }}
    >
      <Header transcoder={transcoder} delegateProfile={delegateProfile} />
      <Box
        css={{
          paddingTop: "$2",
          paddingBottom: "$3",
          paddingLeft: "$3",
          paddingRight: "$3",
        }}
      >
        <Tabs
          index={selectedStakingAction === "delegate" ? 0 : 1}
          onChange={(index: number) => {
            if (isWrongRouteChain) return;
            setSelectedStakingAction(index ? "undelegate" : "delegate");
          }}
        >
          <TabList>
            <Tab
              disabled={isWrongRouteChain}
              isSelected={selectedStakingAction === "delegate"}
            >
              Delegate
            </Tab>
            <Tab
              disabled={isTransferStake || isWrongRouteChain}
              isSelected={selectedStakingAction === "undelegate"}
            >
              Undelegate
            </Tab>
          </TabList>
        </Tabs>

        {isDelegationBlocked ? (
          <CompromisedOrchestratorNotice address={transcoder?.id} compact />
        ) : isTransferStake ? (
          <>
            <Card
              css={{
                backgroundColor: "$neutral3",
                boxShadow: "$colors$neutral5 0px 0px 0px 1px inset",
                width: "100%",
                borderRadius: "$4",
                marginBottom: "$3",
              }}
            >
              <Box
                css={{
                  paddingLeft: "$3",
                  paddingRight: "$3",
                  paddingTop: "$3",
                  paddingBottom: "$3",
                }}
              >
                <Flex
                  css={{
                    fontSize: "$1",
                    justifyContent: "center",
                  }}
                >
                  <Text variant="neutral" css={{ textAlign: "center" }}>
                    {`This transaction will move your current delegated stake of `}
                    <Box as="span" css={{ fontWeight: 700 }}>
                      <LptValue
                        value={currentPendingStake}
                        options={{ precision: 1, abbreviate: false }}
                      />
                    </Box>
                    {` from `}
                    <Box as="span" css={{ fontWeight: 700 }}>
                      {delegateEns.name
                        ? delegateEns.name
                        : delegateEns.idShort ?? ""}
                    </Box>
                    {" to "}
                    <Box as="span" css={{ fontWeight: 700 }}>
                      {delegateProfile?.name ?? delegateProfile?.idShort ?? ""}
                    </Box>
                    {"."}
                  </Text>
                </Flex>
              </Box>
            </Card>
          </>
        ) : (
          <>
            <InputBox
              account={account}
              action={selectedStakingAction}
              delegator={delegator}
              transcoder={transcoder}
              amount={amount}
              setAmount={setAmount}
              protocol={protocol}
              treasury={treasury}
            />
            <Flex
              css={{
                alignItems: "center",
                justifyContent: "center",
                width: "95%",
                height: 32,
                margin: "0 auto",
              }}
            >
              <ArrowDown
                css={{ width: 16, color: "rgba(255, 255, 255, .8)" }}
              />
            </Flex>
            <ProjectionBox action={selectedStakingAction} />
          </>
        )}
        {!isDelegationBlocked && (
          <Footer
            reset={resetForm}
            data={{
              isTransferStake: isTransferStake || false,
              isMyTranscoder,
              isDelegated: isDelegated || false,
              transcoders,
              currentRound: protocol?.currentRound,
              account,
              delegator,
              transcoder,
              action: selectedStakingAction,
              amount,
              isWrongRouteChain,
            }}
          />
        )}
      </Box>
    </Box>
  );
};

export default Index;
