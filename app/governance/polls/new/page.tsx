"use client";

import { useConnectModal } from "@rainbow-me/rainbowkit";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowLeft,
  Check,
  ExternalLink,
  FileText,
  Loader2,
} from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toHex } from "viem";
import { useAccount, useReadContract } from "wagmi";

import { useGovernanceTx } from "@/components/governance/use-governance-tx";
import {
  Card,
  EmptyState,
  ErrorNotice,
  Page,
  PageHeader,
} from "@/components/page";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/misc";
import { SafeProposed } from "@/components/wallet/safe-proposed";
import { bondingManager } from "@/lib/abis/BondingManager";
import { pollCreator } from "@/lib/abis/PollCreator";
import { trackTransactionFailed } from "@/lib/analytics";
import { cn } from "@/lib/cn";
import { CONTRACTS, L2_CHAIN, txUrl } from "@/lib/config";
import { formatLPT, fromWei } from "@/lib/format";
import { useProtocolContract } from "@/lib/staking/contracts";

type Lip = { lip: string; title: string; created: string | null; url: string };

async function fetchLips(): Promise<{ commit: string; lips: Lip[] }> {
  const res = await fetch("/api/governance/lips");
  const json = await res.json();
  if (!res.ok) throw new Error(json.error ?? "Couldn't load LIPs");
  return json;
}

const LIPS_REPO = "https://github.com/livepeer/LIPs";
const LIP_PROCESS = `${LIPS_REPO}/blob/master/LIPs/LIP-1.md`;

/**
 * Put a LIP to a stake-weighted poll. PollCreator requires 100 LPT of
 * delegated stake (or an orchestrator's total stake) and no fee; the LIP's
 * text is pinned to IPFS by the explorer and the poll points at it.
 */
/** Which commit of the LIPs repository the list was read from. */
function CheckedAgainst({ commit }: { commit: string }) {
  return (
    <p className="text-ui-caption text-muted-foreground">
      Checked against{" "}
      <a
        href={`${LIPS_REPO}/tree/${commit}`}
        target="_blank"
        rel="noreferrer"
        className="font-mono underline-offset-4 hover:text-foreground hover:underline"
      >
        livepeer/LIPs@{commit.slice(0, 7)}
      </a>
    </p>
  );
}

