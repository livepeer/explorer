import LptValue from "@components/LptValue";
import {
  CompromisedOrchestrator,
  getCompromisedOrchestrator,
} from "@lib/compromisedOrchestrators";
import { Box, Card, Flex, Heading, Text } from "@livepeer/design-system";
import { formatAddress } from "@utils/web3";
import { UnbondingLock } from "apollo";
import { useDelegationReview } from "hooks";
import Link from "next/link";
import { useMemo } from "react";
import { parseEther } from "viem";

import { getHint, simulateNewActiveSetOrder } from "../../lib/utils";
import DelegationReview from "../DelegationReview";
import Redelegate from "../Redelegate";
import RedelegateFromUndelegated from "../RedelegateFromUndelegated";
import WithdrawStake from "../WithdrawStake";

const noteLinkCss = { color: "inherit", textDecoration: "underline" };

/**
 * In place of Redelegate when it would return stake to a compromised
 * orchestrator. Names that orchestrator, which for a bonded wallet is its
 * current delegate and not the one in the card's heading, and says what to do
 * instead: a wallet with no delegate left gets no site-wide alert.
 */
const RebondBlocked = ({
  entry,
  isBonded,
}: {
  entry: CompromisedOrchestrator;
  isBonded: boolean;
}) => (
  <Text
    variant="neutral"
    size="1"
    css={{ maxWidth: 260, "@bp2": { marginRight: "$3", textAlign: "right" } }}
  >
    The Explorer no longer offers redelegating to {formatAddress(entry.address)}
    {isBonded && ", your current orchestrator"}: its keys were compromised.{" "}
    {isBonded
      ? "Move your delegated stake to "
      : "Withdraw this stake once it is available, then delegate to "}
    {entry.newAddress ? (
      <>
        the operator&apos;s new orchestrator,{" "}
        <Box
          as={Link}
          href={`/accounts/${entry.newAddress}/orchestrating`}
          css={noteLinkCss}
        >
          {formatAddress(entry.newAddress)}
        </Box>
      </>
    ) : (
      <Box as={Link} href="/orchestrators" css={noteLinkCss}>
        another orchestrator
      </Box>
    )}
    {isBonded ? " first." : "."}
  </Text>
);

