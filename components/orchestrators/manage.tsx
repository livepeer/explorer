"use client";

import { useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight } from "lucide-react";
import { useEffect, useRef } from "react";
import { zeroAddress } from "viem";
import { useConfig, useReadContract } from "wagmi";
import { getBlockNumber } from "wagmi/actions";

import { Identity, useIdentity } from "@/components/identity";
import { Card, SectionHeader } from "@/components/page";
import { useStaking } from "@/components/staking/staking";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/misc";
import { Term } from "@/components/ui/term";
import { bondingManager } from "@/lib/abis/BondingManager";
import { L2_CHAIN } from "@/lib/config";
import { shortAddress } from "@/lib/format";
import { useSafeProposals } from "@/lib/hooks/safe";
import { usePortfolioAccounts } from "@/lib/hooks/watchlist";
import { formatRate } from "@/lib/orchestrators/manage";
import { TERMS } from "@/lib/orchestrators/terms";
import { namedActions, type ProposalAction } from "@/lib/safe/proposals";
import { type SafeProposal, safeTxUrl } from "@/lib/safe/queue";
import { useProtocolContract } from "@/lib/staking/contracts";
import type { OrchestratorDetail } from "@/lib/subgraph/network";
import { refreshWhenIndexed } from "@/lib/subgraph/sync";

function CallerName({ address, label }: { address: string; label?: string }) {
  const { name } = useIdentity(address);
  return <>{label ?? name ?? shortAddress(address)}</>;
}

/** The queued proposals that change one setting, each with its change. */
function pendingFor<K extends ProposalAction["kind"]>(
  proposals: SafeProposal[],
  kind: K
) {
  return proposals.flatMap((proposal) =>
    proposal.actions
      .filter((a): a is Extract<ProposalAction, { kind: K }> => a.kind === kind)
      .map((action) => ({ proposal, action }))
  );
}

/**
 * A change already queued in the orchestrator's Safe, so its other owners
 * sign that one instead of proposing it again. Says when it's batched with
 * more, which signing it would do too.
 */
function PendingChange({
  proposal,
  children,
}: {
  proposal: SafeProposal;
  children: React.ReactNode;
}) {
  const others = namedActions(proposal.actions).length - 1;
  return (
    <a
      href={safeTxUrl(proposal.safe, proposal.id)}
      target="_blank"
      rel="noreferrer"
      className="group flex items-start justify-between gap-2 rounded-md bg-hover px-3 py-2 text-ui-caption text-muted-foreground"
    >
      <span>
        <span className="text-foreground">
          {children}
          {others > 0 &&
            `, with ${others} other ${others === 1 ? "action" : "actions"},`}
        </span>{" "}
        is waiting in its Safe · {proposal.confirmations} of {proposal.required}{" "}
        signatures
      </span>
      <ArrowUpRight className="mt-0.5 size-3.5 shrink-0 group-hover:text-foreground" />
    </a>
  );
}

/**
 * An orchestrator's own settings, for whoever runs it: shown when its
 * address is in the portfolio. Each change is signed by the orchestrator in
 * the staking dialog, which asks to connect it first if it isn't.
 */