export default function NewPollPage() {
  const { address, isConnected } = useAccount();
  const { openConnectModal } = useConnectModal();
  const bm = useProtocolContract("BondingManager");
  const [selected, setSelected] = useState<string | null>(null);
  const [pinning, setPinning] = useState(false);
  const tx = useGovernanceTx("create_poll");

  const lips = useQuery({
    queryKey: ["pollable-lips"],
    queryFn: fetchLips,
    staleTime: 5 * 60_000,
  });
  const { data: cost } = useReadContract({
    address: CONTRACTS.pollCreator,
    abi: pollCreator,
    functionName: "POLL_CREATION_COST",
    chainId: L2_CHAIN.id,
    query: { staleTime: Infinity },
  });
  const { data: stake } = useReadContract({
    address: bm,
    abi: bondingManager,
    functionName: "pendingStake",
    // The round is ignored: pendingStake always counts through the current
    // round, and PollCreator.createPoll passes 0 too.
    args: [address!, 0n],
    chainId: L2_CHAIN.id,
    query: { enabled: Boolean(bm && address), refetchOnWindowFocus: true },
  });
  const { data: orchestratorStake } = useReadContract({
    address: bm,
    abi: bondingManager,
    functionName: "transcoderTotalStake",
    args: [address!],
    chainId: L2_CHAIN.id,
    query: { enabled: Boolean(bm && address), refetchOnWindowFocus: true },
  });

  const required = cost as bigint | undefined;
  const has = [stake, orchestratorStake]
    .map((v) => (v as bigint | undefined) ?? 0n)
    .reduce((a, b) => (a > b ? a : b), 0n);
  const eligible = required != null && has >= required;
  const busy = pinning || tx.signing || tx.confirming;

  const create = async () => {
    if (!selected) return;
    tx.setError(null);
    setPinning(true);
    let hash: string;
    try {
      const res = await fetch("/api/governance/polls", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ lip: selected }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Couldn't pin the LIP");
      hash = json.hash;
    } catch (e) {
      tx.setError(e instanceof Error ? e.message : String(e));
      // Pinning is part of creating it: the press failed all the same.
      trackTransactionFailed("create_poll", e);
      return;
    } finally {
      setPinning(false);
    }
    await tx.send({
      address: CONTRACTS.pollCreator,
      abi: pollCreator,
      functionName: "createPoll",
      args: [toHex(hash)],
    });
  };

  const chosen = lips.data?.lips.find((l) => l.lip === selected);

  return (
    <Page className="max-w-[760px]">
      <Link
        href="/governance?tab=polls"
        className="mb-6 inline-flex items-center gap-1.5 text-ui-caption text-muted-foreground hover:text-foreground lg:hidden"
      >
        <ArrowLeft className="size-3.5" /> Governance
      </Link>
      <PageHeader
        title="New poll"
        description="Put a proposed LIP to a stake-weighted vote. Polls run for about 8 days and need 33.33% of stake to vote, with more than half voting yes. Creating one needs 100 LPT staked and costs no LPT."
      />

      {tx.proposed && address ? (
        <Card className="px-5">
          <SafeProposed safe={address}>
            The poll for LIP-{selected} is queued in your Safe. It opens once
            the owners sign and execute it.
          </SafeProposed>
        </Card>
      ) : tx.confirmed ? (
        <Card>
          <EmptyState
            icon={<Check />}
            title={`Poll created for LIP-${selected}`}
            description="It appears in Governance as soon as the network data catches up, usually within a minute."
            action={
              <div className="flex gap-2">
                <Button
                  size="sm"
                  render={<Link href="/governance?tab=polls" />}
                >
                  Go to polls
                </Button>
                {tx.hash && (
                  <Button
                    size="sm"
                    variant="ghost"
                    render={
                      <a
                        href={txUrl(tx.hash)}
                        target="_blank"
                        rel="noreferrer"
                      />
                    }
                  >
                    Arbiscan <ExternalLink />
                  </Button>
                )}
              </div>
            }
          />
        </Card>
      ) : lips.error ? (
        <ErrorNotice error={lips.error} onRetry={() => lips.refetch()} />
      ) : !lips.data ? (
        <div className="flex flex-col gap-2">
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} className="h-16 w-full rounded-md" />
          ))}
        </div>
      ) : lips.data.lips.length === 0 ? (
        // The whole page is empty, so no card. On desktop, where the title
        // is in the header, it's centred in the space under it (the header's
        // 56px plus Page's 24px top and 64px bottom padding), lifted a
        // little since true centre reads low. On phones it follows the
        // title and description, which already start the page.
        <div className="flex justify-center lg:min-h-[calc(100dvh-9rem)] lg:items-center lg:pb-[10vh]">
          <EmptyState
            className="pt-2 lg:pt-12"
            icon={<FileText />}
            title="No LIPs are open for a poll"
            description="Only LIPs with status Proposed, and without a poll already, can be put to a vote. Propose a LIP in the LIPs repository first."
            action={
              <div className="flex flex-col items-center gap-5">
                <div className="flex flex-wrap justify-center gap-2">
                  <Button
                    size="sm"
                    render={
                      <a href={LIP_PROCESS} target="_blank" rel="noreferrer" />
                    }
                  >
                    How to write a LIP <ExternalLink />
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    render={
                      <a href={LIPS_REPO} target="_blank" rel="noreferrer" />
                    }
                  >
                    LIPs repository <ExternalLink />
                  </Button>
                </div>
                <CheckedAgainst commit={lips.data.commit} />
              </div>
            }
          />
        </div>
      ) : (
        <>
          {/* Native radios: arrow keys move between LIPs and Tab leaves the
              group, as screen readers and keyboards expect. */}
          <fieldset className="flex flex-col gap-2" disabled={busy}>
            <legend className="sr-only">LIP to put to a poll</legend>
            {lips.data.lips.map((l) => {
              const on = l.lip === selected;
              return (
                <div
                  key={l.lip}
                  className={cn(
                    "surface flex items-center gap-4 px-4 py-3.5 transition-colors has-focus-visible:ring-1 has-focus-visible:ring-green-bright/40",
                    on ? "border-foreground/40" : "hover:bg-hover/60"
                  )}
                >
                  <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-4">
                    <input
                      type="radio"
                      name="lip"
                      value={l.lip}
                      checked={on}
                      onChange={() => setSelected(l.lip)}
                      className="peer sr-only"
                    />
                    <span
                      aria-hidden="true"
                      className={cn(
                        "flex size-4 shrink-0 items-center justify-center rounded-full border",
                        on ? "border-foreground" : "border-border"
                      )}
                    >
                      {on && (
                        <span className="size-2 rounded-full bg-foreground" />
                      )}
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate text-ui-body text-foreground">
                        LIP-{l.lip}: {l.title}
                      </span>
                      {l.created && (
                        <span className="text-ui-caption text-muted-foreground">
                          Created {l.created}
                        </span>
                      )}
                    </span>
                  </label>
                  <a
                    href={l.url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex shrink-0 items-center gap-1 text-ui-caption text-muted-foreground hover:text-foreground"
                  >
                    Read <ExternalLink className="size-3" />
                  </a>
                </div>
              );
            })}
          </fieldset>

          <div className="mt-3">
            <CheckedAgainst commit={lips.data.commit} />
          </div>

          <div className="mt-6 flex flex-col items-end gap-2">
            {tx.error && (
              <p className="text-ui-caption text-destructive">{tx.error}</p>
            )}
            {!isConnected ? (
              <Button variant="primary" onClick={() => openConnectModal?.()}>
                Connect wallet to create a poll
              </Button>
            ) : (
              <>
                {required != null && !eligible && (
                  <p className="text-ui-caption text-muted-foreground">
                    You need {formatLPT(fromWei(required))} staked to create a
                    poll. This wallet has {formatLPT(fromWei(has))}.
                  </p>
                )}
                <Button
                  variant="primary"
                  disabled={!chosen || !eligible || busy || tx.checking}
                  onClick={create}
                >
                  {busy && <Loader2 className="animate-spin" />}
                  {pinning
                    ? "Preparing LIP…"
                    : tx.signing
                    ? "Confirm in wallet…"
                    : tx.confirming
                    ? "Creating poll…"
                    : chosen
                    ? `Create poll for LIP-${chosen.lip}`
                    : "Choose a LIP"}
                </Button>
              </>
            )}
          </div>
        </>
      )}
    </Page>
  );
}