const Index = ({ delegator, transcoders, currentRound, isMyAccount }) => {
  const isBonded = !!delegator.delegate;

  const pendingStakeTransactions = useMemo(() => {
    const roundId = parseInt(currentRound.id, 10);
    return delegator.unbondingLocks.filter(
      (item: UnbondingLock) =>
        item.withdrawRound && +item.withdrawRound > roundId
    );
  }, [delegator.unbondingLocks, currentRound.id]);
  const completedStakeTransactions = useMemo(() => {
    const roundId = parseInt(currentRound.id, 10);
    return delegator.unbondingLocks.filter(
      (item: UnbondingLock) =>
        item.withdrawRound && +item.withdrawRound <= roundId
    );
  }, [delegator.unbondingLocks, currentRound.id]);

  const redelegateNote = useDelegationReview({
    delegator,
    currentRound,
    action: "redelegate",
  });
  // One note for every Redelegate button below, under the first heading.
  const showRedelegateNote = isMyAccount && isBonded;
  const redelegateNoteEl = showRedelegateNote && (
    <DelegationReview note={redelegateNote} css={{ marginBottom: "$3" }} />
  );

  return (
    <Box css={{ marginTop: "$6" }}>
      {!!pendingStakeTransactions.length && (
        <Box css={{ marginBottom: "$6" }}>
          <Heading size="1" css={{ marginBottom: "$4" }}>
            Pending Transactions
          </Heading>
          {redelegateNoteEl}
          {pendingStakeTransactions.map((lock) => {
            const roundsLeft =
              +lock.withdrawRound - parseInt(currentRound.id, 10);
            // Where redelegating would put the stake back.
            const rebondTarget = isBonded
              ? delegator.delegate.id
              : lock.delegate.id;
            const compromisedTarget = getCompromisedOrchestrator(rebondTarget);
            const newActiveSetOrder = simulateNewActiveSetOrder({
              action: "delegate",
              transcoders: JSON.parse(JSON.stringify(transcoders)),
              amount: parseEther(lock.amount),
              newDelegate: rebondTarget,
            });
            const { newPosPrev, newPosNext } = getHint(
              rebondTarget,
              newActiveSetOrder
            );
            return (
              <Card
                key={lock.id}
                css={{
                  border: "1px solid $neutral4",
                  padding: "$4",
                  marginBottom: "$2",
                }}
              >
                <Flex
                  css={{
                    alignItems: "flex-start",
                    flexDirection: "column",
                    gap: "$3",
                    width: "100%",
                    justifyContent: "space-between",
                    "@bp2": {
                      alignItems: "center",
                      flexDirection: "row",
                      gap: 0,
                    },
                  }}
                >
                  <Box>
                    <Box css={{ marginBottom: "$1" }}>
                      Undelegating from {formatAddress(lock.delegate.id)}
                    </Box>
                    <Text variant="neutral" size="1">
                      Tokens will be available for withdrawal in {roundsLeft}{" "}
                      {roundsLeft === 1 ? "round" : "rounds"}.
                    </Text>
                  </Box>
                  <Flex
                    css={{
                      alignItems: "center",
                      flexDirection: "column",
                      gap: "$2",
                      width: "100%",
                      "@bp2": {
                        flexDirection: "row",
                        width: "auto",
                        justifyContent: "flex-end",
                        gap: 0,
                      },
                    }}
                  >
                    {isMyAccount && (
                      <Flex
                        css={{
                          justifyContent: "flex-start",
                          width: "100%",
                          "@bp2": {
                            width: "auto",
                            marginLeft: "$4",
                          },
                        }}
                      >
                        {compromisedTarget ? (
                          <RebondBlocked
                            entry={compromisedTarget}
                            isBonded={isBonded}
                          />
                        ) : isBonded ? (
                          <Redelegate
                            unbondingLockId={lock.unbondingLockId}
                            newPosPrev={newPosPrev}
                            newPosNext={newPosNext}
                          />
                        ) : (
                          <RedelegateFromUndelegated
                            unbondingLockId={lock.unbondingLockId}
                            delegate={lock.delegate.id}
                            newPosPrev={newPosPrev}
                            newPosNext={newPosNext}
                          />
                        )}
                      </Flex>
                    )}
                    <Box
                      css={{
                        alignSelf: "flex-end",
                        fontWeight: 700,
                        marginTop: "$1",
                        "@bp2": {
                          alignSelf: "auto",
                          fontWeight: 400,
                          marginTop: 0,
                          order: -1,
                        },
                      }}
                    >
                      <Box as="span" css={{ fontFamily: "$monospace" }}>
                        <LptValue value={lock.amount} />
                      </Box>
                    </Box>
                  </Flex>
                </Flex>
              </Card>
            );
          })}
        </Box>
      )}
      {!!completedStakeTransactions.length && (
        <Box>
          <Heading size="1" css={{ mb: "$4" }}>
            Available for Withdrawal
          </Heading>
          {!pendingStakeTransactions.length && redelegateNoteEl}
          {completedStakeTransactions.map((lock) => {
            // Where redelegating would put the stake back.
            const rebondTarget = isBonded
              ? delegator.delegate.id
              : lock.delegate.id;
            const compromisedTarget = getCompromisedOrchestrator(rebondTarget);
            const newActiveSetOrder = simulateNewActiveSetOrder({
              action: "delegate",
              transcoders: JSON.parse(JSON.stringify(transcoders)),
              amount: parseEther(lock.amount),
              newDelegate: rebondTarget,
            });
            const { newPosPrev, newPosNext } = getHint(
              rebondTarget,
              newActiveSetOrder
            );
            return (
              <Card
                key={lock.id}
                css={{
                  border: "1px solid $neutral4",
                  padding: "$4",
                  marginBottom: "$2",
                }}
              >
                <Flex
                  css={{
                    alignItems: "flex-start",
                    flexDirection: "column",
                    justifyContent: "space-between",
                    gap: "$3",
                    width: "100%",
                    "@bp2": {
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 0,
                    },
                  }}
                >
                  <Box>Undelegated from {formatAddress(lock.delegate.id)}</Box>

                  <Flex
                    css={{
                      alignItems: "center",
                      flexDirection: "column",
                      gap: "$2",
                      width: "100%",
                      "@bp2": {
                        flexDirection: "row",
                        gap: 0,
                        justifyContent: "flex-end",
                        width: "auto",
                      },
                    }}
                  >
                    {isMyAccount && (
                      <Flex
                        css={{
                          justifyContent: "flex-start",
                          flexDirection: "column",
                          gap: "$2",
                          width: "100%",
                          "@bp2": {
                            flexDirection: "row",
                            gap: 0,
                            width: "auto",
                            marginLeft: "$4",
                          },
                        }}
                      >
                        {compromisedTarget ? (
                          <RebondBlocked
                            entry={compromisedTarget}
                            isBonded={isBonded}
                          />
                        ) : isBonded ? (
                          <Redelegate
                            unbondingLockId={lock.unbondingLockId}
                            newPosPrev={newPosPrev}
                            newPosNext={newPosNext}
                          />
                        ) : (
                          <RedelegateFromUndelegated
                            unbondingLockId={lock.unbondingLockId}
                            delegate={lock.delegate.id}
                            newPosPrev={newPosPrev}
                            newPosNext={newPosNext}
                          />
                        )}
                        <WithdrawStake unbondingLockId={lock.unbondingLockId} />
                      </Flex>
                    )}
                    <Box
                      css={{
                        alignSelf: "flex-end",
                        fontWeight: 700,
                        marginTop: "$1",
                        "@bp2": {
                          alignSelf: "auto",
                          fontWeight: 400,
                          marginTop: 0,
                          order: -1,
                        },
                      }}
                    >
                      <Box as="span" css={{ fontFamily: "$monospace" }}>
                        <LptValue value={lock.amount} />
                      </Box>
                    </Box>
                  </Flex>
                </Flex>
              </Card>
            );
          })}
        </Box>
      )}
    </Box>
  );
};

export default Index;
