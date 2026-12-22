"use client";

import { Fragment } from "react";

import {
  pollTitle,
  toProposalId,
  usePollDocument,
} from "@/components/governance/model";
import { useIdentity } from "@/components/identity";
import { formatETH, formatLPT, fromWei, shortAddress } from "@/lib/format";
import { useGovernance } from "@/lib/hooks/queries";
import type { PortfolioAccount } from "@/lib/hooks/watchlist";
import { formatRate } from "@/lib/orchestrators/manage";
import { queuedSetup, setupTerms } from "@/lib/orchestrators/setup";
import { namedActions, type ProposalAction } from "@/lib/safe/proposals";
import { type SafeProposal, safeTxUrl } from "@/lib/safe/queue";

import { type Insight, insightOrchestrator } from "./side-panels";

function WalletName({ address, label }: { address: string; label?: string }) {
  const { name } = useIdentity(address);
  return (
    <span className="text-foreground">
      {label ?? name ?? shortAddress(address)}
    </span>
  );
}

/** The treasury proposal being voted on, by title once governance loads. */
function ProposalName({ id }: { id: bigint }) {
  const { data } = useGovernance();
  const p = data?.proposals.find((x) => toProposalId(x.id) === id);
  return p ? (
    <span className="text-foreground">{p.title}</span>
  ) : (
    <>a treasury proposal</>
  );
}

/** The LIP poll being voted on, by its LIP title once it loads. */
function PollName({ address }: { address: string }) {
  const { data } = useGovernance();
  const p = data?.polls.find(
    (x) => x.id.toLowerCase() === address.toLowerCase()
  );
  const doc = usePollDocument(p?.proposal);
  return p ? (
    <span className="text-foreground">{pollTitle(p, doc.data)}</span>
  ) : (
    <>an LIP poll</>
  );
}

/** Far more LPT than there is, in wei: apps ask for the largest number. */
const UNLIMITED = 10n ** 30n;

const SUPPORT = ["Against", "For", "Abstain"];

/** One action in a phrase. */
function phrase(main: ProposalAction): React.ReactNode {
  switch (main.kind) {
    case "delegate":
      // Nothing added from the wallet: it's what is already staked that moves.
      if (main.amount === 0n) {
        return <>Move all existing stake to {insightOrchestrator(main.to)}</>;
      }
      return (
        <>
          Delegate {formatLPT(fromWei(main.amount))} to{" "}
          {insightOrchestrator(main.to)}
        </>
      );
    case "undelegate":
      return <>Undelegate {formatLPT(fromWei(main.amount))}</>;
    case "redelegate":
      return main.to ? (
        <>Redelegate unlocked stake to {insightOrchestrator(main.to)}</>
      ) : (
        <>Redelegate unlocked stake</>
      );
    case "withdrawStake":
      return <>Withdraw unlocked stake</>;
    case "withdrawFees":
      return <>Withdraw {formatETH(fromWei(main.amount))} in fees</>;
    case "approve":
      return (
        <>
          Approve{" "}
          {main.amount >= UNLIMITED
            ? "unlimited LPT"
            : formatLPT(fromWei(main.amount))}{" "}
          for delegating
        </>
      );
    case "setRewardCaller":
      return main.caller ? (
        <>
          Set the reward caller to <WalletName address={main.caller} />
        </>
      ) : (
        <>Remove the reward caller</>
      );
    case "setRates":
      return (
        <>
          Set reward cut to {formatRate(main.rewardCut)}% and fee share to{" "}
          {formatRate(main.feeShare)}%
        </>
      );
    case "treasuryVote":
      return (
        <>
          Vote{" "}
          <span className="text-foreground">
            {SUPPORT[main.support] ?? "on"}
          </span>{" "}
          on <ProposalName id={main.proposal} />
        </>
      );
    case "pollVote":
      return (
        <>
          Vote{" "}
          <span className="text-foreground">
            {main.choice === 0n ? "Yes" : "No"}
          </span>{" "}
          on <PollName address={main.poll} />
        </>
      );
  }
}

/** Everything the proposal does, so nothing in a batch goes unsaid. */
function summary(actions: ProposalAction[], safe: string): React.ReactNode {
  const setup = queuedSetup(actions, safe);
  if (setup?.rates) {
    return <>Set up as an orchestrator ({setupTerms(setup, shortAddress)})</>;
  }
  return namedActions(actions).map((a, i) => (
    <Fragment key={i}>
      {i > 0 && " + "}
      {phrase(a)}
    </Fragment>
  ));
}

/**
 * Livepeer actions waiting in one of the portfolio's Safes, most complete
 * first. Each links to the transaction in Safe{Wallet} to sign or execute.
 */
export function safeInsights(
  proposals: SafeProposal[],
  accounts: PortfolioAccount[]
): Insight[] {
  return [...proposals]
    .sort(
      (a, b) =>
        b.confirmations / b.required - a.confirmations / a.required ||
        a.nonce - b.nonce
    )
    .map((p) => {
      const ready = p.confirmations >= p.required;
      const label = accounts.find((a) => a.address === p.safe)?.label;
      return {
        id: `safe-${p.id}`,
        tone: "info" as const,
        kind: "safe" as const,
        href: safeTxUrl(p.safe, p.id),
        external: true,
        title: (
          <>
            {summary(p.actions, p.safe)}{" "}
            {namedActions(p.actions).length > 1 &&
            !queuedSetup(p.actions, p.safe)?.rates
              ? "are"
              : "is"}{" "}
            waiting in <WalletName address={p.safe} label={label} />
          </>
        ),
        detail: ready
          ? `All ${p.required} signatures in. Ready to execute in Safe`
          : `${p.confirmations} of ${p.required} signatures · Sign in Safe`,
      };
    });
}
