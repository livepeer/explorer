"use client";

import { useQueryClient } from "@tanstack/react-query";
import { Check, ExternalLink, Loader2 } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  encodeFunctionData,
  formatUnits,
  getAddress,
  type Hex,
  zeroAddress,
} from "viem";
import {
  useAccount,
  useReadContract,
  useReadContracts,
  useSwitchChain,
} from "wagmi";

import { useBridge } from "@/components/bridge/context";
import { Identity, useIdentity } from "@/components/identity";
import { roundState, useNow } from "@/components/shell/round-clock";
import { Button } from "@/components/ui/button";
import {
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { SafeProposed } from "@/components/wallet/safe-proposed";
import { bondingManager } from "@/lib/abis/BondingManager";
import { livepeerToken } from "@/lib/abis/LivepeerToken";
import { roundsManager } from "@/lib/abis/RoundsManager";
import { trackTransactionFailed, type TxAction } from "@/lib/analytics";
import { useL1Lpt } from "@/lib/bridge/withdrawals";
import { cn } from "@/lib/cn";
import { L2_CHAIN, PROTOCOL_CONTRACTS, txUrl } from "@/lib/config";
import {
  formatDuration,
  formatLPT,
  fromWei,
  shortAddress,
  toWei,
} from "@/lib/format";
import {
  ensUncheckedMessage,
  recheckEns,
  useAddressInput,
} from "@/lib/hooks/address-input";
import { LIVE_READ, refetchUntil } from "@/lib/hooks/live-read";
import {
  hasSetRatesKey,
  useHasSetRates,
  useNextActiveSet,
  useOrchestrators,
  useProtocol,
} from "@/lib/hooks/queries";
import { safeAppUrl, useIsSafe, useSafeProposals } from "@/lib/hooks/safe";
import { usePortfolioAccounts } from "@/lib/hooks/watchlist";
import {
  formatRate,
  parseRate,
  RATE_UNIT,
  ratesBlocker,
} from "@/lib/orchestrators/manage";
import {
  activeSetEntry,
  queuedSetup,
  type SetupStep,
  setupSteps,
  setupTerms,
} from "@/lib/orchestrators/setup";
import { safeTxUrl } from "@/lib/safe/queue";
import { imitatedWallet, imitationMessage } from "@/lib/staking/authorization";
import {
  missesFeesMessage,
  missesRewardsMessage,
  settlesEarly,
} from "@/lib/staking/claim-hold";
import { useProtocolContract } from "@/lib/staking/contracts";
import { bondHints } from "@/lib/staking/hints";
import { refreshWhenIndexed } from "@/lib/subgraph/sync";
import {
  NOT_ENOUGH_LPT,
  notSwitched,
  REVERTED,
  TxBlocked,
  txErrorMessage,
} from "@/lib/tx";

import { RateField, RewardCallerField } from "./manage-fields";
import {
  AmountField,
  Notice,
  OnEthereum,
  REWARD_CALLER_GUIDE,
  Steps,
  useStaking,
  useTx,
} from "./staking";

/** How to run the node, once the wallet is set up. */
const ORCHESTRATOR_GUIDE =
  "https://docs.livepeer.org/network/guides/orchestrator-activate";

/** One decision at a time, then everything that will be signed. */
type Screen = "stake" | "settings" | "review";
const SCREEN_LABEL: Record<Screen, string> = {
  stake: "Stake",
  settings: "Settings",
  review: "Review",
};

const STEP_ACTION: Record<SetupStep, TxAction> = {
  approve: "approve",
  stake: "become_orchestrator",
  rates: "set_rates",
  caller: "set_reward_caller",
};

const LINK =
  "font-medium text-foreground underline-offset-2 hover:underline cursor-pointer";

function GuideLink({ href, children }: { href: string; children: string }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className={LINK}>
      {children}
    </a>
  );
}