export function ManageOrchestrator({
  orchestrator: o,
  className,
}: {
  orchestrator: OrchestratorDetail;
  className?: string;
}) {
  const { accounts, walletAddress, inPortfolio } = usePortfolioAccounts();
  const { open } = useStaking();
  const bm = useProtocolContract("BondingManager");
  const mine = inPortfolio(o.id);
  // Kept current: a change can confirm after its dialog is closed, or be
  // made in another app.
  const setting = {
    address: bm,
    abi: bondingManager,
    args: [o.id as `0x${string}`],
    chainId: L2_CHAIN.id,
    query: {
      enabled: Boolean(bm && mine),
      refetchInterval: 15_000,
      refetchOnWindowFocus: true,
    },
  } as const;
  const {
    data: caller,
    isError,
    refetch,
  } = useReadContract({
    ...setting,
    functionName: "transcoderToRewardCaller",
  });
  const { data: onChain, refetch: refetchRates } = useReadContract({
    ...setting,
    functionName: "getTranscoder",
  });
  const rewardCut = onChain ? Number(onChain[1]) / 10_000 : o.rewardCut;
  const feeShare = onChain ? Number(onChain[2]) / 10_000 : o.feeShare;
  const proposals = useSafeProposals(mine ? [o.id] : []);
  // A queued change that's gone was executed (or rejected), usually long
  // after its dialog closed, so what's shown here is read again.
  const config = useConfig();
  const queryClient = useQueryClient();
  const queued = [
    ...pendingFor(proposals, "setRewardCaller"),
    ...pendingFor(proposals, "setRates"),
  ].map((p) => p.proposal.id);
  const queuedKey = queued.join();
  const lastQueued = useRef(queued);
  useEffect(() => {
    const left = lastQueued.current.some((id) => !queued.includes(id));
    lastQueued.current = queued;
    if (!left) return;
    refetch();
    refetchRates();
    // The rest of the page comes from the subgraph, which trails the chain.
    getBlockNumber(config, { chainId: L2_CHAIN.id })
      .catch(() => undefined)
      .then((block) =>
        refreshWhenIndexed(queryClient, block, [
          ["orchestrator"],
          ["orchestrators"],
        ])
      );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queuedKey]);
  if (!mine) return null;

  const labelOf = (address: string) =>
    accounts.find((a) => a.address === address)?.label;

  const account = o.id;
  const set = caller != null && caller !== zeroAddress;
  return (
    <section className={className}>
      <SectionHeader
        title="Manage"
        description={
          walletAddress === account
            ? undefined
            : "Connect this orchestrator to make changes"
        }
      />
      <Card className="grid grid-cols-1 divide-y divide-(--hairline) md:grid-cols-2 md:divide-x md:divide-y-0">
        <div className="flex flex-col gap-3 p-5">
          <span className="text-ui-caption text-muted-foreground">
            <Term hint={TERMS.rewardCaller}>Reward caller</Term>
          </span>
          {isError && caller == null ? (
            <p className="text-ui-body text-muted-foreground">
              Couldn&apos;t load it just now.{" "}
              <button
                type="button"
                onClick={() => refetch()}
                className="cursor-pointer font-medium text-foreground underline-offset-2 hover:underline"
              >
                Try again
              </button>
            </p>
          ) : caller == null ? (
            <Skeleton className="h-7 w-40" />
          ) : set ? (
            <Identity
              address={caller.toLowerCase()}
              size={26}
              label={labelOf(caller.toLowerCase())}
            />
          ) : (
            <p className="text-ui-body text-muted-foreground">
              Not set. Let another wallet call reward, so this one can stay
              offline.
            </p>
          )}
          {pendingFor(proposals, "setRewardCaller").map(
            ({ proposal, action }) => (
              <PendingChange key={proposal.id} proposal={proposal}>
                {action.caller ? (
                  <>
                    Change to{" "}
                    <CallerName
                      address={action.caller}
                      label={labelOf(action.caller)}
                    />
                  </>
                ) : (
                  "Removing it"
                )}
              </PendingChange>
            )
          )}
          {caller != null && (
            <div className="flex gap-2">
              <Button
                size="sm"
                onClick={() => open({ kind: "setRewardCaller", account })}
              >
                {set ? "Change" : "Set reward caller"}
              </Button>
              {set && (
                <Button
                  size="sm"
                  onClick={() =>
                    open({ kind: "setRewardCaller", account, remove: true })
                  }
                >
                  Remove
                </Button>
              )}
            </div>
          )}
        </div>
        <div className="flex flex-col justify-between gap-3 p-5">
          <div className="flex flex-col gap-3">
            <span className="text-ui-caption text-muted-foreground">
              Reward cut · Fee share
            </span>
            <span className="text-ui-body tabular-nums">
              {rewardCut.toFixed(1)}% · {feeShare.toFixed(1)}%
            </span>
            {pendingFor(proposals, "setRates").map(({ proposal, action }) => (
              <PendingChange key={proposal.id} proposal={proposal}>
                Change to {formatRate(action.rewardCut)}% ·{" "}
                {formatRate(action.feeShare)}%
              </PendingChange>
            ))}
          </div>
          <div className="flex">
            <Button
              size="sm"
              onClick={() => open({ kind: "setRates", account })}
            >
              Change
            </Button>
          </div>
        </div>
      </Card>
    </section>
  );
}
