"use client";

import { useConnectModal } from "@rainbow-me/rainbowkit";
import { useQueryClient } from "@tanstack/react-query";
import {
  ArrowDown,
  Check,
  ExternalLink,
  Info,
  Loader2,
  Wallet,
} from "lucide-react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";
import {
  encodeFunctionData,
  formatUnits,
  getAddress,
  type Hex,
  maxUint256,
  zeroAddress,
} from "viem";
import {
  useAccount,
  useConfig,
  useDisconnect,
  useReadContract,
  useReadContracts,
  useSendCalls,
  useSimulateContract,
  useSwitchChain,
  useWaitForTransactionReceipt,
  useWriteContract,
} from "wagmi";
import { getBlockNumber, readContract } from "wagmi/actions";

import { useBridge } from "@/components/bridge/context";
import { Identity, useIdentity } from "@/components/identity";
import { ClaimTrust } from "@/components/migration/claim-trust";
import { roundState, useNow } from "@/components/shell/round-clock";
import {
  OrchestratorPicker,
  recommendedOrchestrator,
} from "@/components/staking/orchestrator-picker";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/misc";
import { SafeProposed } from "@/components/wallet/safe-proposed";
import { bondingManager } from "@/lib/abis/BondingManager";
import { l2Migrator } from "@/lib/abis/L2Migrator";
import { livepeerToken } from "@/lib/abis/LivepeerToken";
import { roundsManager } from "@/lib/abis/RoundsManager";
import {
  DELEGATION_EVENTS,
  REDELEGATION_EVENTS,
  trackEvent,
  trackSafeProposal,
  trackStakingDialogOpened,
  trackTransaction,
  trackTransactionFailed,
  type TransactionEvents,
  type TxAction,
  UNBONDING_EVENTS,
} from "@/lib/analytics";
import { useL1Lpt } from "@/lib/bridge/withdrawals";
import { cn } from "@/lib/cn";
import { L2_CHAIN, L2_MIGRATOR, PROTOCOL_CONTRACTS, txUrl } from "@/lib/config";
import {
  formatDuration,
  formatETH,
  formatLPT,
  formatRelativeTime,
  formatToken,
  formatUSD,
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
  useOrchestrators,
  useOrchestratorUpdates,
  usePrices,
  useProtocol,
  useThirdPartyBonders,
} from "@/lib/hooks/queries";
import { useIsSafe } from "@/lib/hooks/safe";
import { useAddresses, usePortfolioAccounts } from "@/lib/hooks/watchlist";
import { useMigrationClaim } from "@/lib/migration/claim";
import { getCompromisedOrchestrator } from "@/lib/orchestrators/compromised";
import {
  formatRate,
  parseRate,
  RATE_UNIT,
  ratesBlocker,
} from "@/lib/orchestrators/manage";
import {
  imitatedWallet,
  imitationMessage,
  isUnauthorizedBonder,
  unauthorizedBonderMessage,
} from "@/lib/staking/authorization";
import {
  claimHeld,
  claimHeldMessage,
  isClaimHeldError,
  missesFeesMessage,
  missesRewardsMessage,
  receiverMissesFeesMessage,
  settlesEarly,
  type Settling,
} from "@/lib/staking/claim-hold";
import { useProtocolContract } from "@/lib/staking/contracts";
import {
  findCutSpike,
  RECENT_DAYS,
  SPIKE_POINTS,
  WINDOW_DAYS,
} from "@/lib/staking/cut-spike";
import {
  bondHints,
  EMPTY_HINT,
  simulateHint,
  transferHints,
} from "@/lib/staking/hints";
import {
  noteAuthorizationChange,
  type ThirdPartyBonder,
  withAuthorization,
} from "@/lib/subgraph/authorizations";
import type { Orchestrator } from "@/lib/subgraph/network";
import { refreshWhenIndexed } from "@/lib/subgraph/sync";
import {
  APPROVAL_REMOVED,
  NOT_ENOUGH_LPT,
  notSwitched,
  REVERTED,
  TxBlocked,
  txErrorMessage,
} from "@/lib/tx";

import { BecomeOrchestrator } from "./become-orchestrator";
import { RateField, RewardCallerField } from "./manage-fields";
import { type Recipient, RecipientPicker, RecipientRow } from "./recipient";

/* ── Action model ────────────────────────────────────────────────────────── */

/*
 * Wording, used everywhere in the UI:
 * - Delegators "delegate" their stake. Actions are Delegate, Delegate more,
 *   Switch orchestrator, Undelegate, Redelegate (put undelegating LPT back)
 *   and Withdraw. Orchestrators "stake" (self-stake).
 * - "Stake" is the noun for the amount: your stake, total stake.
 * - Contract terms (bond, unbond, rebond, transcoder) stay out of the UI.
 */

export type StakingAction = (
  | {
      kind: "delegate";
      to: string;
      /** Pre-fill the wallet's whole balance, exactly, as Max does. */
      wholeWallet?: boolean;
    }
  | { kind: "undelegate"; delegate: string; staked: number }
  | { kind: "withdrawStake"; lockId: number; amount: number }
  | { kind: "rebond"; lockId: number; amount: number; delegate: string }
  | { kind: "withdrawFees"; amount: number }
  /** Move delegated stake to another portfolio wallet, without unbonding. */
  | {
      kind: "transfer";
      delegate: string;
      staked: number;
      /** Pick up a transfer already filled in: the receiver and amount. */
      to?: Recipient;
      amount?: string;
    }
  /**
   * Let another wallet add stake to this one (or stop it), which a transfer
   * into this wallet needs first. Signed by the receiving wallet, so
   * `account` is the receiver and `bonder` the wallet that sends the stake.
   */
  | {
      kind: "authorizeBonder";
      bonder: string;
      /** The ENS name it was resolved from, re-checked before signing. */
      ens?: string;
      authorized: boolean;
      /** The transfer this is for, offered again once it's done. */
      then?: StakingAction;
    }
  /** Claim stake and fees held since the move to Arbitrum (LIP-73). */
  | { kind: "claimMigrated" }
  /** Choose the wallet that calls reward for this orchestrator (LIP-118). */
  | { kind: "setRewardCaller"; remove?: boolean }
  /** Change this orchestrator's reward cut and fee share. */
  | { kind: "setRates" }
  /** Stake to yourself, set your rates and choose a reward caller. */
  | { kind: "becomeOrchestrator" }
) & {
  /**
   * The account this action is for. When it isn't the account active in
   * the wallet, the dialog asks you to switch before anything can be signed.
   * Omitted means "whichever account is active".
   */
  account?: string;
};

/** How to run the service that calls reward from a separate wallet. */
export const REWARD_CALLER_GUIDE =
  "https://github.com/livepeer/node/blob/main/docs/reward-caller.md";

const StakingContext = createContext<{
  open: (a: StakingAction) => void;
  /** A dialog is open, or waiting on a wallet to connect to resume one. */
  busy: boolean;
}>({
  open: () => {},
  busy: false,
});

export const useStaking = () => useContext(StakingContext);

/** How long a step waits for a wallet once the connect screen is closed. */
const RESUME_GRACE_MS = 60_000;

export function StakingProvider({ children }: { children: React.ReactNode }) {
  const [action, setAction] = useState<StakingAction | null>(null);
  const [open, setOpen] = useState(false);
  const { address, isConnected } = useAccount();
  const { openConnectModal, connectModalOpen } = useConnectModal();
  const { disconnectAsync } = useDisconnect();

  // Connecting the address an action is for: close, disconnect whatever is
  // connected, show the connect screen, and pick the action back up once a
  // wallet connects. The same for every wallet, so there's one way to do it.
  const [resume, setResume] = useState<StakingAction | null>(null);
  const shownConnect = useRef(false);
  // The account connected when this started, and whether it has gone since:
  // either a different account or a new connection picks the action back up,
  // however it came about (the connect screen, or the wallet itself).
  const leaving = useRef<string | null>(null);
  const left = useRef(false);
  const connect = useCallback(async () => {
    if (!action) return;
    shownConnect.current = false;
    leaving.current = address?.toLowerCase() ?? null;
    left.current = !isConnected;
    setResume(action);
    setOpen(false);
    if (!isConnected) return;
    try {
      await disconnectAsync();
    } catch {
      // Still connected, so the connect screen can't be shown: put the
      // dialog back as it was, instead of leaving the step waiting to
      // reopen on some later account switch.
      setResume(null);
      setOpen(true);
      toast.error(
        "Couldn't disconnect the current wallet. Switch accounts in your wallet instead."
      );
    }
  }, [action, address, isConnected, disconnectAsync]);
  useEffect(() => {
    if (!resume) return;
    if (!isConnected) {
      left.current = true;
      if (!shownConnect.current && openConnectModal) {
        shownConnect.current = true;
        openConnectModal();
      }
    } else if (left.current || address?.toLowerCase() !== leaving.current) {
      setAction(resume);
      setOpen(true);
      setResume(null);
    }
  }, [resume, isConnected, address, openConnectModal]);
  // Closed the connect screen without connecting: don't reopen much later.
  // Not at once, though. The screen also closes on its own around a
  // disconnect, and the account can be chosen in the wallet instead.
  useEffect(() => {
    if (!resume || isConnected || connectModalOpen) return;
    const t = setTimeout(() => setResume(null), RESUME_GRACE_MS);
    return () => clearTimeout(t);
  }, [resume, isConnected, connectModalOpen]);

  // The dialog opens either way; with nothing connected, its first step is
  // connecting.
  const start = useCallback((a: StakingAction) => {
    setAction(a);
    setOpen(true);
    trackStakingDialogOpened(TX_ACTION[a.kind]);
  }, []);

  return (
    <StakingContext.Provider
      value={{ open: start, busy: open || Boolean(resume) }}
    >
      {children}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          {action && (
            <AccountGate
              action={action}
              onDone={() => setOpen(false)}
              onConnect={connect}
            />
          )}
        </DialogContent>
      </Dialog>
    </StakingContext.Provider>
  );
}

/* ── Transaction plumbing ────────────────────────────────────────────────── */

type Step = { key: string; label: string };