/** A transaction to sign, with what it sets, ticked off once it's done. */
function Transaction({
  n,
  label,
  value,
  detail,
  state,
}: {
  /** Its place in the order; none when they're all signed at once. */
  n: number | null;
  label: string;
  value?: string;
  detail?: string;
  state: "done" | "current" | "waiting";
}) {
  return (
    <li className="flex gap-3 px-3 py-2.5">
      {n != null && (
        <span
          className={cn(
            "flex size-5 shrink-0 items-center justify-center rounded-full border text-[10px]",
            state === "done"
              ? "border-transparent bg-green-subtle text-green-bright"
              : state === "current"
              ? "border-foreground text-foreground"
              : "border-border text-subtle-foreground"
          )}
        >
          {state === "done" ? (
            <Check className="size-3" aria-label="Done" />
          ) : (
            n
          )}
        </span>
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex flex-wrap justify-between gap-x-4 text-ui-body">
          <span
            className={
              state === "waiting" ? "text-muted-foreground" : "text-foreground"
            }
          >
            {label}
          </span>
          {value && (
            <span className="text-muted-foreground tabular-nums">{value}</span>
          )}
        </div>
        {detail && (
          <span className="font-mono text-ui-caption break-all text-muted-foreground">
            {detail}
          </span>
        )}
      </div>
    </li>
  );
}

/**
 * Sets the connected wallet up as an orchestrator. Everything is chosen
 * first, then signed: one transaction at a time from a wallet, or all of
 * them as one proposal inside Safe{Wallet}.
 *
 * Rates come right after the stake because it can put the wallet in the
 * active set next round, and an active orchestrator's rates are fixed until
 * it has called reward.
 */
export function BecomeOrchestrator({
  signer,
  onDone,
}: {
  signer: string;
  onDone: () => void;
}) {
  const me = signer as `0x${string}`;
  const { chainId, connector } = useAccount();
  const { switchChainAsync } = useSwitchChain();
  const queryClient = useQueryClient();
  const { open } = useStaking();
  const { bridge } = useBridge();
  const bm = useProtocolContract("BondingManager");
  const token = useProtocolContract("LivepeerToken");
  const { data: protocol } = useProtocol();
  const { data: orchestrators } = useOrchestrators();
  const { accounts } = usePortfolioAccounts();
  const isSafe = useIsSafe(signer);
  const safeApp = connector?.id === "safe";
  const queued = useSafeProposals(isSafe ? [signer] : [])
    .map((proposal) => ({
      proposal,
      setup: queuedSetup(proposal.actions, signer),
    }))
    .find((q) => q.setup);

  const [amount, setAmount] = useState("");
  const [typedCut, setTypedCut] = useState<string | null>(null);
  const [typedShare, setTypedShare] = useState<string | null>(null);
  const [callerInput, setCallerInput] = useState("");
  const caller = useAddressInput(callerInput);
  const [screen, setScreen] = useState<Screen>("stake");
  const [done, setDone] = useState<ReadonlySet<SetupStep>>(new Set());
  // Confirmed, but not yet seen by the node that answers for the next step.
  const [awaiting, setAwaiting] = useState<SetupStep | null>(null);
  const [late, setLate] = useState(false);
  const syncing = awaiting != null;
  const [error, setError] = useState<string | null>(null);
  // From the press of the button, so nothing changes or is sent twice
  // during the checks before the wallet is asked.
  const [submitting, setSubmitting] = useState(false);

  /* ── What the chain says ─────────────────────────────────────────────── */

  const onBm = { address: bm, abi: bondingManager, chainId: L2_CHAIN.id };
  const onRounds = {
    address: PROTOCOL_CONTRACTS.RoundsManager,
    abi: roundsManager,
    chainId: L2_CHAIN.id,
  } as const;
  const {
    data: reads,
    isError: unread,
    refetch,
  } = useReadContracts({
    allowFailure: false,
    contracts: [
      { ...onBm, functionName: "getDelegator", args: [me] },
      { ...onBm, functionName: "getTranscoder", args: [me] },
      { ...onBm, functionName: "isActiveTranscoder", args: [me] },
      { ...onBm, functionName: "isRegisteredTranscoder", args: [me] },
      { ...onBm, functionName: "transcoderToRewardCaller", args: [me] },
      { ...onBm, functionName: "getTranscoderPoolMaxSize" },
      { ...onRounds, functionName: "currentRound" },
      { ...onRounds, functionName: "currentRoundInitialized" },
      { ...onRounds, functionName: "currentRoundLocked" },
    ],
    query: { ...LIVE_READ, enabled: Boolean(bm) },
  });
  const [
    delegator,
    transcoder,
    active,
    registered,
    callerNow,
    poolSize,
    round,
    roundInitialized,
    roundLocked,
  ] = reads ?? [];
  const { data: balanceWei, refetch: refetchBalance } = useReadContract({
    address: token,
    abi: livepeerToken,
    functionName: "balanceOf",
    args: [me],
    chainId: L2_CHAIN.id,
    query: { ...LIVE_READ, enabled: Boolean(token) },
  });
  const { data: allowance, refetch: refetchAllowance } = useReadContract({
    address: token,
    abi: livepeerToken,
    functionName: "allowance",
    args: [me, bm!],
    chainId: L2_CHAIN.id,
    query: { ...LIVE_READ, enabled: Boolean(token && bm) },
  });

  // Stake this wallet has with another orchestrator, which comes along.
  const from =
    delegator && delegator[0] > 0n && delegator[2].toLowerCase() !== signer
      ? (delegator[2].toLowerCase() as `0x${string}`)
      : undefined;
  const { data: leaving, isError: leavingUnread } = useReadContracts({
    allowFailure: false,
    contracts: [
      { ...onBm, functionName: "pendingStake", args: [me, round ?? 0n] },
      { ...onBm, functionName: "isActiveTranscoder", args: [from!] },
      { ...onBm, functionName: "getTranscoder", args: [from!] },
    ],
    query: {
      ...LIVE_READ,
      enabled: Boolean(bm && from && round != null),
    },
  });
  const { name: fromEns } = useIdentity(from ?? null);
  const moved = from && leaving ? fromWei(leaving[0]) : 0;

  const l1Wallets = useMemo(() => [signer], [signer]);
  const onEthereum = useL1Lpt(l1Wallets).get(signer) ?? 0;

  const { data: nextSet } = useNextActiveSet();
  // Only worth asking about zeros. If it can't be read they're taken as
  // never set, and setting them again does no harm.
  const zeroRates = transcoder?.[1] === 0n && transcoder[2] === 0n;
  const setBefore = useHasSetRates(signer, zeroRates);
  const ratesSet = transcoder != null && (!zeroRates || !!setBefore.data);

  const loaded =
    reads != null &&
    (!zeroRates || !setBefore.isLoading) &&
    balanceWei != null &&
    allowance != null &&
    isSafe !== undefined &&
    (!from || leaving != null);
  const now = useNow(60_000);
  const nextRoundIn = protocol ? roundState(protocol, now).remaining : null;
  const nextRound =
    nextRoundIn != null && nextRoundIn > 60
      ? `, in about ${formatDuration(nextRoundIn)}`
      : "";

  /* ── What's been chosen ──────────────────────────────────────────────── */

  const amountWei = (() => {
    try {
      return amount ? toWei(amount) : 0n;
    } catch {
      return 0n;
    }
  })();
  const ratesNow = {
    cut: Number(transcoder?.[1] ?? 0n),
    share: Number(transcoder?.[2] ?? 0n),
  };
  // Rates kept from an earlier time as an orchestrator are a start; a wallet
  // that never set any has to choose, instead of passing over two zeros.
  const shown = (rate: number) => (ratesSet ? formatRate(rate) : "");
  const cutValue = typedCut ?? shown(ratesNow.cut);
  const shareValue = typedShare ?? shown(ratesNow.share);
  const rates = { cut: parseRate(cutValue), share: parseRate(shareValue) };

  const current =
    callerNow == null || callerNow === zeroAddress
      ? undefined
      : callerNow.toLowerCase();
  const typed = caller.address;
  const imitated = typed ? imitatedWallet(typed, accounts) : undefined;
  const callerProblem = caller.disagree
    ? "Ethereum nodes gave different addresses for that name, so it can't be trusted. Paste the address instead."
    : caller.invalid || typed === zeroAddress
    ? "Not a valid address or ENS name"
    : typed === signer
    ? "That's this wallet, which can always call reward itself. Use a separate one."
    : typed && typed === current && !done.has("caller")
    ? "That's already the reward caller."
    : imitated
    ? imitationMessage(imitated)
    : null;
  const callerEntered = callerInput.trim() !== "";
  const callerReady =
    !callerEntered || (Boolean(typed) && !callerProblem && !caller.resolving);

  const steps = setupSteps({
    registered: Boolean(registered),
    amount: amountWei,
    allowance: allowance ?? 0n,
    rates,
    ratesNow,
    ratesSet,
    caller: callerEntered,
    done,
  });
  const next = steps.find((s) => !s.done)?.step;
  const staking = steps.some((s) => s.step === "stake" && !s.done);
  const pendingRates = steps.some((s) => s.step === "rates" && !s.done);
  const finished = loaded && done.size > 0 && !next && !syncing;

  /* ── What stands in the way ──────────────────────────────────────────── */

  // Checked before the stake too: staking when rates can't follow would
  // leave the wallet active on rates it didn't choose.
  const blocker =
    loaded && (staking || pendingRates)
      ? ratesBlocker({
          registered: true,
          active: Boolean(active),
          lastRewardRound: Number(transcoder![0]),
          currentRound: Number(round),
          roundInitialized: roundInitialized!,
          roundLocked: roundLocked! && pendingRates,
        })
      : null;
  // Only new rates wait on reward; stake can still be added.
  const blocked =
    blocker === "reward_not_called" && !pendingRates ? null : blocker;

  const settles =
    from && delegator && leaving && round != null
      ? settlesEarly({
          bonded: delegator[0],
          lastClaimRound: Number(delegator[5]),
          currentRound: Number(round),
          orchestratorActive: leaving[1],
          lastRewardRound: Number(leaving[2][0]),
        })
      : null;
  const settling = { doing: "Moving your stake", verb: "move it" };
  const fromName = fromEns ?? (from ? shortAddress(from) : "");

  const total =
    // Stake others have already delegated to this wallet, and its own.
    fromWei(delegator?.[3] ?? 0n) + (staking ? moved + Number(amount || 0) : 0);
  // Null until it's known: never taken for an active set with room.
  const entryNow =
    loaded && poolSize != null && nextSet
      ? activeSetEntry({
          others: nextSet.filter((o) => o.id !== signer),
          size: Number(poolSize),
          total,
          moving: staking && from ? { from, amount: moved } : undefined,
        })
      : null;
  // As it was when moved stake was signed for: the subgraph takes a while to
  // take it off the orchestrator it left.
  const [entryMoved, setEntryMoved] = useState<typeof entryNow>(null);
  const entry = (done.has("stake") && entryMoved) || entryNow;

  const enough = amountWei > 0n || moved > 0;
  const canRun =
    loaded &&
    !blocked &&
    !syncing &&
    Boolean(next && bm && token) &&
    rates.cut != null &&
    rates.share != null &&
    callerReady &&
    (!staking || (enough && amountWei <= balanceWei));

  /* ── Signing ─────────────────────────────────────────────────────────── */

  // Marked done once a node shows it: the next step is refused by one that
  // is a block behind. It's asked every second at first, then as often as
  // the reads above repeat, for as long as that takes.
  const seen: Record<SetupStep, boolean> = {
    approve: (allowance ?? 0n) >= amountWei,
    stake: registered === true,
    rates: rates.cut === ratesNow.cut && rates.share === ratesNow.share,
    caller: typed != null && typed === current,
  };
  const arrived = awaiting != null && seen[awaiting];
  useEffect(() => {
    if (!awaiting || !arrived) return;
    setDone((d) => new Set(d).add(awaiting));
    setAwaiting(null);
  }, [awaiting, arrived]);
  const confirmed = (step: SetupStep, look: () => Promise<boolean>) => () => {
    setLate(false);
    setAwaiting(step);
    look().then((found) => setLate(!found));
  };
  const approveTx = useTx(
    confirmed("approve", () =>
      refetchUntil(refetchAllowance, (a) => (a ?? 0n) >= amountWei)
    ),
    signer,
    isSafe,
    STEP_ACTION.approve
  );
  const stakeTx = useTx(
    confirmed("stake", () => {
      refetchBalance();
      return refetchUntil(refetch, (r) => r?.[3] === true);
    }),
    signer,
    isSafe,
    STEP_ACTION.stake
  );
  const ratesTx = useTx(
    confirmed("rates", () => {
      // Known now, before the subgraph has it.
      queryClient.setQueryData(hasSetRatesKey(signer), true);
      return refetchUntil(
        refetch,
        (r) =>
          Number(r?.[1][1]) === rates.cut && Number(r?.[1][2]) === rates.share
      );
    }),
    signer,
    isSafe,
    STEP_ACTION.rates
  );
  const callerTx = useTx(
    confirmed("caller", () =>
      refetchUntil(refetch, (r) => r?.[4].toLowerCase() === typed)
    ),
    signer,
    isSafe,
    STEP_ACTION.caller
  );
  const txs = {
    approve: approveTx,
    stake: stakeTx,
    rates: ratesTx,
    caller: callerTx,
  };
  const list = Object.values(txs);
  const busy = submitting || list.some((t) => t.busy);
  const stage = list.find((t) => t.stage)?.stage;
  const proposal = list.find((t) => t.proposed);
  const reverted = list.some((t) => t.reverted);
  const started = done.size > 0 || busy || syncing;
  const pendingHash = isSafe ? undefined : list.find((t) => t.busy)?.hash;

  useEffect(() => {
    if (reverted) setError(REVERTED);
  }, [reverted]);

  const refresh = (block: bigint | undefined) => {
    // Pages that read this wallet's status from the chain.
    queryClient.invalidateQueries({ queryKey: ["readContracts"] });
    return refreshWhenIndexed(queryClient, block, [
      ["portfolio"],
      ["account-events"],
      ["orchestrators"],
      ["orchestrator"],
      ["events"],
    ]);
  };
  const lastBlock = [callerTx, ratesTx, stakeTx].find((t) => t.block)?.block;
  // After each one, not just the last: the dialog can be closed partway.
  useEffect(() => {
    if (lastBlock) refresh(lastBlock);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastBlock]);
  useEffect(() => {
    if (finished) toast.success("Orchestrator set up");
  }, [finished]);

  const calls = () => {
    const hints = bondHints(
      (orchestrators ?? []).map((o) => ({ id: o.id, stake: o.totalStake })),
      { to: signer, from, amount: Number(amount || 0), moved }
    );
    return {
      approve: {
        address: token!,
        abi: livepeerToken,
        functionName: "approve",
        // Exactly what's being staked: this wallet signs rarely.
        args: [bm!, amountWei],
      },
      stake: {
        address: bm!,
        abi: bondingManager,
        functionName: "bondWithHint",
        args: [
          amountWei,
          me,
          hints.oldDelegate.prev,
          hints.oldDelegate.next,
          hints.newDelegate.prev,
          hints.newDelegate.next,
        ],
      },
      rates: {
        address: bm!,
        abi: bondingManager,
        functionName: "transcoder",
        args: [BigInt(rates.cut!), BigInt(rates.share!)],
      },
      caller: {
        address: bm!,
        abi: bondingManager,
        functionName: "setRewardCaller",
        args: [typed as `0x${string}`],
      },
    } as const;
  };

  const run = async (step: SetupStep) => {
    // A name that now points somewhere else is never signed for.
    if ((step === "caller" || safeApp) && callerEntered && caller.ens) {
      const again = await recheckEns(caller.ens, typed!);
      if (again === "unchecked") {
        throw new TxBlocked(ensUncheckedMessage(caller.ens));
      }
      if (again === "moved") {
        throw new TxBlocked(
          `${caller.ens} no longer points to the address shown, so nothing was sent. Enter it again.`
        );
      }
    }
    if (staking && amountWei > 0n) {
      // Read again: another app may have spent the LPT since.
      const { data } = await refetchBalance();
      if ((data ?? 0n) < amountWei) {
        throw new TxBlocked(NOT_ENOUGH_LPT, "insufficient_lpt");
      }
    }
    const all = calls();
    if (step === "stake" && from) setEntryMoved(entryNow);
    if (safeApp) {
      await stakeTx.sendBatch(
        steps
          .filter((s) => !s.done)
          .map(({ step: s }) => ({
            to: all[s].address,
            data: encodeFunctionData(
              all[s] as Parameters<typeof encodeFunctionData>[0]
            ) as Hex,
          }))
      );
      return;
    }
    await txs[step].send(all[step] as Parameters<typeof stakeTx.send>[0]);
  };

  /* ── What it looks like ──────────────────────────────────────────────── */

  const pageLink = (
    <Link href={`/orchestrators/${signer}`} onClick={onDone} className={LINK}>
      its page
    </Link>
  );

  if (proposal) {
    return (
      <>
        <DialogHeader>
          <DialogTitle>Sent to your Safe</DialogTitle>
        </DialogHeader>
        <DialogBody>
          <SafeProposed safe={signer} id={proposal.hash} onExecuted={refresh}>
            {safeApp
              ? undefined
              : "Once your Safe's owners sign and execute it, open this again for the next step."}
          </SafeProposed>
        </DialogBody>
        <DialogFooter>
          <Button
            variant="primary"
            onClick={onDone}
            className="w-full sm:w-auto"
          >
            Done
          </Button>
        </DialogFooter>
      </>
    );
  }

  // Set up before this was opened: its settings are on its own page.
  if (loaded && registered && !started && ratesSet) {
    return (
      <>
        <DialogHeader>
          <DialogTitle>Already an orchestrator</DialogTitle>
          <DialogDescription>
            This wallet has its own stake and rates. Change them from {pageLink}
            .
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <div className="rounded-lg border border-hairline p-3">
            <Identity
              address={signer}
              href={null}
              size={26}
              secondary={`${formatRate(
                ratesNow.cut
              )}% reward cut · ${formatRate(ratesNow.share)}% fee share`}
            />
          </div>
          {!current && (
            <Notice>
              It has no reward caller, so it has to call reward itself every
              round.
            </Notice>
          )}
        </DialogBody>
        <DialogFooter>
          <Button onClick={onDone} className="w-full sm:w-auto">
            Done
          </Button>
          {!current && (
            <Button
              variant="primary"
              className="w-full sm:w-auto"
              onClick={() => open({ kind: "setRewardCaller", account: signer })}
            >
              Set reward caller
            </Button>
          )}
        </DialogFooter>
      </>
    );
  }

  if (finished) {
    const hash = [callerTx, ratesTx, stakeTx].find((t) => t.hash)?.hash;
    return (
      <>
        <DialogHeader>
          <DialogTitle>Orchestrator set up</DialogTitle>
        </DialogHeader>
        <DialogBody>
          <div className="flex flex-col items-center gap-3 py-4 text-center">
            <span className="flex size-12 items-center justify-center rounded-full bg-green-subtle text-green-bright">
              <Check className="size-6" />
            </span>
            <p className="max-w-[44ch] text-ui-body text-balance text-muted-foreground">
              {active
                ? "It's in the active set now."
                : entry?.enters
                ? `It joins the active set when the next round starts${nextRound}. Have your node and reward calls running by then.`
                : entry
                ? `It joins the active set once its total stake passes about ${formatLPT(
                    entry.threshold
                  )}. LPT delegated from other wallets counts.`
                : `It joins the active set once its total stake is among the ${Number(
                    poolSize
                  )} largest. LPT delegated from other wallets counts.`}
            </p>
            <GuideLink href={ORCHESTRATOR_GUIDE}>Set up your node</GuideLink>
            {hash && (
              <a
                href={txUrl(hash)}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-ui-caption text-muted-foreground underline-offset-4 hover:underline"
              >
                View on Arbiscan <ExternalLink className="size-3" />
              </a>
            )}
          </div>
        </DialogBody>
        <DialogFooter>
          <Button
            variant="primary"
            onClick={onDone}
            className="w-full sm:w-auto"
          >
            Done
          </Button>
        </DialogFooter>
      </>
    );
  }

  const balance = fromWei(balanceWei ?? 0n);
  // Opened again after staking, there's only the rest left to choose.
  const screens: Screen[] =
    staking || done.has("stake")
      ? ["stake", "settings", "review"]
      : ["settings", "review"];
  const at = Math.max(0, screens.indexOf(screen));
  const shownScreen = screens[at];
  // Back to change what isn't signed yet; the stake goes first.
  const back = at > 0 && !busy && !syncing ? screens[at - 1] : undefined;
  const canGoBack = back && !(back === "stake" && started);
  const ready =
    loaded &&
    (shownScreen === "stake"
      ? enough && amountWei <= balanceWei
      : rates.cut != null && rates.share != null && callerReady && next);

  const cta = safeApp
    ? "Send to your Safe"
    : next === "approve"
    ? "Approve LPT"
    : next === "stake"
    ? from
      ? "Move stake to yourself"
      : "Stake to yourself"
    : next === "rates"
    ? "Set rates"
    : "Set reward caller";

  const staked = formatLPT(moved + Number(amount || 0));
  const describe: Record<
    SetupStep,
    { label: string; value?: string; detail?: string }
  > = {
    approve: { label: "Approve LPT", value: formatLPT(Number(amount || 0)) },
    stake: {
      label: from ? "Move stake to yourself" : "Stake to yourself",
      // Once it's staked, what the chain says this wallet has with itself.
      value: done.has("stake")
        ? formatLPT(fromWei(delegator?.[0] ?? 0n))
        : staked,
    },
    rates: {
      label: "Set rates",
      value:
        rates.cut != null && rates.share != null
          ? `${formatRate(rates.cut)}% cut · ${formatRate(
              rates.share
            )}% fee share`
          : undefined,
    },
    // In full: a shortened address is easy to imitate.
    caller: {
      label: "Set reward caller",
      value: caller.ens ?? undefined,
      detail: typed ? getAddress(typed) : undefined,
    },
  };

  // Where the stake is entered, and again where it's signed.
  const belowCutoff = entry && !entry.enters && (
    <Notice>
      The active set is full, and the smallest of its {Number(poolSize)}{" "}
      orchestrators has {formatLPT(entry.threshold)}. You can set up with less,
      but you won&apos;t earn until your total passes that. LPT delegated from
      other wallets counts, so most of it can stay in a cold wallet.
    </Notice>
  );

  const blockedNotice = blocked && (
    <Notice tone="warning">
      {blocked === "round_not_started"
        ? "The new round hasn't been started on-chain yet. You can sign once it has, usually within a few minutes."
        : blocked === "round_locked"
        ? `Rates are frozen for the last part of each round. You can sign after the next one starts${nextRound}, so your stake doesn't go live on rates you didn't choose.`
        : "This wallet is in the active set, so its rates can only change once reward has been called this round. Call reward, then come back."}
    </Notice>
  );

  return (
    <>
      <DialogHeader>
        <DialogTitle>Become an orchestrator</DialogTitle>
        {at === 0 && (
          <DialogDescription>
            Orchestrators run nodes that do the network&apos;s video and AI
            work. This sets up the wallet that owns one; you also need{" "}
            <GuideLink href={ORCHESTRATOR_GUIDE}>a node to run</GuideLink>.
          </DialogDescription>
        )}
      </DialogHeader>
      <DialogBody>
        <Steps
          steps={screens.map((key) => ({ key, label: SCREEN_LABEL[key] }))}
          current={at}
          done={false}
        />
        {/* Before anything is filled in, and again where it's signed. */}
        {(at === 0 || shownScreen === "review") && (
          <>
            {queued?.setup && (
              <Notice tone="warning">
                A setup is already waiting in your Safe:{" "}
                <span className="break-words">
                  {setupTerms(queued.setup, (address) => address)}
                </span>
                . If that&apos;s right,{" "}
                <GuideLink
                  href={safeTxUrl(queued.proposal.safe, queued.proposal.id)}
                >
                  sign that one
                </GuideLink>{" "}
                instead of sending another.
              </Notice>
            )}
            {!loaded && (unread || leavingUnread) && (
              <Notice tone="warning">
                Couldn&apos;t read this wallet from the network. Trying again.
              </Notice>
            )}
          </>
        )}

        {shownScreen === "stake" && (
          <>
            {from && (
              <div className="flex flex-col gap-2">
                <div className="rounded-lg border border-hairline p-3">
                  <Identity
                    address={from}
                    href={null}
                    size={26}
                    secondary={`${formatLPT(moved)} delegated now`}
                  />
                </div>
                <Notice tone="warning">
                  All of this stake moves from {fromName} to this wallet. To
                  leave it where it is, set up a different wallet.
                </Notice>
              </div>
            )}
            <AmountField
              label={from ? "Add from wallet (optional)" : "Your own stake"}
              value={amount}
              onChange={setAmount}
              max={balance}
              maxExact={
                balanceWei != null ? formatUnits(balanceWei, 18) : undefined
              }
              maxLabel="Wallet"
              autoFocus={!from}
            />
            {onEthereum > 0 && (
              <OnEthereum
                lpt={onEthereum}
                verb="stake"
                needed={
                  (!from && balance < 0.01) || Number(amount || 0) > balance
                }
                onBridge={() => {
                  onDone();
                  bridge(signer, "toArbitrum");
                }}
              />
            )}
            {enough && belowCutoff}
          </>
        )}

        {shownScreen === "settings" && (
          <>
            <RateField
              label="Reward cut"
              autoFocus
              value={cutValue}
              onChange={setTypedCut}
              disabled={!loaded || done.has("rates")}
              split={(r) =>
                `Of LPT rewards, you keep ${formatRate(
                  r
                )}% and delegators share ${formatRate(RATE_UNIT - r)}%`
              }
            />
            <RateField
              label="Fee share"
              value={shareValue}
              onChange={setTypedShare}
              disabled={!loaded || done.has("rates")}
              split={(r) =>
                `Of ETH fees, delegators share ${formatRate(
                  r
                )}% and you keep ${formatRate(RATE_UNIT - r)}% (your fee cut)`
              }
            />
            {!current && (
              <div className="flex flex-col gap-1.5">
                <RewardCallerField
                  label="Reward caller (optional)"
                  autoFocus={false}
                  value={callerInput}
                  onChange={setCallerInput}
                  input={caller}
                  problem={callerProblem}
                  disabled={!loaded}
                />
                <p className="text-ui-caption text-muted-foreground">
                  A separate wallet that calls reward each round, so this one
                  can stay offline.{" "}
                  <GuideLink href={REWARD_CALLER_GUIDE}>
                    How to run one
                  </GuideLink>
                </p>
              </div>
            )}
          </>
        )}

        {shownScreen === "review" && (
          <>
            <ol className="divide-y divide-(--hairline) rounded-lg border border-hairline">
              {steps.map((s, i) => (
                <Transaction
                  key={s.step}
                  n={safeApp ? null : i + 1}
                  state={
                    s.done
                      ? "done"
                      : safeApp || s.step === next
                      ? "current"
                      : "waiting"
                  }
                  {...describe[s.step]}
                />
              ))}
            </ol>
            {!started && (
              <p className="text-ui-caption text-muted-foreground">
                {safeApp
                  ? "Your Safe's owners sign all of this once."
                  : steps.length > 1
                  ? `You'll sign ${steps.length} transactions, one after the other. If you stop partway, open this again to finish.`
                  : "You'll sign one transaction."}
              </p>
            )}
            {isSafe && !safeApp && (
              <Notice>
                Each one will be its own Safe transaction.{" "}
                <GuideLink href={safeAppUrl(signer)}>
                  Open the Explorer in your Safe
                </GuideLink>{" "}
                to sign them all at once.
              </Notice>
            )}
            {staking &&
              (entry ? (
                belowCutoff
              ) : (
                <Notice>
                  Couldn&apos;t check how much stake the active set takes right
                  now. You won&apos;t earn until your total passes its smallest
                  member&apos;s.
                </Notice>
              ))}
            {syncing && late && (
              <Notice tone="warning">
                {awaiting === "approve"
                  ? "The approval is confirmed, but the network doesn't show enough LPT approved yet. Still checking. If you approved a lower amount in your wallet, close this and open it again."
                  : "That's confirmed, but the network is slow to show it. Still checking, and there's nothing to sign again."}
              </Notice>
            )}
            {staking && settles === "rewards" ? (
              <Notice tone="warning">
                {missesRewardsMessage(settling, fromName)}
              </Notice>
            ) : staking && settles === "fees" ? (
              <Notice>{missesFeesMessage(settling, { you: true })}</Notice>
            ) : null}
          </>
        )}
        {(at === 0 || shownScreen === "review") && blockedNotice}
        {error && <p className="text-ui-caption text-destructive">{error}</p>}
      </DialogBody>
      <DialogFooter>
        {canGoBack && (
          <Button
            className="w-full sm:mr-auto sm:w-auto"
            onClick={() => {
              setError(null);
              setScreen(back);
            }}
          >
            Back
          </Button>
        )}
        {shownScreen !== "review" ? (
          <Button
            variant="primary"
            className="w-full sm:w-auto"
            disabled={!ready}
            onClick={() => setScreen(screens[at + 1])}
          >
            {!loaded && !unread && <Loader2 className="animate-spin" />}
            {loaded || unread ? "Continue" : "Checking…"}
          </Button>
        ) : chainId !== L2_CHAIN.id ? (
          <Button
            variant="primary"
            className="w-full sm:w-auto"
            onClick={() =>
              switchChainAsync({ chainId: L2_CHAIN.id }).catch((e) => {
                setError(txErrorMessage(e));
                trackTransactionFailed("become_orchestrator", notSwitched(e));
              })
            }
          >
            Switch to Arbitrum
          </Button>
        ) : (
          <Button
            variant="primary"
            className="w-full sm:w-auto"
            disabled={!canRun || busy}
            onClick={async () => {
              setError(null);
              setSubmitting(true);
              try {
                await run(next!);
              } catch (e) {
                setError(txErrorMessage(e));
                trackTransactionFailed(
                  safeApp ? "become_orchestrator" : STEP_ACTION[next!],
                  e
                );
              } finally {
                setSubmitting(false);
              }
            }}
          >
            {(busy || syncing) && <Loader2 className="animate-spin" />}
            {stage === "sign"
              ? "Confirm in wallet…"
              : stage === "confirm" || syncing
              ? "Confirming…"
              : cta}
          </Button>
        )}
      </DialogFooter>
      {pendingHash && (
        <div className="-mt-2 px-5 pb-4 text-right">
          <a
            href={txUrl(pendingHash)}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-ui-caption text-muted-foreground hover:text-foreground"
          >
            Pending transaction <ExternalLink className="size-3" />
          </a>
        </div>
      )}
    </>
  );
}