export function useTx(
  onConfirmed: () => void,
  signer: string | undefined,
  isSafe: boolean | undefined,
  /** What it sends, as counted (lib/analytics.ts). */
  action: TxAction
) {
  const { address, connector } = useAccount();
  const config = useConfig();
  const { writeContractAsync, isPending: writing, reset } = useWriteContract();
  const { sendCallsAsync, isPending: batching } = useSendCalls();
  const signing = writing || batching;
  const [hash, setHash] = useState<`0x${string}` | undefined>();
  // A Safe hands back a proposal's hash: there's no receipt to wait for.
  const [proposed, setProposed] = useState(false);
  const receipt = useWaitForTransactionReceipt({
    hash: isSafe ? undefined : hash,
    chainId: L2_CHAIN.id,
  });

  // Mined isn't enough: a reverted transaction has a receipt but changed
  // nothing.
  const confirmed = receipt.isSuccess && receipt.data?.status === "success";
  const reverted = receipt.isSuccess && receipt.data?.status === "reverted";

  useEffect(() => {
    if (confirmed) onConfirmed();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [confirmed]);

  // Never sign from an account other than the one this action is for.
  const checkSigner = () => {
    if (!signer || address?.toLowerCase() !== signer.toLowerCase()) {
      throw new TxBlocked(
        "Switch to the right account in your wallet first",
        "wrong_account"
      );
    }
  };

  return {
    /**
     * Several calls as one Safe proposal (EIP-5792), so the owners sign
     * once. Only offered inside Safe{Wallet}, whose provider supports it.
     */
    sendBatch: async (calls: { to: `0x${string}`; data: Hex }[]) => {
      checkSigner();
      const { id } = await sendCallsAsync({
        account: getAddress(signer!),
        chainId: L2_CHAIN.id,
        calls,
      });
      setHash(id as `0x${string}`);
      setProposed(true);
      trackSafeProposal(action);
      return id;
    },
    /**
     * `funnel` is the delegation funnel's events this also counts as. A
     * Safe proposal has no on-chain hash, so it never counts there.
     */
    send: async (
      args: Parameters<typeof writeContractAsync>[0],
      funnel?: TransactionEvents
    ) => {
      reset();
      checkSigner();
      const h = await writeContractAsync({
        ...args,
        account: signer as `0x${string}`,
        chainId: L2_CHAIN.id,
      });
      setHash(h);
      if (isSafe) {
        setProposed(true);
        trackSafeProposal(action);
      } else {
        trackTransaction(config, {
          action,
          hash: h,
          chainId: L2_CHAIN.id,
          connector: connector?.type,
          funnel,
        });
      }
      return h;
    },
    clear: () => {
      setHash(undefined);
      setProposed(false);
    },
    hash,
    proposed,
    busy: signing || (!isSafe && Boolean(hash) && receipt.isLoading),
    stage: signing
      ? "sign"
      : !isSafe && hash && receipt.isLoading
      ? "confirm"
      : null,
    confirmed,
    reverted,
    block: receipt.data?.blockNumber,
  };
}

/* ── UI pieces ───────────────────────────────────────────────────────────── */

/** Whether a typed amount is more than an exact one, compared in wei. */
function exceeds(value: string, exact: string) {
  try {
    return toWei(value || "0") > toWei(exact);
  } catch {
    return false;
  }
}

export function AmountField({
  value,
  onChange,
  max,
  maxLabel,
  unit = "LPT",
  autoFocus = true,
  label = "Amount",
  maxExact,
  disabled = false,
}: {
  value: string;
  onChange: (v: string) => void;
  /** Fixed, for while a transaction for this amount is in flight. */
  disabled?: boolean;
  max?: number;
  maxLabel: string;
  unit?: string;
  autoFocus?: boolean;
  /** What the amount is, when "Amount" alone would be ambiguous. */
  label?: string;
  /**
   * The exact maximum, from the wei on-chain, for Max to fill in. Without
   * it Max rounds down, which turns a leftover into 0 and leaves a sliver
   * behind on a full undelegate.
   */
  maxExact?: string;
}) {
  // Against the exact maximum when there is one, so Max itself never reads
  // as too much; decimals can round either way at the last digit.
  const invalid =
    max != null &&
    (maxExact != null ? exceeds(value, maxExact) : Number(value) > max);
  return (
    <div
      className={cn(
        "rounded-lg border bg-background/40 px-4 pt-3 pb-3 transition-colors focus-within:border-ring light:bg-muted",
        invalid ? "border-destructive/60" : "border-hairline"
      )}
    >
      <div className="flex items-center justify-between text-ui-caption text-muted-foreground">
        <span>{label}</span>
        {max != null && (
          <button
            type="button"
            disabled={disabled}
            onClick={() =>
              onChange(maxExact ?? String(Math.floor(max * 1e6) / 1e6))
            }
            className="cursor-pointer rounded-sm px-1 hover:text-foreground disabled:cursor-default disabled:hover:text-muted-foreground"
          >
            {maxLabel}:{" "}
            <span className="tabular-nums">
              {formatToken(max, { floor: true })}
            </span>{" "}
            <span className="font-medium text-foreground">Max</span>
          </button>
        )}
      </div>
      <div className="mt-1 flex items-baseline gap-2">
        <input
          autoFocus={autoFocus}
          disabled={disabled}
          inputMode="decimal"
          placeholder="0"
          value={value}
          aria-label={`${label} in ${unit}`}
          aria-invalid={invalid}
          onChange={(e) => {
            const v = e.target.value.replace(/,/g, ".");
            if (/^\d*\.?\d{0,18}$/.test(v)) onChange(v);
          }}
          className="min-w-0 flex-1 bg-transparent font-mono text-[28px] leading-10 tracking-tight outline-none placeholder:text-subtle-foreground"
        />
        <span className="text-ui-body text-muted-foreground">{unit}</span>
      </div>
      {invalid && (
        <p className="mt-1 text-ui-caption text-destructive">
          More than available
        </p>
      )}
    </div>
  );
}

export function Row({
  label,
  children,
}: {
  label: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-4 text-ui-body">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-right text-ui-body tabular-nums">{children}</span>
    </div>
  );
}

export function Steps({
  steps,
  current,
  done,
}: {
  steps: Step[];
  current: number;
  done: boolean;
}) {
  if (steps.length < 2) return null;
  return (
    <ol className="flex items-center gap-2 text-ui-caption">
      {steps.map((s, i) => {
        const complete = done || i < current;
        const active = !done && i === current;
        return (
          <li key={s.key} className="flex items-center gap-2">
            {i > 0 && <span className="h-px w-5 bg-border" />}
            <span
              className={cn(
                "flex size-5 items-center justify-center rounded-full border text-[10px]",
                complete &&
                  "border-transparent bg-green-subtle text-green-bright",
                active && "border-foreground text-foreground",
                !complete && !active && "border-border text-subtle-foreground"
              )}
            >
              {complete ? <Check className="size-3" /> : i + 1}
            </span>
            <span
              className={
                active || complete ? "text-foreground" : "text-muted-foreground"
              }
            >
              {s.label}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

export function Notice({
  children,
  tone = "neutral",
}: {
  children: React.ReactNode;
  tone?: "neutral" | "warning" | "danger";
}) {
  return (
    <div
      className={cn(
        "flex gap-2.5 rounded-md px-3 py-2.5 text-ui-caption",
        tone === "danger"
          ? "bg-destructive/15 text-destructive"
          : tone === "warning"
          ? "bg-warm-subtle text-warm"
          : "bg-hover text-muted-foreground"
      )}
    >
      <Info className="mt-0.5 size-3.5 shrink-0" />
      <div>{children}</div>
    </div>
  );
}

/**
 * LPT the wallet holds on Ethereum, which has to be bridged to Arbitrum
 * before it can be delegated. When it's the LPT the form needs, the notice
 * says that's why; otherwise it's offered as extra.
 */
export function OnEthereum({
  lpt,
  needed,
  verb = "delegate",
  onBridge,
}: {
  lpt: number;
  needed: boolean;
  /** What the LPT is for: orchestrators stake it. */
  verb?: "delegate" | "stake";
  onBridge: () => void;
}) {
  const bridgeButton = (
    <button
      type="button"
      onClick={onBridge}
      className="cursor-pointer font-medium text-foreground underline-offset-2 hover:underline"
    >
      Bridge it
    </button>
  );
  return (
    <Notice>
      <span className="text-foreground tabular-nums">{formatLPT(lpt)}</span>{" "}
      {needed
        ? `in this wallet is on Ethereum. Bridge it to Arbitrum to ${verb} it`
        : `more in this wallet is on Ethereum. Bridge it to Arbitrum to ${verb} it too`}{" "}
      (about 15 minutes). {bridgeButton}
    </Notice>
  );
}

/** Why the protocol would refuse a transfer, in plain words, if it's a known reason. */
function transferBlocked(e: unknown, toName: string) {
  // The revert reason is on a later line of viem's message.
  const msg = e instanceof Error ? e.message : String(e);
  if (/ILLEGAL_CLAIM_EARNINGS/.test(msg)) {
    return `${toName}'s orchestrator hasn't called reward yet this round. The protocol holds transfers into ${toName} until it does, so it doesn't miss this round's rewards. Try again later this round.`;
  }
  if (/caller must be bonded/.test(msg)) {
    return "This stake is still pending: it becomes active when the next round starts, and can be transferred then.";
  }
  if (/INVALID_DELEGATOR/.test(msg)) {
    return `${toName} is this stake's orchestrator, and an orchestrator can't be given stake delegated to itself this way.`;
  }
  return txErrorMessage(e);
}

/**
 * Stake delegated for the first time (or moved to a new orchestrator) is
 * pending until the next round; the protocol won't undelegate or transfer
 * it before then.
 */
function PendingNotice({
  nextRoundIn,
  verb,
}: {
  nextRoundIn: number | null;
  verb: string;
}) {
  return (
    <Notice tone="warning">
      This stake was delegated this round, so it&apos;s pending until the next
      round starts
      {nextRoundIn != null && nextRoundIn > 60
        ? `, in about ${formatDuration(nextRoundIn)}`
        : ""}
      . You can {verb} then.
    </Notice>
  );
}

function OrchestratorName({ address }: { address: string }) {
  const { name } = useIdentity(address);
  return (
    <span className="text-foreground">{name ?? shortAddress(address)}</span>
  );
}

/* ── Account gate ────────────────────────────────────────────────────────── */

/** The actions that settle this round's earnings, as their note names them. */
const SETTLING: Partial<Record<StakingAction["kind"], Settling>> = {
  delegate: { doing: "Delegating", verb: "delegate" },
  undelegate: { doing: "Undelegating", verb: "undelegate" },
  rebond: { doing: "Redelegating", verb: "redelegate" },
  withdrawFees: { doing: "Withdrawing", verb: "withdraw" },
  transfer: { doing: "Transferring", verb: "transfer" },
};

const VERB: Record<StakingAction["kind"], string> = {
  delegate: "delegate",
  undelegate: "undelegate",
  withdrawStake: "withdraw",
  rebond: "redelegate",
  withdrawFees: "withdraw its fees",
  transfer: "transfer its stake",
  authorizeBonder: "authorize the transfer",
  claimMigrated: "claim its stake",
  setRewardCaller: "change its reward caller",
  setRates: "change its reward cut and fee share",
  becomeOrchestrator: "set it up as an orchestrator",
};

/**
 * Each dialog's transaction, as counted (lib/analytics.ts). A delegation is
 * told apart from adding to one or switching once the current one is read.
 */
const TX_ACTION: Record<StakingAction["kind"], TxAction> = {
  delegate: "delegate",
  undelegate: "undelegate",
  withdrawStake: "withdraw_stake",
  rebond: "redelegate",
  withdrawFees: "withdraw_fees",
  transfer: "transfer",
  authorizeBonder: "authorize",
  claimMigrated: "claim_migrated",
  setRewardCaller: "set_reward_caller",
  setRates: "set_rates",
  becomeOrchestrator: "become_orchestrator",
};

/**
 * Only the connected account can sign. When an action is for another
 * address in the portfolio, or nothing is connected, the first step is
 * connecting it: the wallet's own connect screen, where you choose the
 * account. Switching accounts in the wallet works too; either way the
 * dialog carries on by itself once the right account is connected.
 */
function AccountGate({
  action,
  onDone,
  onConnect,
}: {
  action: StakingAction;
  onDone: () => void;
  onConnect: () => void;
}) {
  const { address } = useAccount();
  const active = address?.toLowerCase();
  const target = action.account?.toLowerCase() ?? active;
  const { list } = useAddresses();
  const label = list.find((w) => w.address === target)?.label;

  if (target && active && target === active) {
    // Keyed so a later account switch restarts the flow with fresh reads.
    if (action.kind === "becomeOrchestrator") {
      return (
        <BecomeOrchestrator key={active} signer={active} onDone={onDone} />
      );
    }
    return (
      <StakingFlow
        key={`${active}:${action.kind}:${
          action.kind === "authorizeBonder" ? action.bonder : ""
        }`}
        action={action}
        onDone={onDone}
        signer={active}
      />
    );
  }

  const verb =
    action.kind === "authorizeBonder" && !action.authorized
      ? "remove the authorization"
      : VERB[action.kind];
  const name = label ?? (target ? shortAddress(target) : null);

  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {name ? `Connect ${name}` : "Connect a wallet"}
        </DialogTitle>
        <DialogDescription>
          {name
            ? `${name} has to sign this, so connect it to ${verb}.`
            : `Connect a wallet to ${verb}.`}
          {active &&
            name &&
            " If it's in the wallet you're using, switching accounts there works too."}
        </DialogDescription>
      </DialogHeader>
      <DialogBody>
        {target && (
          <div className="rounded-lg border border-hairline p-3">
            <Identity
              address={target}
              href={null}
              size={26}
              label={label}
              secondary="Not connected"
            />
          </div>
        )}
        {active && (
          <p className="text-ui-caption text-muted-foreground">
            Connected now:{" "}
            <span className="font-mono">{shortAddress(active)}</span>
          </p>
        )}
      </DialogBody>
      <DialogFooter>
        <Button variant="primary" onClick={onConnect}>
          <Wallet /> {active ? "Connect it" : "Connect wallet"}
        </Button>
      </DialogFooter>
    </>
  );
}

/* ── The flow ────────────────────────────────────────────────────────────── */

function StakingFlow({
  action,
  onDone,
  signer,
}: {
  action: StakingAction;
  onDone: () => void;
  signer: string;
}) {
  const { address, chainId, connector } = useAccount();
  const { open } = useStaking();
  const { switchChainAsync } = useSwitchChain();
  const config = useConfig();
  const queryClient = useQueryClient();
  const bm = useProtocolContract("BondingManager");
  const token = useProtocolContract("LivepeerToken");
  const { data: protocol } = useProtocol();
  const { data: orchestrators } = useOrchestrators();
  const { data: claim } = useMigrationClaim(
    action.kind === "claimMigrated" ? signer : null
  );
  // For a claim whose orchestrator never migrated: where the stake goes,
  // chosen in the dialog (preselected: the best reliable orchestrator).
  const [claimTo, setClaimTo] = useState<string>();
  const { data: prices } = usePrices();
  const [amount, setAmount] = useState(
    action.kind === "transfer" ? action.amount ?? "" : ""
  );
  const [error, setError] = useState<string | null>(null);
  // From the press of the button until it's sent or fails, which includes
  // the checks before the wallet is asked: what's shown is what's signed,
  // and a second press can't send it twice.
  const [submitting, setSubmitting] = useState(false);

  const account = address?.toLowerCase();
  const activeSet = useMemo(
    () => (orchestrators ?? []).map((o) => ({ id: o.id, stake: o.totalStake })),
    [orchestrators]
  );

  const { data: balanceWei, refetch: refetchBalance } = useReadContract({
    address: token,
    abi: livepeerToken,
    functionName: "balanceOf",
    args: [address!],
    chainId: L2_CHAIN.id,
    query: { ...LIVE_READ, enabled: Boolean(token && address) },
  });
  const { data: allowanceWei, refetch: refetchAllowance } = useReadContract({
    address: token,
    abi: livepeerToken,
    functionName: "allowance",
    args: [address!, bm!],
    chainId: L2_CHAIN.id,
    query: { ...LIVE_READ, enabled: Boolean(token && address && bm) },
  });
  const { data: delegatorInfo, isLoading: delegatorLoading } = useReadContract({
    address: bm,
    abi: bondingManager,
    functionName: "getDelegator",
    args: [address!],
    chainId: L2_CHAIN.id,
    query: { ...LIVE_READ, enabled: Boolean(bm && address) },
  });
  const { data: pendingStakeWei } = useReadContract({
    address: bm,
    abi: bondingManager,
    functionName: "pendingStake",
    args: [address!, BigInt(protocol?.currentRound ?? 0)],
    chainId: L2_CHAIN.id,
    query: { ...LIVE_READ, enabled: Boolean(bm && address && protocol) },
  });

  // Read from the chain, not the subgraph: right after a switch the new
  // start round isn't indexed yet, and the protocol refuses to undelegate
  // until it begins (status 0 is Pending).
  const { data: delegatorStatus, refetch: refetchStatus } = useReadContract({
    address: bm,
    abi: bondingManager,
    functionName: "delegatorStatus",
    args: [address!],
    chainId: L2_CHAIN.id,
    query: {
      ...LIVE_READ,
      enabled: Boolean(
        bm &&
          address &&
          (action.kind === "undelegate" || action.kind === "transfer")
      ),
    },
  });
  const pendingDelegator = delegatorStatus === 0;
  const nowMs = useNow(60_000);
  const nextRoundIn = protocol ? roundState(protocol, nowMs).remaining : null;

  const currentDelegate = (
    delegatorInfo as readonly unknown[] | undefined
  )?.[2] as string | undefined;

  // Claiming into this wallet: whether the protocol would hold it, which
  // depends on the wallet's own orchestrator, not the one the stake comes
  // from.
  const claiming = action.kind === "claimMigrated";
  // The actions that settle this wallet's earnings for the round, which is
  // read off its own orchestrator too.
  const settling = SETTLING[action.kind] != null;
  const ownDelegate =
    currentDelegate && !/^0x0+$/.test(currentDelegate)
      ? (currentDelegate.toLowerCase() as `0x${string}`)
      : undefined;
  const {
    data: ownOrchestrator,
    isError: ownOrchestratorUnread,
    isLoading: ownOrchestratorLoading,
  } = useReadContracts({
    allowFailure: false,
    contracts: [
      {
        address: bm,
        abi: bondingManager,
        functionName: "isActiveTranscoder",
        args: [ownDelegate!],
        chainId: L2_CHAIN.id,
      },
      {
        address: bm,
        abi: bondingManager,
        functionName: "getTranscoder",
        args: [ownDelegate!],
        chainId: L2_CHAIN.id,
      },
    ],
    query: {
      ...LIVE_READ,
      enabled: Boolean((claiming || settling) && bm && ownDelegate),
    },
  });
  const { name: ownDelegateEns } = useIdentity(
    claiming || settling ? ownDelegate : null
  );
  const ownDelegateName =
    ownDelegateEns ?? (ownDelegate ? shortAddress(ownDelegate) : "");
  // The round from the chain, like the rest: the subgraph's can be the last
  // one for a minute after it turns, which would read as settled already.
  // At its pinned address: only read, so it needn't wait on the registry,
  // and it can't be skipped while that's being looked up.
  const {
    data: chainRound,
    isError: roundUnread,
    isLoading: roundLoading,
  } = useReadContract({
    address: PROTOCOL_CONTRACTS.RoundsManager,
    abi: roundsManager,
    functionName: "currentRound",
    chainId: L2_CHAIN.id,
    query: {
      ...LIVE_READ,
      enabled: claiming || settling || action.kind === "setRates",
    },
  });
  const currentRound =
    chainRound != null
      ? Number(chainRound)
      : roundUnread
      ? protocol?.currentRound
      : undefined;
  const ownRound =
    delegatorInfo != null && currentRound != null
      ? {
          bonded: (delegatorInfo as readonly unknown[])[0] as bigint,
          lastClaimRound: Number((delegatorInfo as readonly unknown[])[5]),
          currentRound,
        }
      : null;
  const ownReward = ownOrchestrator && {
    orchestratorActive: ownOrchestrator[0],
    lastRewardRound: Number(ownOrchestrator[1][0]),
  };
  const claimIsHeld =
    claiming &&
    ownRound != null &&
    ownReward != null &&
    claimHeld({ ...ownRound, ...ownReward });
  // Nothing until the reward call is read, so the note never changes under
  // you; if it can't be, what's true either way.
  const settles =
    !settling || ownRound == null
      ? null
      : ownReward != null
      ? settlesEarly({ ...ownRound, ...ownReward })
      : ownOrchestratorUnread
      ? settlesEarly({
          ...ownRound,
          orchestratorActive: false,
          lastRewardRound: 0,
        })
      : null;

  // Not signed for until what it gives up has been read (or can't be).
  const settlesUnknown =
    settling && (delegatorLoading || ownOrchestratorLoading || roundLoading);

  // Delegating: the orchestrator's recent cut changes, for a sharp rise.
  // A window's span further back, for the cut in force when it opened.
  const [cutSince] = useState(
    () => Math.floor(Date.now() / 1000) - (RECENT_DAYS + WINDOW_DAYS) * 86_400
  );
  const { data: cutChanges } = useOrchestratorUpdates(
    action.kind === "delegate" ? [action.to] : [],
    cutSince
  );
  const cutSpike = useMemo(
    () =>
      findCutSpike(
        (cutChanges ?? [])
          .filter((e) => e.rewardCut != null)
          .map((e) => ({ timestamp: e.timestamp, rewardCut: e.rewardCut! }))
      ),
    [cutChanges]
  );

  // Moving stake: the other portfolio wallets it can go to, and where the
  // chosen one's stake is now, which decides where the moved stake lands.
  const { accounts: portfolio } = usePortfolioAccounts();
  const receivers = portfolio.filter((a) => a.address !== signer);
  const transferring = action.kind === "transfer";
  // Where the stake goes: a portfolio wallet or an address typed in. Either
  // has to be chosen and vouched for: watching an address doesn't mean you
  // control it, so a saved wallet is never picked for you.
  const [picked, setPicked] = useState<Recipient | null>(
    action.kind === "transfer" ? action.to ?? null : null
  );
  const [vouched, setVouched] = useState(false);
  const receiver = picked?.address ?? null;
  const { name: receiverName } = useIdentity(receiver);
  // Where each portfolio wallet's stake is now, for the list.
  const { data: receiverReads } = useReadContracts({
    contracts: receivers.flatMap((r) => [
      {
        address: bm,
        abi: bondingManager,
        functionName: "getDelegator",
        args: [r.address as `0x${string}`],
        chainId: L2_CHAIN.id,
      },
      {
        address: bm,
        abi: bondingManager,
        functionName: "pendingStake",
        args: [r.address as `0x${string}`, BigInt(protocol?.currentRound ?? 0)],
        chainId: L2_CHAIN.id,
      },
    ]),
    query: { ...LIVE_READ, enabled: Boolean(transferring && bm && protocol) },
  });
  const receiverPositions = receivers.map((r, i) => {
    const info = receiverReads?.[i * 2]?.result as
      | readonly unknown[]
      | undefined;
    const stake = receiverReads?.[i * 2 + 1]?.result as bigint | undefined;
    const delegate = (info?.[2] as string | undefined)?.toLowerCase();
    return {
      ...r,
      loaded: info != null && stake != null,
      stake: stake != null ? fromWei(stake) : 0,
      delegate: delegate && !/^0x0+$/.test(delegate) ? delegate : null,
    };
  });
  const { data: receiverInfo, isLoading: receiverLoading } = useReadContract({
    address: bm,
    abi: bondingManager,
    functionName: "getDelegator",
    args: [receiver as `0x${string}`],
    chainId: L2_CHAIN.id,
    query: { ...LIVE_READ, enabled: Boolean(transferring && bm && receiver) },
  });
  // Authorizing: what the chain says now, so one already in place (set
  // somewhere else, or a moment ago) isn't asked for again.
  const authorizing = action.kind === "authorizeBonder";
  const { data: bonderAuthorized, refetch: refetchAuthorized } =
    useReadContract({
      address: bm,
      abi: bondingManager,
      functionName: "isThirdPartyBonderAuthorized",
      args: [
        signer as `0x${string}`,
        (authorizing ? action.bonder : zeroAddress) as `0x${string}`,
      ],
      chainId: L2_CHAIN.id,
      query: { ...LIVE_READ, enabled: Boolean(authorizing && bm) },
    });
  const { name: bonderEns } = useIdentity(authorizing ? action.bonder : null);
  // On-chain, so an orchestrator that's inactive now counts too.
  const {
    data: bonderOrchestrator,
    isLoading: bonderOrchestratorLoading,
    isError: bonderUnchecked,
    refetch: checkBonderAgain,
  } = useReadContract({
    address: bm,
    abi: bondingManager,
    functionName: "isRegisteredTranscoder",
    args: [(authorizing ? action.bonder : zeroAddress) as `0x${string}`],
    chainId: L2_CHAIN.id,
    query: { enabled: Boolean(authorizing && action.authorized && bm) },
  });
  // Already authorized wallets: in this wallet's history, so the likeliest
  // to be imitated, along with the portfolio's own.
  const {
    data: authorizedNow,
    isLoading: authorizedNowLoading,
    refetch: loadAuthorizedAgain,
  } = useThirdPartyBonders(
    authorizing && action.authorized ? signer : undefined
  );
  // An orchestrator's settings, read from the chain: what's set now, and
  // whether the protocol takes new rates at this point in the round.
  const settingCaller = action.kind === "setRewardCaller";
  const settingRates = action.kind === "setRates";
  const [callerInput, setCallerInput] = useState("");
  const newCaller = useAddressInput(callerInput);
  const {
    data: rewardCaller,
    isError: rewardCallerUnread,
    refetch: refetchRewardCaller,
  } = useReadContract({
    address: bm,
    abi: bondingManager,
    functionName: "transcoderToRewardCaller",
    args: [signer as `0x${string}`],
    chainId: L2_CHAIN.id,
    query: { ...LIVE_READ, enabled: Boolean(settingCaller && bm) },
  });
  const { data: ratesReads, isError: ratesUnread } = useReadContracts({
    allowFailure: false,
    contracts: [
      {
        address: bm,
        abi: bondingManager,
        functionName: "getTranscoder",
        args: [signer as `0x${string}`],
        chainId: L2_CHAIN.id,
      },
      {
        address: bm,
        abi: bondingManager,
        functionName: "isActiveTranscoder",
        args: [signer as `0x${string}`],
        chainId: L2_CHAIN.id,
      },
      {
        address: bm,
        abi: bondingManager,
        functionName: "isRegisteredTranscoder",
        args: [signer as `0x${string}`],
        chainId: L2_CHAIN.id,
      },
      {
        address: PROTOCOL_CONTRACTS.RoundsManager,
        abi: roundsManager,
        functionName: "currentRoundInitialized",
        chainId: L2_CHAIN.id,
      },
      {
        address: PROTOCOL_CONTRACTS.RoundsManager,
        abi: roundsManager,
        functionName: "currentRoundLocked",
        chainId: L2_CHAIN.id,
      },
    ],
    query: { ...LIVE_READ, enabled: Boolean(settingRates && bm) },
  });
  // Null until edited, so the fields show what's set now once it's read.
  const [typedCut, setTypedCut] = useState<string | null>(null);
  const [typedShare, setTypedShare] = useState<string | null>(null);

  // LPT this wallet holds on Ethereum can't be delegated until it's bridged,
  // so the delegate form points to the bridge when there's some.
  const { bridge } = useBridge();
  const l1Wallets = useMemo(
    () => (action.kind === "delegate" ? [signer] : []),
    [action.kind, signer]
  );
  const onEthereum = useL1Lpt(l1Wallets).get(signer) ?? 0;
  const bridgeIt = () => {
    onDone();
    bridge(signer, "toArbitrum");
  };

  const bonded =
    pendingStakeWei != null ? fromWei(pendingStakeWei as bigint) : 0;
  const balance = balanceWei != null ? fromWei(balanceWei as bigint) : 0;
  // Exact amounts for Max, so it fills what's really there.
  const balanceExact =
    balanceWei != null ? formatUnits(balanceWei as bigint, 18) : undefined;
  // Opened to delegate the whole wallet: its exact balance once read, as
  // Max fills it, so nothing is left behind. Once only, so it never
  // overwrites what's been typed.
  const prefilled = useRef(false);
  useEffect(() => {
    if (prefilled.current || balanceExact == null) return;
    if (action.kind !== "delegate" || !action.wholeWallet) return;
    prefilled.current = true;
    if (balanceWei !== 0n) setAmount((a) => a || balanceExact);
  }, [action, balanceExact, balanceWei]);
  const bondedExact =
    pendingStakeWei != null
      ? formatUnits(pendingStakeWei as bigint, 18)
      : undefined;

  // On-chain reads refresh straight away; subgraph data waits for indexing
  // (see the confirmation effect below).
  const refresh = () => {
    refetchBalance();
    refetchAllowance();
    refetchStatus();
    if (settingCaller) refetchRewardCaller();
    if (authorizing) {
      refetchAuthorized();
      // The transfer this unblocks is checked again, not read from cache.
      queryClient.invalidateQueries({ queryKey: ["simulateContract"] });
    }
  };

  const isSafe = useIsSafe(signer);
  // What this dialog sends, as counted: a delegation is a first one, more
  // with the same orchestrator, or a switch, as its title says.
  const txAction: TxAction =
    action.kind !== "delegate"
      ? TX_ACTION[action.kind]
      : !ownDelegate
      ? "delegate"
      : ownDelegate === action.to.toLowerCase()
      ? "delegate_more"
      : "switch";
  // After the approval confirms, keep re-reading until the allowance shows
  // it: a lagging node can still report the old one, which would ask for
  // the approval again.
  const [syncingApproval, setSyncingApproval] = useState(false);
  const approveTx = useTx(
    () => {
      setSyncingApproval(true);
      refetchUntil(
        refetchAllowance,
        (a) => ((a as bigint | undefined) ?? 0n) >= amountWei
      ).finally(() => setSyncingApproval(false));
    },
    signer,
    isSafe,
    "approve"
  );
  const tx = useTx(refresh, signer, isSafe, txAction);

  const amountWei = (() => {
    try {
      return amount ? toWei(amount) : 0n;
    } catch {
      return 0n;
    }
  })();

  const receiverBonded =
    ((receiverInfo as readonly unknown[] | undefined)?.[0] as
      | bigint
      | undefined) ?? 0n;
  const receiverDelegate = (
    (receiverInfo as readonly unknown[] | undefined)?.[2] as string | undefined
  )?.toLowerCase();
  // A wallet with no delegation takes the sender's orchestrator; one that
  // has one keeps it, and the moved stake joins it there.
  const receiverFresh =
    receiverInfo != null &&
    receiverBonded === 0n &&
    (!receiverDelegate || /^0x0+$/.test(receiverDelegate));
  const receiverSettles =
    receiverInfo != null &&
    currentRound != null &&
    receiverBonded > 0n &&
    Number((receiverInfo as readonly unknown[])[5]) < currentRound;
  const landsWith =
    receiverInfo == null
      ? undefined
      : receiverFresh
      ? currentDelegate?.toLowerCase()
      : receiverDelegate;
  const moveHints =
    transferring && landsWith
      ? transferHints(activeSet, {
          from: action.delegate,
          to: landsWith,
          amount: Number(amount || 0),
        })
      : null;
  // Checked before signing: the protocol refuses some transfers outright.
  // Before an amount is typed, the smallest one stands in for it, so a
  // receiver that hasn't authorized this wallet shows as soon as it's picked.
  // Asking the transfer itself, not isThirdPartyBonderAuthorized, means it
  // only shows while the protocol enforces it.
  const simulation = useSimulateContract({
    address: bm,
    abi: bondingManager,
    functionName: "transferBond",
    args: [
      receiver as `0x${string}`,
      amountWei || 1n,
      moveHints?.oldDelegate.prev ?? EMPTY_HINT.prev,
      moveHints?.oldDelegate.next ?? EMPTY_HINT.next,
      moveHints?.newDelegate.prev ?? EMPTY_HINT.prev,
      moveHints?.newDelegate.next ?? EMPTY_HINT.next,
    ],
    account: signer as `0x${string}`,
    chainId: L2_CHAIN.id,
    query: {
      enabled: Boolean(transferring && bm && receiver),
    },
  });

  // The receiver the transfer was last found possible for. Kept while a new
  // amount is checked, so the notes below don't come and go with each digit.
  const [clearedFor, setClearedFor] = useState<string | null>(null);
  useEffect(() => {
    if (simulation.isSuccess) setClearedFor(receiver);
    else if (simulation.isError) setClearedFor(null);
  }, [simulation.isSuccess, simulation.isError, receiver]);

  // Delegation intent: the first time the form has an amount, typed, from
  // Max or pre-filled. Switching orchestrator counts as a redelegation
  // instead, so it waits for the current delegate to know which this is.
  const trackedStart = useRef(false);
  useEffect(() => {
    if (trackedStart.current || action.kind !== "delegate") return;
    if (!delegatorInfo || amountWei === 0n) return;
    const from = currentDelegate?.toLowerCase();
    const switching =
      from && !/^0x0+$/.test(from) && from !== action.to.toLowerCase();
    if (switching) return;
    trackedStart.current = true;
    trackEvent("delegation_form_started");
  }, [action, delegatorInfo, currentDelegate, amountWei]);

  const unbondingTime = protocol
    ? formatDuration(protocol.unbondingPeriod * protocol.roundSeconds)
    : "about 7 days";

  // Per-action configuration
  let title = "";
  let description: React.ReactNode = null;
  let steps: Step[] = [{ key: "main", label: "Confirm" }];
  let body: React.ReactNode = null;
  let cta = "Confirm";
  let run: () => Promise<void> = async () => {};
  let canRun = Boolean(bm && account);
  let successTitle = "Transaction confirmed";
  // What the finished screen says and offers, when it isn't the portfolio.
  let successBody: React.ReactNode = null;
  let next: { label: string; action: StakingAction } | null = null;
  // Nothing left to sign: the chain already has what this would set.
  let alreadyDone = false;
  // Waiting on a check that decides whether this can be signed.
  let checking = false;

  const needsApproval =
    action.kind === "delegate" &&
    amountWei > 0n &&
    !syncingApproval &&
    ((allowanceWei as bigint | undefined) ?? 0n) < amountWei;
  const approvalFlow = needsApproval || approveTx.confirmed;
  // Inside Safe{Wallet} the approval rides along with the delegation.
  const safeApp = connector?.id === "safe";
  const batchApproval = safeApp && needsApproval;

  const switching =
    action.kind === "delegate" &&
    ownDelegate != null &&
    ownDelegate !== action.to.toLowerCase();
  const settleAs = switching
    ? { doing: "Switching", verb: "switch" }
    : SETTLING[action.kind];
  const settleWarning =
    settleAs && settles === "rewards"
      ? missesRewardsMessage(settleAs, ownDelegateName)
      : null;
  // Advice only with enough of the round left for it to matter.
  const adviseLater = nextRoundIn != null && nextRoundIn >= 3600;
  const roundLeft =
    nextRoundIn == null || nextRoundIn <= 60
      ? undefined
      : nextRoundIn >= 3600
      ? `${Math.round(nextRoundIn / 3600)}h`
      : `${Math.round(nextRoundIn / 60)}m`;

  switch (action.kind) {
    case "delegate": {
      const to = action.to.toLowerCase();
      const moving =
        currentDelegate &&
        currentDelegate !== "0x0000000000000000000000000000000000000000" &&
        currentDelegate.toLowerCase() !== to;
      const adding = currentDelegate?.toLowerCase() === to;
      title = moving
        ? "Switch orchestrator"
        : adding
        ? "Delegate more"
        : "Delegate";
      description = moving
        ? `Switching moves your entire stake to the new orchestrator.${
            balance > 0
              ? " You can also add LPT from your wallet in the same transaction."
              : ""
          }`
        : "Delegated LPT earns inflationary rewards and a share of fees each round. You can undelegate any time; it takes " +
          unbondingTime +
          " to unlock.";
      steps = batchApproval
        ? [
            {
              key: "batch",
              label: `Approve and ${
                moving ? "switch" : "delegate"
              } in one Safe transaction`,
            },
          ]
        : approvalFlow
        ? [
            { key: "approve", label: "Approve LPT" },
            { key: "bond", label: moving ? "Switch" : "Delegate" },
          ]
        : [{ key: "bond", label: moving ? "Switch" : "Delegate" }];
      cta = syncingApproval
        ? "Finishing approval…"
        : batchApproval
        ? moving
          ? "Approve and switch"
          : "Approve and delegate"
        : needsApproval
        ? "Approve LPT"
        : moving
        ? amountWei > 0n
          ? "Switch and delegate"
          : "Switch orchestrator"
        : "Delegate";
      canRun =
        canRun &&
        Boolean(token) &&
        !syncingApproval &&
        (amountWei > 0n || Boolean(moving)) &&
        // In wei, so the whole balance (Max) counts as enough.
        amountWei <= ((balanceWei as bigint | undefined) ?? 0n);
      successTitle = moving ? "Orchestrator switched" : "Delegated";
      // Whatever opened the dialog, nothing is delegated to an orchestrator
      // whose keys were compromised.
      const compromised = Boolean(getCompromisedOrchestrator(to));
      canRun = canRun && !compromised;
      const orch = orchestrators?.find((o) => o.id === to);
      body = (
        <>
          {moving && (
            <div className="flex flex-col gap-1.5 rounded-lg border border-hairline p-3">
              <Identity
                address={currentDelegate!.toLowerCase()}
                href={null}
                size={22}
                secondary={`${formatLPT(bonded)} moving`}
              />
              <ArrowDown className="ml-1.5 size-3.5 text-subtle-foreground" />
              <Identity
                address={to}
                href={null}
                size={22}
                secondary="New orchestrator"
              />
            </div>
          )}
          {!moving && (
            <div className="rounded-lg border border-hairline p-3">
              <Identity
                address={to}
                href={null}
                size={26}
                secondary={
                  orch
                    ? `${orch.rewardCut.toFixed(
                        0
                      )}% reward cut · ${orch.feeShare.toFixed(0)}% fee share`
                    : undefined
                }
              />
            </div>
          )}
          {compromised && (
            <Notice tone="danger">
              This orchestrator&apos;s keys were compromised, so rewards earned
              with it may be at risk. The Explorer no longer offers delegating
              to it.
            </Notice>
          )}
          {/* A cut lifted sharply soon after attracting stake keeps the
              delegators' rewards (#682): say so before they join. */}
          {cutSpike && (
            <Notice tone="warning">
              This orchestrator raised its reward cut from{" "}
              {cutSpike.from.toFixed(0)}% to {cutSpike.to.toFixed(0)}% within a
              week, {formatRelativeTime(cutSpike.at)}. A higher cut keeps more
              of your rewards. Check its history before delegating.
            </Notice>
          )}
          {/* Switching moves the whole stake on its own; the field is only
              for LPT added on top, so it says so, and it isn't shown when
              the wallet has none to add. */}
          {moving ? (
            balance > 0 && (
              <AmountField
                label="Add from wallet (optional)"
                value={amount}
                onChange={setAmount}
                max={balance}
                maxExact={balanceExact}
                maxLabel="Wallet"
                autoFocus={false}
              />
            )
          ) : (
            <AmountField
              value={amount}
              onChange={setAmount}
              max={balance}
              maxExact={balanceExact}
              maxLabel="Wallet"
            />
          )}
          {onEthereum > 0 && (
            <OnEthereum
              lpt={onEthereum}
              // Needed when there's none here, or more is typed than this
              // wallet holds on Arbitrum.
              needed={
                (!moving && balance < 0.01) || Number(amount || 0) > balance
              }
              onBridge={bridgeIt}
            />
          )}
          <div className="flex flex-col gap-2">
            {moving && (
              <Row label="Total after switch">
                {formatLPT(bonded + Number(amount || 0))}
              </Row>
            )}
            {orch?.realizedApr != null && (
              <Row label="Realised yield, 30 rounds">
                {orch.realizedApr.toFixed(1)}% APR
              </Row>
            )}
            {orch?.realizedApr != null &&
              Number(amount || 0) + (moving ? bonded : 0) > 0 && (
                <Row label="Est. rewards per year">
                  {formatLPT(
                    (Number(amount || 0) + (moving ? bonded : 0)) *
                      (orch.realizedApr / 100)
                  )}
                </Row>
              )}
            <Row label="Unlock period">{unbondingTime}</Row>
          </div>
          {orch && orch.rewardCalls < orch.rewardWindow - 2 && (
            <Notice tone="warning">
              This orchestrator called reward in {orch.rewardCalls} of the last{" "}
              {orch.rewardWindow} rounds. Missed calls mean missed rewards for
              its delegators.
            </Notice>
          )}
        </>
      );
      run = async () => {
        const hints = bondHints(activeSet, {
          to,
          from: currentDelegate,
          amount: Number(amount || 0),
          moved: bonded,
        });
        const bond = {
          address: bm!,
          abi: bondingManager,
          functionName: "bondWithHint",
          args: [
            amountWei,
            to as `0x${string}`,
            hints.oldDelegate.prev,
            hints.oldDelegate.next,
            hints.newDelegate.prev,
            hints.newDelegate.next,
          ],
        } as const;
        if (batchApproval) {
          // One proposal, and an approval for exactly this amount.
          await tx.sendBatch([
            {
              to: token!,
              data: encodeFunctionData({
                abi: livepeerToken,
                functionName: "approve",
                args: [bm!, amountWei],
              }),
            },
            { to: bm!, data: encodeFunctionData(bond) },
          ]);
          return;
        }
        if (needsApproval) {
          await approveTx.send({
            address: token!,
            abi: livepeerToken,
            functionName: "approve",
            args: [bm!, maxUint256],
          });
          return;
        }
        if (amountWei > 0n) {
          // Fresh reads first: another app may have spent the LPT or
          // revoked the approval since these were last read.
          const [{ data: bal }, { data: allow }] = await Promise.all([
            refetchBalance(),
            refetchAllowance(),
          ]);
          if (((bal as bigint | undefined) ?? 0n) < amountWei) {
            throw new TxBlocked(NOT_ENOUGH_LPT, "insufficient_lpt");
          }
          if (((allow as bigint | undefined) ?? 0n) < amountWei) {
            throw new TxBlocked(APPROVAL_REMOVED, "allowance_removed");
          }
        }
        await tx.send(bond, moving ? REDELEGATION_EVENTS : DELEGATION_EVENTS);
      };
      break;
    }
    case "undelegate": {
      // An orchestrator undelegating all its own stake resigns: it leaves
      // the active set and stops earning (#451). Say so before, not after.
      const ownOrchestrator =
        action.delegate.toLowerCase() === signer.toLowerCase();
      const deactivates =
        ownOrchestrator &&
        pendingStakeWei != null &&
        amountWei > 0n &&
        amountWei >= (pendingStakeWei as bigint);
      title = "Undelegate";
      description = `Undelegated LPT stops earning immediately and unlocks after ${unbondingTime}. You can redelegate it any time before withdrawing.`;
      cta = deactivates ? "Undelegate all and deactivate" : "Undelegate";
      const max = bonded || action.staked;
      canRun =
        canRun &&
        !pendingDelegator &&
        amountWei > 0n &&
        Number(amount) <= max + 1e-9;
      successTitle = "Undelegation started";
      body = (
        <>
          <div className="rounded-lg border border-hairline p-3">
            <Identity
              address={action.delegate}
              href={null}
              size={26}
              secondary="Current orchestrator"
            />
          </div>
          <AmountField
            value={amount}
            onChange={setAmount}
            max={max}
            maxExact={bonded ? bondedExact : undefined}
            maxLabel="Delegated"
          />
          {deactivates && (
            <Notice tone="warning">
              This is all of your orchestrator&apos;s own stake. Undelegating it
              deactivates your orchestrator: it leaves the active set and stops
              earning rewards and fees until you stake again.
            </Notice>
          )}
          {/* When, as a date people can plan around (an estimate: rounds
              run on L1 blocks, so it can drift a little). The round it's
              measured in is on hover. */}
          <Row label="Available to withdraw">
            {protocol ? (
              <span
                title={`Round ${(
                  protocol.currentRound + protocol.unbondingPeriod
                ).toLocaleString()}`}
              >
                ~
                {new Date(
                  (protocol.roundStartTs +
                    protocol.unbondingPeriod * protocol.roundSeconds) *
                    1000
                ).toLocaleString("en-US", {
                  weekday: "short",
                  month: "short",
                  day: "numeric",
                  hour: "numeric",
                  minute: "2-digit",
                })}
              </span>
            ) : (
              "—"
            )}
          </Row>
          {pendingDelegator && (
            <PendingNotice nextRoundIn={nextRoundIn} verb="undelegate" />
          )}
        </>
      );
      run = async () => {
        const remaining = Math.max(0, max - Number(amount));
        const hint =
          remaining > 0
            ? simulateHint(activeSet, action.delegate, {
                [action.delegate]: -Number(amount),
              })
            : EMPTY_HINT;
        await tx.send(
          {
            address: bm!,
            abi: bondingManager,
            functionName: "unbondWithHint",
            args: [amountWei, hint.prev, hint.next],
          },
          UNBONDING_EVENTS
        );
      };
      break;
    }
    case "withdrawStake": {
      title = "Withdraw stake";
      description = "Send unlocked LPT back to your wallet.";
      cta = `Withdraw ${formatLPT(action.amount)}`;
      successTitle = "Stake withdrawn";
      body = <Row label="Amount">{formatLPT(action.amount)}</Row>;
      run = async () => {
        await tx.send({
          address: bm!,
          abi: bondingManager,
          functionName: "withdrawStake",
          args: [BigInt(action.lockId)],
        });
      };
      break;
    }
    case "rebond": {
      const unbondedNow = !currentDelegate || /^0x0+$/.test(currentDelegate);
      // With stake still delegated, the protocol rebonds to wherever that
      // stake is now, which may not be the orchestrator this LPT left.
      const target = unbondedNow
        ? action.delegate.toLowerCase()
        : currentDelegate!.toLowerCase();
      const elsewhere = target !== action.delegate.toLowerCase();
      title = "Redelegate";
      description = elsewhere
        ? "Put undelegating LPT back to work. It joins the stake you have delegated now, so it goes to your current orchestrator, not the one it came from. It starts earning again next round."
        : "Put undelegating LPT back to work with the orchestrator it came from. It starts earning again next round.";
      cta = `Redelegate ${formatLPT(action.amount)}`;
      successTitle = "Redelegated";
      // No stake goes back to an orchestrator whose keys were compromised.
      const compromised = Boolean(getCompromisedOrchestrator(target));
      canRun = canRun && !compromised;
      body = (
        <>
          <div className="rounded-lg border border-hairline p-3">
            <Identity
              address={target}
              href={null}
              size={26}
              secondary={formatLPT(action.amount)}
            />
          </div>
          {compromised && (
            <Notice tone="danger">
              This orchestrator&apos;s keys were compromised, so rewards earned
              with it may be at risk. The Explorer no longer offers redelegating
              to it.{" "}
              {elsewhere
                ? "Move your stake to another orchestrator first, and this LPT can join it there."
                : "You can withdraw this LPT once it unlocks and delegate it to another orchestrator."}
            </Notice>
          )}
        </>
      );
      run = async () => {
        const hint = simulateHint(activeSet, target, {
          [target]: action.amount,
        });
        if (unbondedNow) {
          await tx.send(
            {
              address: bm!,
              abi: bondingManager,
              functionName: "rebondFromUnbondedWithHint",
              args: [
                action.delegate as `0x${string}`,
                BigInt(action.lockId),
                hint.prev,
                hint.next,
              ],
            },
            REDELEGATION_EVENTS
          );
        } else {
          await tx.send(
            {
              address: bm!,
              abi: bondingManager,
              functionName: "rebondWithHint",
              args: [BigInt(action.lockId), hint.prev, hint.next],
            },
            REDELEGATION_EVENTS
          );
        }
      };
      break;
    }
    case "transfer": {
      const max = bonded || action.staked;
      const toLabel =
        picked?.label ?? receivers.find((r) => r.address === receiver)?.label;
      const toName =
        toLabel ?? receiverName ?? (receiver ? shortAddress(receiver) : "");
      // Pending stake can't move yet; say so instead of the revert.
      const blocked =
        simulation.error && !pendingDelegator && amountWei > 0n
          ? transferBlocked(simulation.error, toName)
          : null;
      // The receiver has to allow this wallet first: offered right here,
      // and the transfer is picked back up once it's signed.
      const unauthorized =
        Boolean(receiver) &&
        !pendingDelegator &&
        isUnauthorizedBonder(simulation.error);
      const authorize = () =>
        open({
          kind: "authorizeBonder",
          account: receiver!,
          bonder: signer,
          authorized: true,
          then: { ...action, account: signer, to: picked!, amount },
        });
      const stakeWith = (stake: number, delegate: string) => (
        <>
          {formatLPT(stake)} with <OrchestratorName address={delegate} />
        </>
      );
      const status = (r: Recipient) => {
        const known = receiverPositions.find((p) => p.address === r.address);
        if (known) {
          if (!known.loaded) return <Skeleton className="h-3 w-32" />;
          return known.delegate && known.stake > 0
            ? stakeWith(known.stake, known.delegate)
            : "No stake";
        }
        if (r.address !== receiver || receiverInfo == null) {
          return "Not in your portfolio";
        }
        return receiverDelegate && receiverBonded > 0n
          ? stakeWith(fromWei(receiverBonded), receiverDelegate)
          : "No stake · not in your portfolio";
      };
      // Where it lands and what it costs, in one box.
      const landing =
        receiver && landsWith && !unauthorized && !blocked ? landsWith : null;
      const elsewhere = Boolean(
        landing && !receiverFresh && landing !== currentDelegate?.toLowerCase()
      );
      const cleared =
        Boolean(receiver) && clearedFor === receiver && !pendingDelegator;
      const missesFees =
        settleWarning && receiverSettles
          ? receiverMissesFeesMessage(toName, roundLeft)
          : missesFeesMessage(SETTLING.transfer!, {
              you: settles === "fees",
              receiver: receiverSettles ? toName : undefined,
              left: roundLeft,
              advise: adviseLater,
            });
      const costs = cleared
        ? [settleWarning, missesFees].filter(Boolean).join(" ")
        : "";
      title = "Transfer stake";
      description =
        "Transfers delegated LPT to another wallet without undelegating, so there's no unlock period and it keeps earning. Only the receiving wallet can transfer it back.";
      cta = "Transfer";
      successTitle = "Stake transferred";
      // Stake that would move onto a compromised orchestrator: the receiver
      // is delegated to one the sender isn't. (Stake that stays with the
      // same orchestrator adds nothing to it.)
      const landsCompromised =
        landsWith != null &&
        // Read live: the sender may have switched since this opened.
        landsWith !== (currentDelegate ?? action.delegate).toLowerCase() &&
        Boolean(getCompromisedOrchestrator(landsWith));
      canRun =
        canRun &&
        Boolean(receiver) &&
        vouched &&
        !landsCompromised &&
        amountWei > 0n &&
        Number(amount) <= max + 1e-9 &&
        !pendingDelegator &&
        !receiverLoading &&
        simulation.isSuccess;
      checking =
        Boolean(receiver) && !pendingDelegator && simulation.isFetching;
      const sender = portfolio.find((a) => a.address === signer);
      body = (
        <>
          {pendingDelegator && (
            <PendingNotice nextRoundIn={nextRoundIn} verb="transfer it" />
          )}
          {landsCompromised && (
            <Notice tone="danger">
              {toName} is delegated to <OrchestratorName address={landsWith!} />
              , whose keys were compromised, and this stake would join it there.
              The Explorer no longer offers adding stake to that orchestrator;
              move {toName}
              &apos;s stake to another one first.
            </Notice>
          )}
          <div className="flex flex-col gap-1.5">
            <div className="text-ui-caption text-muted-foreground">From</div>
            <div className="flex items-center gap-2.5 rounded-lg border border-hairline px-3 py-2.5">
              <RecipientRow
                recipient={{ address: signer, label: sender?.label }}
                status={stakeWith(max, action.delegate)}
              />
            </div>
            <ArrowDown
              aria-hidden="true"
              className="my-0.5 ml-[21px] size-3.5 text-subtle-foreground"
            />
            <div className="text-ui-caption text-muted-foreground">To</div>
            {picked ? (
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center gap-2.5 rounded-lg border border-hairline px-3 py-2.5">
                  <RecipientRow
                    recipient={{ ...picked, label: toLabel }}
                    status={status(picked)}
                    onClear={() => {
                      setPicked(null);
                      setVouched(false);
                    }}
                  />
                </div>
                {/* The whole address, checksummed: a shortened one is easy
                    to imitate, and this is where the stake goes for good. */}
                <div className="font-mono text-ui-caption break-all text-muted-foreground">
                  {getAddress(picked.address)}
                </div>
              </div>
            ) : (
              <RecipientPicker
                wallets={receivers}
                exclude={signer}
                status={status}
                onSelect={(r) => {
                  setPicked(r);
                  setVouched(false);
                }}
              />
            )}
          </div>
          <AmountField
            value={amount}
            onChange={setAmount}
            max={max}
            maxExact={bonded ? bondedExact : undefined}
            maxLabel="Delegated"
            autoFocus={false}
          />
          {unauthorized ? (
            <Notice tone="warning">
              {unauthorizedBonderMessage(toName)}{" "}
              <button
                type="button"
                onClick={authorize}
                className="cursor-pointer font-medium text-foreground underline-offset-2 hover:underline"
              >
                Authorize from {toName}
              </button>
            </Notice>
          ) : blocked ? (
            <Notice tone="warning">{blocked}</Notice>
          ) : landing || costs ? (
            <Notice
              tone={
                elsewhere || (cleared && settleWarning) ? "warning" : undefined
              }
            >
              {!landing ? null : receiverFresh ? (
                <p>
                  The stake stays with <OrchestratorName address={landing} />{" "}
                  and starts earning in {toName} from the next round.
                </p>
              ) : elsewhere ? (
                <p>
                  {toName} is delegated to{" "}
                  <OrchestratorName address={landing} />, so the stake goes
                  there, not to <OrchestratorName address={action.delegate} />.
                </p>
              ) : (
                <p>
                  This adds{" "}
                  {amountWei > 0n ? formatLPT(Number(amount)) : "the amount"} to{" "}
                  {toName}&apos;s stake with{" "}
                  <OrchestratorName address={landing} />.
                </p>
              )}
              {costs && <p className={landing ? "mt-2" : undefined}>{costs}</p>}
            </Notice>
          ) : null}
          {picked && (
            <label className="flex cursor-pointer items-start gap-2.5 text-ui-caption text-muted-foreground">
              <input
                type="checkbox"
                checked={vouched}
                onChange={(e) => setVouched(e.target.checked)}
                className="mt-0.5 size-4 shrink-0 cursor-pointer accent-(--primary)"
              />
              <span>
                I control {toName}. Stake transferred there can only be
                transferred back from it, and this can&apos;t be undone.
              </span>
            </label>
          )}
        </>
      );
      run = async () => {
        // A name is looked up again right before signing: if it now points
        // somewhere else, nothing is sent.
        if (picked?.ens) {
          const again = await recheckEns(picked.ens, picked.address);
          if (again === "unchecked") {
            throw new TxBlocked(ensUncheckedMessage(picked.ens));
          }
          if (again === "moved") {
            const moved = `${picked.ens} no longer resolves to the address shown. Choose the recipient again.`;
            toast.error(moved);
            setPicked(null);
            setVouched(false);
            // Stopped here rather than thrown, so counted here.
            trackTransactionFailed("transfer", new TxBlocked(moved));
            return;
          }
        }
        await tx.send(simulation.data!.request);
      };
      break;
    }
    case "authorizeBonder": {
      const bonder = action.bonder.toLowerCase();
      const bonderLabel = portfolio.find((a) => a.address === bonder)?.label;
      const bonderName =
        bonderLabel ?? action.ens ?? bonderEns ?? shortAddress(bonder);
      const imitated = action.authorized
        ? imitatedWallet(bonder, [
            ...portfolio,
            ...(authorizedNow ?? []).map((b) => ({
              address: b.bonder,
              label: portfolio.find((a) => a.address === b.bonder)?.label,
            })),
          ])
        : undefined;
      // Nothing is signed until both checks are in. One that couldn't run
      // isn't taken as passing.
      const checking =
        action.authorized &&
        (bonderOrchestratorLoading || authorizedNowLoading);
      const listUnchecked =
        action.authorized && !authorizedNowLoading && authorizedNow == null;
      const strangerOrchestrator =
        action.authorized &&
        bonderOrchestrator === true &&
        !portfolio.some((a) => a.address === bonder);
      const resume = action.then;
      // Already as asked: nothing to sign.
      const alreadySet =
        bonderAuthorized != null && bonderAuthorized === action.authorized;
      title = action.authorized ? "Authorize wallet" : "Remove authorization";
      description = action.authorized
        ? `Lets ${bonderName} transfer stake into this wallet. It can't move stake out, but each transfer settles this wallet's earnings for the round, which can cost you that round's later fees. Only authorize a wallet you control.`
        : `Stops ${bonderName} from transferring stake into this wallet. Stake already here isn't affected.`;
      cta = action.authorized ? "Authorize" : "Remove";
      successTitle = action.authorized
        ? "Wallet authorized"
        : "Authorization removed";
      canRun =
        canRun &&
        bonderAuthorized != null &&
        !alreadySet &&
        (!action.authorized ||
          (vouched &&
            !imitated &&
            !checking &&
            !bonderUnchecked &&
            !listUnchecked));
      alreadyDone = alreadySet;
      successBody = action.authorized
        ? resume
          ? `${bonderName} can now transfer stake into this wallet. Switch back to ${bonderName} to finish the transfer.`
          : `${bonderName} can now transfer stake into this wallet.`
        : `${bonderName} can no longer transfer stake into this wallet.`;
      if (resume) next = { label: "Continue transfer", action: resume };
      body = (
        <>
          <div className="flex flex-col gap-1.5">
            <div className="text-ui-caption text-muted-foreground">
              {action.authorized ? "Wallet to authorize" : "Wallet to remove"}
            </div>
            <div className="rounded-lg border border-hairline p-3">
              <Identity
                address={bonder}
                href={null}
                size={26}
                label={bonderLabel}
              />
            </div>
            {/* The whole address, checksummed: a shortened one is easy to
                imitate. */}
            <div className="font-mono text-ui-caption break-all text-muted-foreground">
              {getAddress(bonder)}
            </div>
          </div>
          {alreadySet && (
            <Notice>
              {action.authorized
                ? `${bonderName} is already authorized to transfer stake into this wallet.`
                : `${bonderName} isn't authorized to transfer stake into this wallet.`}
            </Notice>
          )}
          {!alreadySet &&
            (imitated ? (
              <Notice tone="warning">{imitationMessage(imitated)}</Notice>
            ) : listUnchecked ? (
              <Notice tone="warning">
                Couldn&apos;t load the wallets already authorized, to check this
                address against them.{" "}
                <button
                  type="button"
                  onClick={() => loadAuthorizedAgain()}
                  className="cursor-pointer font-medium text-foreground underline-offset-2 hover:underline"
                >
                  Try again
                </button>
              </Notice>
            ) : action.authorized && bonderUnchecked ? (
              <Notice tone="warning">
                Couldn&apos;t check whether {bonderName} is an orchestrator.{" "}
                <button
                  type="button"
                  onClick={() => checkBonderAgain()}
                  className="cursor-pointer font-medium text-foreground underline-offset-2 hover:underline"
                >
                  Try again
                </button>
              </Notice>
            ) : strangerOrchestrator ? (
              <Notice tone="warning">
                This is an orchestrator that isn&apos;t in your portfolio. Only
                authorize an orchestrator you run.
              </Notice>
            ) : null)}
          {action.authorized && !alreadySet && !imitated && (
            <label className="flex cursor-pointer items-start gap-2.5 text-ui-caption text-muted-foreground">
              <input
                type="checkbox"
                checked={vouched}
                onChange={(e) => setVouched(e.target.checked)}
                className="mt-0.5 size-4 shrink-0 cursor-pointer accent-(--primary)"
              />
              <span>I control {bonderName}.</span>
            </label>
          )}
        </>
      );
      run = async () => {
        // As for a transfer: a name that now points somewhere else is never
        // signed for.
        if (action.ens && action.authorized) {
          const again = await recheckEns(action.ens, bonder);
          if (again === "unchecked") {
            throw new TxBlocked(ensUncheckedMessage(action.ens));
          }
          if (again === "moved") {
            throw new TxBlocked(
              `${action.ens} no longer points to the address shown, so nothing was sent. Close this and authorize the wallet again from Manage authorized wallets.`
            );
          }
        }
        await tx.send({
          address: bm!,
          abi: bondingManager,
          functionName: "setThirdPartyBonderAuthorization",
          args: [bonder as `0x${string}`, action.authorized],
        });
      };
      break;
    }
    case "claimMigrated": {
      // Where the stake goes: with the old orchestrator when it migrated
      // (its pool's stake moves to this wallet), otherwise one chosen here.
      const pooled = Boolean(claim?.pool);
      const hasStake = (claim?.stake ?? 0) > 0;
      // Already delegating on Arbitrum: claiming bonds to the chosen
      // orchestrator, and bonding elsewhere moves the wallet's whole stake,
      // so start from where it is.
      const delegatedTo =
        currentDelegate && !/^0x0+$/.test(currentDelegate) && bonded > 0
          ? currentDelegate.toLowerCase()
          : null;
      // A current orchestrator whose keys were compromised is never the
      // default: another has to be chosen, which moves the stake off it too.
      const delegatedCompromised = Boolean(
        delegatedTo && getCompromisedOrchestrator(delegatedTo)
      );
      const destination = pooled
        ? claim!.poolDelegate ?? undefined
        : claimTo ??
          (delegatedCompromised
            ? undefined
            : delegatedTo ?? recommendedOrchestrator(orchestrators)?.id);
      const movesWholeStake =
        !pooled &&
        hasStake &&
        delegatedTo != null &&
        destination != null &&
        destination.toLowerCase() !== delegatedTo;
      const destOrch = orchestrators?.find((o) => o.id === destination);
      title =
        hasStake || !claim
          ? "Claim stake from Ethereum"
          : "Claim fees from Ethereum";
      description = !claim
        ? undefined
        : pooled
        ? "Your orchestrator moved to Arbitrum too, and your stake has kept earning with them. Claiming adds it to this wallet and sends you the fees."
        : hasStake
        ? delegatedTo
          ? "Your orchestrator on Ethereum never moved to Arbitrum, so this stake joins your current orchestrator unless you choose another."
          : "Your orchestrator on Ethereum never moved to Arbitrum. Choose a new one to delegate this stake to."
        : "Fees you earned on Ethereum before Livepeer moved to Arbitrum, held for you since.";
      cta = !claim
        ? "Claim"
        : hasStake
        ? `Claim ${formatLPT(claim.stake)}`
        : `Claim ${formatETH(claim.fees)}`;
      successTitle = "Claimed";
      canRun =
        canRun &&
        claim?.status === "claimable" &&
        (!hasStake ||
          (Boolean(destination) &&
            // A migrated orchestrator's pool can only be claimed where it is.
            (pooled || !getCompromisedOrchestrator(destination))));
      const terms = (o: Orchestrator) =>
        [
          o.realizedApr != null && `${o.realizedApr.toFixed(1)}% APR`,
          `${o.rewardCut.toFixed(0)}% cut`,
          `${o.feeShare.toFixed(0)}% fee share`,
        ]
          .filter(Boolean)
          .join(" · ");
      body = !claim ? (
        <div className="flex flex-col gap-2">
          <Skeleton className="h-9 w-48" />
          <Skeleton className="h-4 w-64" />
        </div>
      ) : claim.status !== "claimable" ? (
        <Notice>
          {claim.status === "claimed"
            ? "This wallet has already claimed its stake from Ethereum."
            : "Claiming is switched off on the migration contract right now."}
        </Notice>
      ) : (
        <>
          {/* What you get, first. */}
          <div className="flex flex-col gap-1">
            <span className="text-[28px] leading-9 font-light tracking-[-0.02em] tabular-nums">
              {hasStake ? formatLPT(claim.stake) : formatETH(claim.fees)}
            </span>
            <span className="text-ui-caption text-muted-foreground tabular-nums">
              {[
                hasStake &&
                  prices?.lpt != null &&
                  `≈ ${formatUSD(claim.stake * prices.lpt)}`,
                hasStake &&
                  claim.fees > 0 &&
                  `plus ${formatETH(claim.fees)} in fees`,
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
            {pooled && claim.stake > claim.snapshotStake && (
              <span className="text-ui-caption text-muted-foreground">
                {formatLPT(claim.snapshotStake)} at the move in 2022, plus what
                it&apos;s earned since
              </span>
            )}
          </div>

          {/* Where it goes. */}
          {hasStake && pooled && destination && (
            <div className="flex flex-col gap-2">
              <span className="text-ui-caption text-muted-foreground">
                Stays delegated to
              </span>
              <div className="rounded-lg border border-hairline p-3">
                <Identity
                  address={destination}
                  href={null}
                  size={26}
                  secondary={destOrch ? terms(destOrch) : "Not active now"}
                />
              </div>
              {claimIsHeld ? (
                // Held on this wallet's own orchestrator, not the pool's
                // (see claimHeld).
                <Notice tone="warning">
                  {claimHeldMessage(ownDelegateName)}
                </Notice>
              ) : destOrch ? (
                <span className="text-ui-caption text-muted-foreground">
                  You can switch orchestrator any time after claiming.
                </span>
              ) : (
                <Notice tone="warning">
                  This orchestrator isn&apos;t active now, so the stake
                  won&apos;t earn rewards until you switch. Claim first, then
                  switch from your account page.
                </Notice>
              )}
            </div>
          )}
          {hasStake && !pooled && (
            <div className="flex flex-col gap-2">
              <span className="text-ui-caption text-muted-foreground">
                Delegate to
              </span>
              <OrchestratorPicker
                orchestrators={orchestrators ?? []}
                value={destination}
                onChange={setClaimTo}
              />
              {delegatedCompromised && !claimTo && (
                <Notice tone="danger">
                  This wallet is delegated to{" "}
                  <OrchestratorName address={delegatedTo!} />, whose keys were
                  compromised. Choose another orchestrator for this stake; the
                  rest of the wallet&apos;s stake moves there with it.
                </Notice>
              )}
              {movesWholeStake && (
                <Notice tone="warning">
                  This wallet already has {formatLPT(bonded)} delegated to{" "}
                  <OrchestratorName address={delegatedTo!} />. Claiming to a
                  different orchestrator moves all of it there too, not just the
                  claimed stake.
                </Notice>
              )}
            </div>
          )}
          <ClaimTrust />
        </>
      );
      run = async () => {
        const c = claim!;
        try {
          await tx.send({
            address: L2_MIGRATOR,
            abi: l2Migrator,
            functionName: "claimStake",
            args: [
              c.args.delegate,
              c.args.stake,
              c.args.fees,
              c.args.proof,
              // Only used without a pool: a pool's stake stays where it is.
              (!pooled && hasStake && destination
                ? destination
                : zeroAddress) as Hex,
            ],
          });
        } catch (e) {
          // Name the orchestrator it's waiting on: this wallet's own.
          if (isClaimHeldError(e) && ownDelegate) {
            throw new TxBlocked(
              claimHeldMessage(ownDelegateName),
              "reward_hold"
            );
          }
          throw e;
        }
      };
      break;
    }
    case "setRewardCaller": {
      const removing = Boolean(action.remove);
      const current =
        rewardCaller == null || rewardCaller === zeroAddress
          ? undefined
          : rewardCaller.toLowerCase();
      const typed = newCaller.address;
      const imitated = typed
        ? imitatedWallet(typed, [
            ...portfolio,
            ...(current ? [{ address: current }] : []),
          ])
        : undefined;
      const problem = newCaller.disagree
        ? "Ethereum nodes gave different addresses for that name, so it can't be trusted. Paste the address instead."
        : newCaller.invalid || typed === zeroAddress
        ? "Not a valid address or ENS name"
        : typed === signer
        ? "That's this orchestrator, which can always call reward itself. Use a separate wallet."
        : typed && typed === current && !tx.hash
        ? "That's already the reward caller."
        : imitated
        ? imitationMessage(imitated)
        : null;
      title = removing
        ? "Remove reward caller"
        : current
        ? "Change reward caller"
        : "Set reward caller";
      description = removing
        ? "This orchestrator will have to call reward itself every round."
        : "A separate wallet that calls reward for this orchestrator each round, so this one can stay offline. It can't move stake or fees, vote, or change settings.";
      cta = title;
      successTitle = removing ? "Reward caller removed" : "Reward caller set";
      successBody = removing
        ? "Call reward from this orchestrator every round, or its delegators earn no rewards."
        : "It can call reward from now on. Check that it does next round: a missed round's rewards can't be recovered.";
      checking = rewardCaller == null && !rewardCallerUnread;
      alreadyDone = removing && rewardCaller != null && !current;
      canRun =
        canRun &&
        rewardCaller != null &&
        (removing
          ? current != null
          : Boolean(typed) && !problem && !newCaller.resolving);
      body = (
        <>
          {rewardCallerUnread && rewardCaller == null && (
            <Notice tone="warning">
              Couldn&apos;t read the current reward caller. Trying again.
            </Notice>
          )}
          {current && (
            <div className="flex flex-col gap-1.5">
              <span className="text-ui-caption text-muted-foreground">
                Reward caller now
              </span>
              <div className="rounded-lg border border-hairline p-3">
                <Identity
                  address={current}
                  href={null}
                  size={26}
                  label={portfolio.find((a) => a.address === current)?.label}
                />
              </div>
            </div>
          )}
          {alreadyDone && <Notice>No reward caller is set.</Notice>}
          {!removing && (
            <>
              <RewardCallerField
                value={callerInput}
                onChange={setCallerInput}
                input={newCaller}
                problem={problem}
                disabled={submitting || tx.busy}
              />
              <Notice>
                Setting it here doesn&apos;t start anything. The wallet needs a
                little ETH on Arbitrum for gas, and a service running that calls
                reward with it.{" "}
                <a
                  href={REWARD_CALLER_GUIDE}
                  target="_blank"
                  rel="noreferrer"
                  className="font-medium text-foreground underline-offset-2 hover:underline"
                >
                  How to run one
                </a>
              </Notice>
            </>
          )}
        </>
      );
      run = async () => {
        // A name that now points somewhere else is never signed for.
        if (!removing && newCaller.ens) {
          const again = await recheckEns(newCaller.ens, typed!);
          if (again === "unchecked") {
            throw new TxBlocked(ensUncheckedMessage(newCaller.ens));
          }
          if (again === "moved") {
            throw new TxBlocked(
              `${newCaller.ens} no longer points to the address shown, so nothing was sent. Enter it again.`
            );
          }
        }
        await tx.send({
          address: bm!,
          abi: bondingManager,
          functionName: "setRewardCaller",
          args: [removing ? zeroAddress : (typed as `0x${string}`)],
        });
      };
      break;
    }
    case "setRates": {
      const [info, active, registered, roundInitialized, roundLocked] =
        ratesReads ?? [];
      const loaded = info != null && currentRound != null;
      const cutNow = info != null ? Number(info[1]) : null;
      const shareNow = info != null ? Number(info[2]) : null;
      const cutValue = typedCut ?? (cutNow != null ? formatRate(cutNow) : "");
      const shareValue =
        typedShare ?? (shareNow != null ? formatRate(shareNow) : "");
      const cut = parseRate(cutValue);
      const share = parseRate(shareValue);
      const blocker = loaded
        ? ratesBlocker({
            registered: registered!,
            active: active!,
            lastRewardRound: Number(info[0]),
            currentRound,
            roundInitialized: roundInitialized!,
            roundLocked: roundLocked!,
          })
        : null;
      const nextRound =
        nextRoundIn != null && nextRoundIn > 60
          ? `, in about ${formatDuration(nextRoundIn)}`
          : "";
      const raisesSharply =
        cut != null &&
        cutNow != null &&
        cut - cutNow >= SPIKE_POINTS * (RATE_UNIT / 100);
      title = "Change reward cut and fee share";
      description = active
        ? "New rates apply from the next round. Your delegators can see every change."
        : active === false
        ? "This orchestrator is inactive. Saving also puts it in the active set from the next round, if it has enough stake."
        : "What this orchestrator keeps, and what it passes on.";
      cta = "Save changes";
      successTitle = "Reward cut and fee share changed";
      successBody = active
        ? "The new rates apply from the next round. This page updates as soon as the network data catches up."
        : "This page updates as soon as the network data catches up.";
      checking = !loaded && !ratesUnread && !roundUnread;
      canRun =
        canRun &&
        loaded &&
        !blocker &&
        cut != null &&
        share != null &&
        (cut !== cutNow || share !== shareNow);
      body = (
        <>
          <RateField
            label="Reward cut"
            autoFocus
            value={cutValue}
            onChange={setTypedCut}
            disabled={!loaded || submitting || tx.busy}
            split={(r) =>
              `Of LPT rewards, you keep ${formatRate(
                r
              )}% and delegators share ${formatRate(RATE_UNIT - r)}%`
            }
          />
          {/* The node calls the other side of this one its fee cut. */}
          <RateField
            label="Fee share"
            value={shareValue}
            onChange={setTypedShare}
            disabled={!loaded || submitting || tx.busy}
            split={(r) =>
              `Of ETH fees, delegators share ${formatRate(
                r
              )}% and you keep ${formatRate(RATE_UNIT - r)}% (your fee cut)`
            }
          />
          {!loaded && (ratesUnread || roundUnread) ? (
            <Notice tone="warning">
              Couldn&apos;t read the current rates. Trying again.
            </Notice>
          ) : blocker ? (
            <Notice tone="warning">
              {blocker === "unregistered"
                ? "This orchestrator has no stake of its own, so the protocol won't take new rates. Delegate some LPT to it from this wallet first."
                : blocker === "round_not_started"
                ? "The new round hasn't been started on-chain yet. Rates can be changed once it has, usually within a few minutes."
                : blocker === "round_locked"
                ? `Rates are frozen for the last part of each round. You can change them after the next one starts${nextRound}, once reward is called.`
                : "Reward hasn't been called yet this round, and the protocol only takes new rates after it is. Try again once it has been."}
            </Notice>
          ) : raisesSharply ? (
            <Notice tone="warning">
              This is a sharp rise in your reward cut. Anyone about to delegate
              to you is warned about it for {RECENT_DAYS} days.
            </Notice>
          ) : null}
        </>
      );
      run = async () => {
        await tx.send({
          address: bm!,
          abi: bondingManager,
          functionName: "transcoder",
          args: [BigInt(cut!), BigInt(share!)],
        });
      };
      break;
    }
    case "withdrawFees": {
      title = "Withdraw fees";
      description =
        "Fees are paid in ETH on Arbitrum and can be withdrawn at any time.";
      cta = `Withdraw ${formatETH(action.amount)}`;
      successTitle = "Fees withdrawn";
      body = <Row label="Amount">{formatETH(action.amount)}</Row>;
      run = async () => {
        // The shown amount went through a float, which can land a few wei
        // over the balance and revert. Withdraw the exact on-chain balance,
        // read now, never more than was shown.
        const exact = (await readContract(config, {
          address: bm!,
          abi: bondingManager,
          functionName: "pendingFees",
          args: [address!, BigInt(protocol?.currentRound ?? 0)],
          chainId: L2_CHAIN.id,
        })) as bigint;
        const shown = toWei(action.amount.toFixed(18));
        await tx.send({
          address: bm!,
          abi: bondingManager,
          functionName: "withdrawFees",
          args: [address!, shown < exact ? shown : exact],
        });
      };
      break;
    }
  }

  const onChainWrong = chainId !== L2_CHAIN.id;
  const currentStep = approvalFlow && !needsApproval ? 1 : 0;
  const finished = tx.confirmed;
  // Queued in a Safe: the approval alone, or the action itself.
  const proposed = tx.proposed || approveTx.proposed;
  const busy = submitting || approveTx.busy || tx.busy;
  const stage = approveTx.stage ?? tx.stage;
  const pendingHash = isSafe
    ? undefined
    : tx.hash ?? (approveTx.busy ? approveTx.hash : undefined);
  // Wait for the Safe check, so a proposal is never tracked as a transaction.
  canRun = canRun && isSafe !== undefined && !settlesUnknown;
  // What a press of the button sends: the approval first, unless it rides
  // along in a Safe's batch.
  const pressed: TxAction =
    needsApproval && !batchApproval ? "approve" : txAction;

  // The list of authorized wallets comes from the subgraph, which trails the
  // chain and can answer from an indexer that is further behind. So a change
  // known here is shown at once, and the list is then read as of its block.
  const authorizationChanged = async (block: bigint | undefined) => {
    if (action.kind !== "authorizeBonder") return;
    const queryKey = ["third-party-bonders", signer];
    if (block != null) noteAuthorizationChange(signer, block);
    // A read from before the change, still on its way, would undo it.
    await queryClient.cancelQueries({ queryKey });
    queryClient.setQueryData<ThirdPartyBonder[]>(queryKey, (list) =>
      withAuthorization(list, action.bonder, action.authorized)
    );
    refreshWhenIndexed(queryClient, block, [queryKey]);
  };
  // Set or removed somewhere else, so the list it was opened from is stale.
  // The chain already has it, so any block from now on does too.
  // Not after this dialog's own transaction, which reads the same once it
  // confirms and has already noted its own, earlier block.
  useEffect(() => {
    if (!alreadyDone || tx.hash) return;
    getBlockNumber(config, { chainId: L2_CHAIN.id })
      .catch(() => undefined)
      .then(authorizationChanged);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [alreadyDone]);

  // The orchestrator's page reads the same value: read it until a node that
  // is a block behind has caught up, so the old one isn't left showing.
  const showRewardCaller = () => {
    const wanted =
      action.kind === "setRewardCaller" && !action.remove
        ? newCaller.address
        : zeroAddress;
    refetchUntil(refetchRewardCaller, (c) => c?.toLowerCase() === wanted);
  };

  useEffect(() => {
    if (tx.reverted || approveTx.reverted) setError(REVERTED);
  }, [tx.reverted, approveTx.reverted]);

  useEffect(() => {
    if (!tx.confirmed || !tx.hash) return;
    const h = tx.hash;
    const view = {
      label: "View",
      onClick: () => window.open(txUrl(h), "_blank"),
    };
    // One toast for the whole lifecycle: confirmed on-chain, then updated
    // once the subgraph has indexed the block and the views have refetched.
    // An authorization changes nothing the portfolio shows.
    if (authorizing) {
      toast.success(successTitle, { action: view });
      authorizationChanged(tx.block);
      return;
    }
    // A claim is read on-chain, so it can refresh now.
    queryClient.invalidateQueries({ queryKey: ["migration-claim"] });
    // Nothing the subgraph has to catch up on: only the chain is read for it.
    if (settingCaller) {
      toast.success(successTitle, { action: view });
      showRewardCaller();
      return;
    }
    const id = toast.loading(`${successTitle} · updating your portfolio…`, {
      action: view,
    });
    refreshWhenIndexed(queryClient, tx.block, [
      ["portfolio"],
      ["account-events"],
      ["orchestrators"],
      ["orchestrator"],
      ["events"],
    ]).then((indexed) =>
      toast.success(successTitle, {
        id,
        action: view,
        description: indexed
          ? undefined
          : "Still indexing. Figures will catch up shortly.",
      })
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tx.confirmed]);

  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {proposed
            ? approveTx.proposed && !tx.proposed
              ? "Approval sent to your Safe"
              : "Sent to your Safe"
            : finished
            ? successTitle
            : title}
        </DialogTitle>
        {!finished && !proposed && description && (
          <DialogDescription>{description}</DialogDescription>
        )}
      </DialogHeader>
      <DialogBody>
        {proposed ? (
          <SafeProposed
            safe={signer}
            id={tx.hash ?? approveTx.hash}
            onExecuted={(block) => {
              refresh();
              if (settingCaller) {
                showRewardCaller();
                toast.success(successTitle);
                return;
              }
              if (authorizing) {
                authorizationChanged(block);
                toast.success(successTitle);
                return;
              }
              refreshWhenIndexed(queryClient, block, [
                ["portfolio"],
                ["account-events"],
                ["orchestrators"],
                ["orchestrator"],
                ["events"],
              ]);
              toast.success(successTitle);
            }}
          >
            {approveTx.proposed && !tx.proposed
              ? "Once your Safe's owners sign and execute the approval, open this again to finish."
              : authorizing && action.then
              ? "Once your Safe's owners sign and execute it, start the transfer again from the sending wallet."
              : undefined}
          </SafeProposed>
        ) : finished ? (
          <div className="flex flex-col items-center gap-3 py-4 text-center">
            <span className="flex size-12 items-center justify-center rounded-full bg-green-subtle text-green-bright">
              <Check className="size-6" />
            </span>
            <p className="text-ui-body text-muted-foreground">
              {successBody ??
                "Your portfolio updates automatically as soon as the network data catches up, usually within a few seconds."}
            </p>
            {tx.hash && (
              <a
                href={txUrl(tx.hash)}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-ui-caption text-foreground underline-offset-4 hover:underline"
              >
                View on Arbiscan <ExternalLink className="size-3" />
              </a>
            )}
          </div>
        ) : (
          <>
            <Steps steps={steps} current={currentStep} done={false} />
            {batchApproval && (
              <Notice>
                Your Safe approves exactly this amount and delegates in one
                transaction, so its owners only sign once.
              </Notice>
            )}
            {body}
            {/* Transfer stake places its own, above its checkbox. */}
            {!transferring &&
              !pendingDelegator &&
              (settleWarning ? (
                <Notice tone="warning">{settleWarning}</Notice>
              ) : settleAs && settles === "fees" ? (
                <Notice>
                  {missesFeesMessage(settleAs, {
                    you: true,
                    left: roundLeft,
                    advise: adviseLater,
                  })}
                </Notice>
              ) : null)}
            {error && (
              <p className="text-ui-caption text-destructive">{error}</p>
            )}
          </>
        )}
      </DialogBody>
      <DialogFooter>
        {next && !proposed && (finished || alreadyDone) ? (
          <>
            <Button onClick={onDone} className="w-full sm:w-auto">
              Done
            </Button>
            <Button
              variant="primary"
              onClick={() => open(next!.action)}
              className="w-full sm:w-auto"
            >
              {next.label}
            </Button>
          </>
        ) : finished || proposed || alreadyDone ? (
          <Button
            variant="primary"
            onClick={onDone}
            className="w-full sm:w-auto"
          >
            Done
          </Button>
        ) : onChainWrong ? (
          <Button
            variant="primary"
            className="w-full sm:w-auto"
            onClick={() =>
              switchChainAsync({ chainId: L2_CHAIN.id }).catch((e) => {
                setError(txErrorMessage(e));
                trackTransactionFailed(pressed, notSwitched(e));
              })
            }
          >
            Switch to Arbitrum
          </Button>
        ) : (
          <Button
            variant="primary"
            className="w-full sm:w-auto"
            disabled={!canRun || busy || checking}
            onClick={async () => {
              setError(null);
              setSubmitting(true);
              try {
                await run();
              } catch (e) {
                setError(txErrorMessage(e));
                trackTransactionFailed(pressed, e);
              } finally {
                setSubmitting(false);
              }
            }}
          >
            {(busy || syncingApproval || checking) && (
              <Loader2 className="animate-spin" />
            )}
            {stage === "sign"
              ? "Confirm in wallet…"
              : stage === "confirm"
              ? "Confirming…"
              : checking
              ? "Checking…"
              : cta}
          </Button>
        )}
      </DialogFooter>
      {!finished && !proposed && pendingHash && (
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
