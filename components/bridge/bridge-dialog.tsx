"use client";

import { useConnectModal } from "@rainbow-me/rainbowkit";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeftRight, Check, ExternalLink, Loader2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  encodeFunctionData,
  erc20Abi,
  formatEther,
  formatUnits,
  type Hex,
} from "viem";
import {
  useAccount,
  useBalance,
  useConfig,
  useDisconnect,
  usePublicClient,
  useReadContract,
  useSendCalls,
  useSendTransaction,
  useSwitchChain,
  useWriteContract,
} from "wagmi";
import { getAccount } from "wagmi/actions";

import { Avatar, useIdentity } from "@/components/identity";
import { useNow } from "@/components/shell/round-clock";
import { AmountField, Notice } from "@/components/staking/staking";
import { Button } from "@/components/ui/button";
import {
  DialogBody,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { SafeProposed } from "@/components/wallet/safe-proposed";
import {
  type BridgeBlock,
  trackBridgeBlocked,
  trackBridgeOpened,
  trackSafeProposal,
  trackTransaction,
  trackTransactionFailed,
  type TxAction,
} from "@/lib/analytics";
import {
  L1_GATEWAY_ROUTER,
  L1_LPT,
  L1_LPT_GATEWAY,
  l1TxUrl,
  L2_GATEWAY_ROUTER,
  L2_LPT,
  L2_LPT_GATEWAY,
  l2OutboundTransferAbi,
  outboundTransferAbi,
} from "@/lib/bridge/config";
import {
  addPendingDeposit,
  MAX_DEPOSIT_VALUE,
  priceDeposit,
} from "@/lib/bridge/deposit";
import { BridgeChanged, checkRoute, FeesTooHigh } from "@/lib/bridge/guards";
import { watchDeposit } from "@/lib/bridge/settled";
import { addSentWithdrawal } from "@/lib/bridge/withdrawals";
import { cn } from "@/lib/cn";
import { L1_CHAIN, L2_CHAIN, txUrl } from "@/lib/config";
import {
  formatLPT,
  formatToken,
  formatUSD,
  fromWei,
  shortAddress,
  toWei,
} from "@/lib/format";
import { LIVE_READ, refetchUntil } from "@/lib/hooks/live-read";
import { usePrices } from "@/lib/hooks/queries";
import { safeAppUrl } from "@/lib/hooks/safe";
import { useAddresses } from "@/lib/hooks/watchlist";
import {
  describeTxError,
  notSwitched,
  TxBlocked,
  txErrorMessage,
} from "@/lib/tx";

import type { Direction } from "./context";
import { useDestination } from "./destination";
import { ReminderMenu } from "./reminder-menu";
import { Transfers } from "./transfers";
import { useTxOutcome } from "./use-tx-outcome";

/** Ethereum gas: a claim (measured 164k–183k) and a deposit, for estimates. */
const CLAIM_GAS = 190_000n;
const DEPOSIT_GAS = 200_000n;
const APPROVE_GAS = 60_000n;
/** Arbitrum gas for an approval plus a withdrawal (measured ~150k). */
const WITHDRAW_GAS = 250_000n;
const WITHDRAWAL_DAYS = 7;

const NETWORK = { toArbitrum: "Ethereum", toEthereum: "Arbitrum" } as const;

/** The bridge transaction itself, as counted (lib/analytics.ts). */
const BRIDGE_ACTION: Record<Direction, TxAction> = {
  toArbitrum: "bridge_deposit",
  toEthereum: "bridge_withdraw",
};

/**
 * Arbitrum's own bridge, preset for LPT in this direction: for contract
 * wallets, which need to choose a destination address there.
 */
const arbitrumBridgeUrl = (direction: Direction) => {
  const [from, to] =
    direction === "toArbitrum"
      ? ["ethereum", "arbitrum-one"]
      : ["arbitrum-one", "ethereum"];
  return `https://bridge.arbitrum.io/?sourceChain=${from}&destinationChain=${to}&token=${L1_LPT}`;
};

/**
 * What a bridge was started with, fixed when the button is pressed: every
 * transaction after that, and the record of it, uses these rather than
 * whatever the form shows by then.
 */
type Flight = { direction: Direction; to: `0x${string}`; amount: bigint };

/** Which of the bridge's own checks stopped it, if one did. */
const blockedBy = (e: unknown): BridgeBlock | null =>
  e instanceof BridgeChanged
    ? "bridge_changed"
    : e instanceof FeesTooHigh
    ? "fee_too_high"
    : null;

const day = (ms: number) =>
  new Date(ms).toLocaleDateString("en-US", { month: "short", day: "numeric" });

/**
 * Moving LPT between Ethereum and Arbitrum, both ways, in one place: the
 * wallet's LPT on each network, what happens after you sign, and every
 * transfer on its way. Approve and bridge runs both transactions in turn.
 *
 * To Arbitrum: approve Ethereum's gateway for exactly the amount, then
 * deposit through Arbitrum's router with Arbitrum's side priced live; it
 * lands in ~15 minutes. To Ethereum: approve Arbitrum's gateway (Livepeer's
 * LPT is burned with burnFrom, so it needs one), then withdraw through the
 * router; it's claimable on Ethereum after ~7 days.
 *
 * Where it lands is useDestination's call: a wallet's own address, a Safe's
 * own address when the same Safe exists on the other network, or one the
 * Safe chooses. Safes sign by proposal: inside Safe{Wallet} the approval and
 * the bridge go as one batch; elsewhere, one proposal per step.
 */
export function BridgeFlow({
  wallet,
  initialDirection,
}: {
  wallet: string;
  initialDirection?: Direction;
}) {
  const account = wallet as `0x${string}`;
  const { address, chainId, isConnected, connector } = useAccount();
  const { openConnectModal } = useConnectModal();
  const { disconnect } = useDisconnect();

  /*
   * Connecting the wallet that holds this LPT when another is connected.
   * Switching accounts in the wallet isn't enough: a wallet only shows a
   * site the accounts connected to it. A browser wallet can be asked to
   * connect more (wallet_requestPermissions opens its account picker);
   * WalletConnect fixes accounts when pairing and a Safe is the Safe, so
   * there it's disconnect and connect again. The dialog updates itself
   * once the right account arrives.
   */
  const [connectingWallet, setConnectingWallet] = useState(false);
  const [reconnect, setReconnect] = useState(false);
  useEffect(() => {
    if (reconnect && !isConnected && openConnectModal) {
      setReconnect(false);
      openConnectModal();
    }
  }, [reconnect, isConnected, openConnectModal]);
  const connectAgain = () => {
    setReconnect(true);
    disconnect();
  };
  const connectWallet = async () => {
    if (
      !connector ||
      connector.type === "walletConnect" ||
      connector.id === "safe"
    ) {
      connectAgain();
      return;
    }
    setConnectingWallet(true);
    try {
      const provider = (await connector.getProvider()) as {
        request: (a: {
          method: string;
          params?: unknown[];
        }) => Promise<unknown>;
      };
      await provider.request({
        method: "wallet_requestPermissions",
        params: [{ eth_accounts: {} }],
      });
    } catch (e) {
      // Declined in the wallet: leave it. A wallet that can't do this
      // gets the connect dialog instead.
      // Some wallets say so only in words, with no code.
      const { reason, message } = describeTxError(e);
      if (reason !== "rejected" && !/rejected|denied/i.test(message)) {
        connectAgain();
      }
    } finally {
      setConnectingWallet(false);
    }
  };
  const { switchChainAsync, isPending: switching } = useSwitchChain();
  const queryClient = useQueryClient();
  const l1 = usePublicClient({ chainId: L1_CHAIN.id });
  const l2 = usePublicClient({ chainId: L2_CHAIN.id });
  const { data: prices } = usePrices();
  const { name } = useIdentity(wallet);
  const { list } = useAddresses();
  const label = list.find((w) => w.address === wallet)?.label;
  const walletName = label ?? name ?? shortAddress(wallet);
  const nowMs = useNow(60_000);

  const [chosen, setDirection] = useState<Direction | undefined>(
    initialDirection
  );

  // The wallet's LPT on each network, and its approval on the source.
  const { data: l1Wei } = useReadContract({
    address: L1_LPT,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: [account],
    chainId: L1_CHAIN.id,
    query: LIVE_READ,
  });
  const { data: l2Wei } = useReadContract({
    address: L2_LPT,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: [account],
    chainId: L2_CHAIN.id,
    query: LIVE_READ,
  });
  // Without a direction given, start where the LPT is: bringing it to
  // Arbitrum to delegate is the common move.
  const auto: Direction =
    l1Wei != null && fromWei(l1Wei) >= 0.01 ? "toArbitrum" : "toEthereum";
  const direction: Direction = chosen ?? auto;
  // Settled once read, so a deposit emptying Ethereum doesn't flip it.
  useEffect(() => {
    if (chosen === undefined && l1Wei != null) setDirection(auto);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [l1Wei]);
  const toArbitrum = direction === "toArbitrum";
  // Counted once the direction is settled, once per opening.
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current || chosen === undefined) return;
    opened.current = true;
    trackBridgeOpened(chosen);
  }, [chosen]);
  const sourceChain = toArbitrum ? L1_CHAIN.id : L2_CHAIN.id;
  const sourceWei = toArbitrum ? l1Wei : l2Wei;
  const { data: allowance, refetch: refetchAllowance } = useReadContract({
    address: toArbitrum ? L1_LPT : L2_LPT,
    abi: erc20Abi,
    functionName: "allowance",
    args: [account, toArbitrum ? L1_LPT_GATEWAY : L2_LPT_GATEWAY],
    chainId: sourceChain,
    query: LIVE_READ,
  });
  const [proposal, setProposal] = useState<{
    id: string;
    kind: "approval" | "bridge";
  } | null>(null);

  // Approve, then bridge: one click, two transactions.
  const config = useConfig();
  const { writeContractAsync, isPending: writing } = useWriteContract();
  const { sendCallsAsync, isPending: batching } = useSendCalls();
  const { sendTransactionAsync, isPending: proposing } = useSendTransaction();
  const signing = writing || batching || proposing;
  const [approveTx, setApproveTx] = useState<`0x${string}`>();
  const [sendTx, setSendTx] = useState<`0x${string}`>();
  const [txChain, setTxChain] = useState<number>(sourceChain);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const continueAfterApproval = useRef(false);
  const approval = useTxOutcome(approveTx, txChain);
  const sent = useTxOutcome(sendTx, txChain);
  // Set the moment the button is pressed, before any check is awaited, so
  // a second press can't start a second bridge.
  const submittingRef = useRef(false);
  const [submitting, setSubmitting] = useState(false);
  const flightRef = useRef<Flight | null>(null);
  const [flight, setFlight] = useState<Flight | null>(null);
  const busy =
    submitting || signing || syncing || approval.waiting || sent.waiting;

  const dest = useDestination({
    wallet,
    sourceChain,
    destChain: toArbitrum ? L2_CHAIN.id : L1_CHAIN.id,
    destNetwork: toArbitrum ? "Arbitrum" : "Ethereum",
    // Fixed from the press until it's sent or fails, and while proposed.
    locked: busy || Boolean(proposal),
  });
  const to = (dest.to ?? undefined) as `0x${string}` | undefined;
  const { data: l1Eth } = useBalance({
    address: account,
    chainId: L1_CHAIN.id,
    query: LIVE_READ,
  });
  const { data: l2Eth } = useBalance({
    address: account,
    chainId: L2_CHAIN.id,
    query: LIVE_READ,
  });

  // The amount: everything there, exactly, so nothing is left behind (as
  // Max and the delegate dialog do). Refilled on each swap.
  const [amount, setAmount] = useState("");
  const filled = useRef<Direction | null>(null);
  useEffect(() => {
    if (sourceWei == null || filled.current === direction) return;
    filled.current = direction;
    setAmount(sourceWei > 0n ? formatUnits(sourceWei, 18) : "");
  }, [sourceWei, direction]);
  const amountWei = (() => {
    try {
      return amount ? toWei(amount) : 0n;
    } catch {
      return 0n;
    }
  })();
  const tooMuch = sourceWei != null && amountWei > sourceWei;

  // Arbitrum's side of a deposit, priced live.
  const price = useQuery({
    queryKey: ["bridge-deposit-price", wallet, to, amountWei.toString()],
    enabled: Boolean(
      toArbitrum && l1 && l2 && to && amountWei > 0n && !tooMuch
    ),
    staleTime: 30_000,
    refetchInterval: 60_000,
    queryFn: () =>
      priceDeposit(l1!, l2!, { from: account, to: to!, amount: amountWei }),
  });
  const gasPrices = useQuery({
    queryKey: ["bridge-gas-prices"],
    enabled: Boolean(l1 && l2),
    staleTime: 60_000,
    queryFn: async () => {
      const [g1, g2] = await Promise.all([
        l1!.getGasPrice(),
        l2!.getGasPrice(),
      ]);
      return { l1: g1, l2: g2 };
    },
  });
  const g = gasPrices.data;
  const allowanceShort = (allowance ?? 0n) < amountWei;
  // ETH costs: now, on the source network, and later, to claim.
  const sendCost = g
    ? toArbitrum
      ? price.data
        ? (DEPOSIT_GAS + (allowanceShort ? APPROVE_GAS : 0n)) * g.l1 +
          price.data.value
        : undefined
      : WITHDRAW_GAS * g.l2
    : undefined;
  const claimCost = g && !toArbitrum ? CLAIM_GAS * g.l1 : undefined;
  const usd = (wei?: bigint) => {
    if (wei == null) return null;
    const eth = Number(formatEther(wei));
    if (prices?.eth == null) return `~${eth.toFixed(5)} ETH`;
    const v = eth * prices.eth;
    return v < 0.01 ? "<$0.01" : `~${formatUSD(v)}`;
  };
  const shortForDeposit = dest.isSafe
    ? toArbitrum &&
      price.data != null &&
      l1Eth != null &&
      l1Eth.value < price.data.value
    : toArbitrum && sendCost != null && l1Eth != null && l1Eth.value < sendCost;
  const shortForWithdrawal =
    !dest.isSafe &&
    !toArbitrum &&
    sendCost != null &&
    l2Eth != null &&
    l2Eth.value < sendCost;
  const lowForClaim =
    !toArbitrum &&
    claimCost != null &&
    l1Eth != null &&
    l1Eth.value < claimCost;

  const done = sent.outcome === "success";
  const needsApproval = !syncing && (allowance ?? 0n) < amountWei;

  // Each kind of stop counted once per opening and direction, however
  // often it's shown or pressed into.
  const blocks = useRef(new Set<string>());
  const blocked = (d: Direction, reason: BridgeBlock | null) => {
    if (!reason || blocks.current.has(`${d}:${reason}`)) return;
    blocks.current.add(`${d}:${reason}`);
    trackBridgeBlocked(d, reason);
  };
  useEffect(() => {
    if (dest.unsupported) blocked(direction, "unsupported_destination");
  }, [dest.unsupported, direction]);
  // Priced too high before the press: the button waits, and says why. Only
  // a deposit is priced; its last error outlives a swap of direction.
  useEffect(() => {
    if (direction === "toArbitrum" && price.error instanceof FeesTooHigh) {
      blocked(direction, "fee_too_high");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [price.error]);

  /** The bridge being sent: fixed at the press, cleared on start over. */
  const inFlight = () => {
    if (!flightRef.current)
      throw new TxBlocked("Nothing to bridge. Try again.");
    return flightRef.current;
  };

  // Before anything is signed: the bridge still runs the way this app does.
  const guard = (f: Flight) =>
    checkRoute(f.direction === "toArbitrum" ? l1! : l2!, f.direction);

  // Never sign from a wallet other than the one bridging: accounts can
  // switch while an approval confirms. Read fresh, not from this render.
  const checkSigner = () => {
    if (getAccount(config).address?.toLowerCase() !== wallet.toLowerCase()) {
      throw new TxBlocked(
        `Switch to ${walletName} in your wallet to continue.`,
        "wrong_account"
      );
    }
  };

  /** Runs one press of the button at a time, start to finish. */
  const tracked = (action: TxAction, hash: `0x${string}`, chainId: number) =>
    trackTransaction(config, {
      action,
      hash,
      chainId,
      connector: connector?.type,
    });

  const run = async (fn: () => Promise<void>) => {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    try {
      await fn();
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const send = async () => {
    const f = inFlight();
    await guard(f);
    const deposit = f.direction === "toArbitrum";
    setTxChain(deposit ? L1_CHAIN.id : L2_CHAIN.id);
    if (deposit) {
      const p = await priceDeposit(l1!, l2!, {
        from: account,
        to: f.to,
        amount: f.amount,
      });
      if (p.value > MAX_DEPOSIT_VALUE) throw new FeesTooHigh();
      checkSigner();
      const h = await writeContractAsync({
        account,
        address: L1_GATEWAY_ROUTER,
        abi: outboundTransferAbi,
        functionName: "outboundTransfer",
        args: [L1_LPT, f.to, f.amount, p.maxGas, p.gasPriceBid, p.data],
        value: p.value,
        chainId: L1_CHAIN.id,
      });
      setSendTx(h);
      tracked("bridge_deposit", h, L1_CHAIN.id);
      // Remembered as soon as it's sent, so closing the dialog before
      // Ethereum confirms it doesn't lose it. One that never lands expires.
      watchDeposit(h, Math.floor(Date.now() / 1000));
    } else {
      checkSigner();
      const h = await writeContractAsync({
        account,
        address: L2_GATEWAY_ROUTER,
        abi: l2OutboundTransferAbi,
        functionName: "outboundTransfer",
        // The router takes the Ethereum token's address.
        args: [L1_LPT, f.to, f.amount, "0x"],
        chainId: L2_CHAIN.id,
      });
      setSendTx(h);
      tracked("bridge_withdraw", h, L2_CHAIN.id);
    }
  };

  // A Safe proposes instead. Inside Safe{Wallet} the approval and the
  // bridge go as one batch, so its owners sign once; connected another way,
  // each is its own proposal, and the bridge waits for the approval to run.
  const safeApp = connector?.id === "safe";
  const proposeAsSafe = async () => {
    const f = inFlight();
    const deposit = f.direction === "toArbitrum";
    await guard(f);
    const approveCall = {
      to: (deposit ? L1_LPT : L2_LPT) as `0x${string}`,
      data: encodeFunctionData({
        abi: erc20Abi,
        functionName: "approve",
        args: [deposit ? L1_LPT_GATEWAY : L2_LPT_GATEWAY, f.amount],
      }),
    };
    let bridgeCall: { to: `0x${string}`; data: Hex; value?: bigint };
    if (deposit) {
      const p = await priceDeposit(l1!, l2!, {
        from: account,
        to: f.to,
        amount: f.amount,
      });
      if (p.value > MAX_DEPOSIT_VALUE) throw new FeesTooHigh();
      bridgeCall = {
        to: L1_GATEWAY_ROUTER,
        data: encodeFunctionData({
          abi: outboundTransferAbi,
          functionName: "outboundTransfer",
          args: [L1_LPT, f.to, f.amount, p.maxGas, p.gasPriceBid, p.data],
        }),
        value: p.value,
      };
    } else {
      bridgeCall = {
        to: L2_GATEWAY_ROUTER,
        data: encodeFunctionData({
          abi: l2OutboundTransferAbi,
          functionName: "outboundTransfer",
          args: [L1_LPT, f.to, f.amount, "0x"],
        }),
      };
    }
    checkSigner();
    if (safeApp) {
      const { id } = await sendCallsAsync({
        account,
        chainId: sourceChain,
        calls: needsApproval ? [approveCall, bridgeCall] : [bridgeCall],
      });
      setProposal({ id, kind: "bridge" });
      trackSafeProposal(BRIDGE_ACTION[f.direction]);
      return;
    }
    const step: { to: `0x${string}`; data: Hex; value?: bigint } = needsApproval
      ? approveCall
      : bridgeCall;
    const id = await sendTransactionAsync({
      account,
      to: step.to,
      data: step.data,
      value: step.value,
      chainId: sourceChain,
    });
    setProposal({ id, kind: needsApproval ? "approval" : "bridge" });
    trackSafeProposal(
      needsApproval ? "bridge_approve" : BRIDGE_ACTION[f.direction]
    );
  };
  const approve = async () => {
    const f = inFlight();
    const deposit = f.direction === "toArbitrum";
    await guard(f);
    setTxChain(sourceChain);
    continueAfterApproval.current = true;
    checkSigner();
    const h = await writeContractAsync({
      account,
      address: deposit ? L1_LPT : L2_LPT,
      abi: erc20Abi,
      functionName: "approve",
      // Exactly this amount, as Arbitrum's bridge does.
      args: [deposit ? L1_LPT_GATEWAY : L2_LPT_GATEWAY, f.amount],
      chainId: sourceChain,
    });
    setApproveTx(h);
    tracked("bridge_approve", h, sourceChain);
  };

  // Approved: wait for the allowance to read back, then bridge.
  useEffect(() => {
    if (!approval.outcome) return;
    if (approval.outcome === "abandoned") {
      setError(
        "Your wallet cancelled or replaced the approval, so it didn't go through."
      );
      return;
    }
    if (approval.outcome !== "success") {
      setError("The approval reverted, so nothing changed.");
      return;
    }
    const amountApproved = flightRef.current?.amount ?? amountWei;
    setSyncing(true);
    refetchUntil(refetchAllowance, (a) => (a ?? 0n) >= amountApproved)
      .then((ok) => {
        setSyncing(false);
        if (ok && continueAfterApproval.current) {
          continueAfterApproval.current = false;
          run(send).catch((e) => {
            const d = flightRef.current?.direction ?? direction;
            setError(txErrorMessage(e));
            trackTransactionFailed(BRIDGE_ACTION[d], e);
            blocked(d, blockedBy(e));
          });
        }
      })
      .catch(() => setSyncing(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [approval.outcome]);

  useEffect(() => {
    if (!sent.outcome || !sendTx) return;
    if (sent.outcome === "abandoned") {
      setError(
        "Your wallet cancelled or replaced the transaction, so your LPT didn't move."
      );
      return;
    }
    if (sent.outcome !== "success") {
      setError("The transaction reverted, so your LPT didn't move.");
      return;
    }
    const f = flightRef.current;
    if (!f) return;
    if (f.direction === "toArbitrum") {
      addPendingDeposit({
        l1Tx: sendTx,
        from: wallet,
        to: f.to,
        amount: f.amount.toString(),
        sentAt: Math.floor(Date.now() / 1000),
      });
    } else {
      // Shown everywhere at once, not only once the index picks it up.
      addSentWithdrawal({
        tx: sendTx,
        from: wallet,
        to: f.to,
        amount: f.amount.toString(),
        timestamp: Math.floor(Date.now() / 1000),
      });
    }
    queryClient.invalidateQueries({ queryKey: ["bridge-withdrawals"] });
    queryClient.invalidateQueries({ queryKey: ["readContract"] });
    queryClient.invalidateQueries({ queryKey: ["readContracts"] });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sent.outcome]);

  const clearFlight = () => {
    flightRef.current = null;
    setFlight(null);
  };
  const swap = () => {
    if (busy) return;
    setDirection(toArbitrum ? "toEthereum" : "toArbitrum");
    filled.current = null;
    setApproveTx(undefined);
    setSendTx(undefined);
    clearFlight();
    setError(null);
  };
  const startOver = () => {
    filled.current = null;
    setApproveTx(undefined);
    setSendTx(undefined);
    setProposal(null);
    clearFlight();
    setError(null);
  };

  const signer = address?.toLowerCase() === wallet;
  const onSource = chainId === sourceChain;
  const destination = toArbitrum ? "Arbitrum" : "Ethereum";
  // A Safe can't switch networks: Safe{Wallet} opens it on one.
  const safeElsewhere = dest.isSafe && signer && !onSource;
  const canRun =
    signer &&
    !switching &&
    !safeElsewhere &&
    !dest.unsupported &&
    !dest.loading &&
    Boolean(to) &&
    amountWei > 0n &&
    !tooMuch &&
    !shortForDeposit &&
    !shortForWithdrawal &&
    (!toArbitrum || Boolean(price.data)) &&
    !busy;
  const step = needsApproval ? "1 of 2" : approveTx ? "2 of 2" : null;
  const problem = price.error ? txErrorMessage(price.error) : null;

  // What was sent, for the messages after: not what the form shows now.
  const sentAmount = flight?.amount ?? amountWei;

  // Rounded down, like the amount's own label: never more than is there.
  const balanceOn = (wei?: bigint) =>
    wei == null ? "…" : `${formatToken(fromWei(wei), { floor: true })} LPT`;

  return (
    <>
      <DialogHeader>
        <DialogTitle>Bridge LPT</DialogTitle>
      </DialogHeader>
      <DialogBody>
        {proposal ? (
          <SafeProposed
            safe={wallet}
            chain={toArbitrum ? "eth" : "arb1"}
            id={safeApp ? proposal.id : undefined}
            onExecuted={(_, tx) => {
              const f = flightRef.current;
              if (proposal.kind === "bridge" && tx && f) {
                if (f.direction === "toArbitrum") {
                  const sentAt = Math.floor(Date.now() / 1000);
                  addPendingDeposit({
                    l1Tx: tx,
                    from: wallet,
                    to: f.to,
                    amount: f.amount.toString(),
                    sentAt,
                  });
                  watchDeposit(tx, sentAt);
                } else {
                  addSentWithdrawal({
                    tx,
                    from: wallet,
                    to: f.to,
                    amount: f.amount.toString(),
                    timestamp: Math.floor(Date.now() / 1000),
                  });
                }
              }
              queryClient.invalidateQueries({
                queryKey: ["bridge-withdrawals"],
              });
              queryClient.invalidateQueries({ queryKey: ["readContract"] });
              queryClient.invalidateQueries({ queryKey: ["readContracts"] });
            }}
          >
            {proposal.kind === "approval"
              ? "Once your Safe's owners sign and execute the approval, open this again to bridge."
              : toArbitrum
              ? `Once your Safe's owners sign and execute it, ${formatLPT(
                  fromWei(sentAmount)
                )} lands on Arbitrum about 15 minutes later.`
              : `Once your Safe's owners sign and execute it, ${formatLPT(
                  fromWei(sentAmount)
                )} can be claimed on Ethereum about 7 days later.`}
          </SafeProposed>
        ) : done ? (
          <div className="flex items-start gap-3 rounded-lg bg-green-subtle p-3 text-ui-body">
            <Check className="mt-0.5 size-4 shrink-0 text-green-bright" />
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <span>
                {formatLPT(fromWei(sentAmount))} is on its way to{" "}
                {toArbitrum ? "Arbitrum" : "Ethereum"}.{" "}
                {toArbitrum
                  ? "It usually lands in 10–15 minutes, ready to delegate."
                  : `Claim it on Ethereum around ${day(
                      nowMs + WITHDRAWAL_DAYS * 86_400_000
                    )}, from Pending on your portfolio or here.`}
              </span>
              <span className="flex gap-3 text-ui-caption">
                {sendTx && (
                  <a
                    href={toArbitrum ? l1TxUrl(sendTx) : txUrl(sendTx)}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground"
                  >
                    View transaction <ExternalLink className="size-3" />
                  </a>
                )}
                {/* Nothing else will remind them in a week. */}
                {!toArbitrum && sendTx && (
                  <ReminderMenu
                    reminder={{
                      id: sendTx,
                      amount: formatLPT(fromWei(sentAmount)),
                      at: Math.floor(nowMs / 1000) + WITHDRAWAL_DAYS * 86_400,
                    }}
                  />
                )}
                <button
                  type="button"
                  onClick={startOver}
                  className="text-muted-foreground hover:text-foreground"
                >
                  Bridge more
                </button>
              </span>
            </div>
          </div>
        ) : (
          <>
            {/* The pair: where it's coming from, where it's going. */}
            <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-stretch gap-2">
              <NetworkCard
                role="From"
                network={NETWORK[direction]}
                address={wallet}
                safe={dest.isSafe}
                connected={signer}
                balance={balanceOn(sourceWei)}
                active
              />
              <button
                type="button"
                onClick={swap}
                disabled={busy}
                aria-label="Swap direction"
                className="flex size-8 self-center items-center justify-center rounded-full border border-hairline text-muted-foreground transition-colors hover:bg-hover hover:text-foreground disabled:opacity-50"
              >
                <ArrowLeftRight className="size-3.5" />
              </button>
              <NetworkCard
                role="To"
                network={toArbitrum ? "Arbitrum" : "Ethereum"}
                address={to ?? dest.chosen}
                safe={dest.isSafe && to === wallet}
                // The wallet's own balance there; another address's isn't read.
                balance={
                  to === wallet
                    ? balanceOn(toArbitrum ? l2Wei : l1Wei)
                    : undefined
                }
                pending={dest.choosing ? "Choose an address" : undefined}
                note={dest.chosen && !to ? "Confirm below" : undefined}
                onClick={dest.choosing && !proposal ? dest.focus : undefined}
              />
            </div>
            {/* Where it lands, right under the card it fills in. */}
            {dest.ui}
            <AmountField
              value={amount}
              onChange={setAmount}
              max={sourceWei != null ? fromWei(sourceWei) : undefined}
              maxExact={
                sourceWei != null ? formatUnits(sourceWei, 18) : undefined
              }
              maxLabel={`On ${NETWORK[direction]}`}
              autoFocus={false}
              disabled={busy}
            />
            <div className="flex flex-col gap-2">
              <span className="text-ui-caption text-muted-foreground">
                What happens
              </span>
              <ol className="flex flex-col gap-2 text-ui-body">
                {(toArbitrum
                  ? [
                      ["Send on Ethereum", usd(sendCost) ?? "now"],
                      ["Arrives on Arbitrum", "~15 min"],
                    ]
                  : [
                      ["Send on Arbitrum", usd(sendCost) ?? "now"],
                      [
                        "Arbitrum's withdrawal period",
                        `${WITHDRAWAL_DAYS} days`,
                      ],
                      [
                        "Claim on Ethereum",
                        `~${day(nowMs + WITHDRAWAL_DAYS * 86_400_000)}${
                          claimCost != null ? ` · ${usd(claimCost)}` : ""
                        }`,
                      ],
                    ]
                ).map(([what, when], i) => (
                  <li key={what} className="flex items-center gap-2.5">
                    <span
                      className={cn(
                        "size-2 shrink-0 rounded-full",
                        i === 0
                          ? "bg-foreground"
                          : "border border-muted-foreground/60"
                      )}
                    />
                    <span className="min-w-0 flex-1">{what}</span>
                    <span className="text-muted-foreground tabular-nums">
                      {when}
                    </span>
                  </li>
                ))}
              </ol>
              {/* Deposits land by themselves; withdrawals don't, so say so
                  before anything is signed. */}
              {!toArbitrum && (
                <p className="text-ui-caption text-muted-foreground">
                  It won&apos;t arrive on its own: come back after{" "}
                  {WITHDRAWAL_DAYS} days to claim it on Ethereum.
                </p>
              )}
            </div>
            {safeElsewhere && (
              <Notice tone="warning">
                Your Safe is connected on {toArbitrum ? "Arbitrum" : "Ethereum"}
                . Its LPT here is on {NETWORK[direction]}, so{" "}
                <a
                  href={safeAppUrl(wallet, toArbitrum ? "eth" : "arb1")}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-medium underline-offset-4 hover:underline"
                >
                  open the explorer in your Safe on {NETWORK[direction]}
                  <ExternalLink className="size-3" />
                </a>{" "}
                to bridge it.
              </Notice>
            )}
            {dest.unsupported && (
              <Notice tone="warning">
                {walletName} is a contract on {NETWORK[direction]} that
                isn&apos;t a Safe, so there&apos;s no telling who controls its
                address on {toArbitrum ? "Arbitrum" : "Ethereum"}.{" "}
                <a
                  href={arbitrumBridgeUrl(direction)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-medium underline-offset-4 hover:underline"
                >
                  Use Arbitrum&apos;s bridge
                  <ExternalLink className="size-3" />
                </a>
                , where you choose an address you control as the destination.
              </Notice>
            )}
            {!dest.unsupported && shortForDeposit && (
              <Notice tone="warning">
                {dest.isSafe
                  ? `${walletName} needs a little ETH on Ethereum to pay Arbitrum's side of the deposit.`
                  : `${walletName} doesn't have enough ETH on Ethereum for the network fees.`}
              </Notice>
            )}
            {!dest.unsupported && shortForWithdrawal && (
              <Notice tone="warning">
                {walletName} doesn&apos;t have ETH on Arbitrum for the network
                fee, a fraction of a cent.
              </Notice>
            )}
            {!dest.unsupported &&
              !dest.isSafe &&
              !shortForWithdrawal &&
              lowForClaim && (
                <Notice tone="warning">
                  Claiming needs ETH on Ethereum, which {walletName}{" "}
                  doesn&apos;t have yet. Any wallet can claim it for you; the
                  LPT still goes to {walletName}.
                </Notice>
              )}
            {!dest.unsupported && isConnected && !signer && (
              <Notice>
                Only the wallet holding this LPT can bridge it. Connect{" "}
                {walletName} to continue.
              </Notice>
            )}
            {(error ?? problem) && (
              <p className="text-ui-caption text-destructive">
                {error ?? problem}
              </p>
            )}
          </>
        )}
        <Transfers wallet={wallet} />
      </DialogBody>
      {!done && !proposal && (
        <DialogFooter>
          {!isConnected ? (
            <Button
              variant="primary"
              className="w-full sm:w-auto"
              disabled={dest.unsupported}
              onClick={() => openConnectModal?.()}
            >
              Connect wallet
            </Button>
          ) : !signer ? (
            <Button
              variant="primary"
              className="w-full sm:w-auto"
              disabled={connectingWallet || dest.unsupported}
              onClick={connectWallet}
            >
              {connectingWallet && <Loader2 className="animate-spin" />}
              {connectingWallet
                ? "Waiting for your wallet…"
                : `Connect ${walletName}`}
            </Button>
          ) : (
            <Button
              variant="primary"
              className="w-full sm:w-auto"
              disabled={!canRun}
              onClick={() => {
                if (!to) return;
                setError(null);
                // What's sent is fixed here, whatever the form shows later.
                const f: Flight = { direction, to, amount: amountWei };
                flightRef.current = f;
                setFlight(f);
                // The approval goes first, unless it's in a Safe's batch.
                const pressed =
                  needsApproval && !(dest.isSafe && safeApp)
                    ? "bridge_approve"
                    : BRIDGE_ACTION[direction];
                run(async () => {
                  if (dest.isSafe) {
                    await proposeAsSafe();
                    return;
                  }
                  // The wallet moves to the source network as part of
                  // bridging; the button only ever names the bridge.
                  if (!onSource) {
                    await switchChainAsync({ chainId: sourceChain }).catch(
                      (e) => {
                        throw notSwitched(e);
                      }
                    );
                  }
                  await (needsApproval ? approve() : send());
                }).catch((e) => {
                  continueAfterApproval.current = false;
                  setError(txErrorMessage(e));
                  trackTransactionFailed(pressed, e);
                  blocked(f.direction, blockedBy(e));
                });
              }}
            >
              {(busy || switching) && <Loader2 className="animate-spin" />}
              {switching
                ? "Switching network…"
                : signing
                ? `Confirm in wallet${step ? ` (${step})` : ""}…`
                : syncing
                ? "Finishing approval…"
                : busy
                ? "Confirming…"
                : needsApproval
                ? `Approve and bridge to ${destination}`
                : `Bridge to ${destination}`}
            </Button>
          )}
        </DialogFooter>
      )}
    </>
  );
}

function NetworkCard({
  role,
  network,
  address,
  safe = false,
  connected,
  balance,
  pending,
  note,
  onClick,
  active = false,
}: {
  role: string;
  network: string;
  /** Whose LPT it is on this side; null while it's being chosen. */
  address: string | null;
  safe?: boolean;
  /**
   * Whether this side's wallet is the one connected, so it can sign: a dot
   * on its avatar, as on the header's wallet button, or a line saying not.
   * Left out for a side that never signs.
   */
  connected?: boolean;
  balance?: string;
  /** Shown in place of the address while it's being chosen. */
  pending?: string;
  /** A line under the address, like a step still to do. */
  note?: string;
  /** For a side still being chosen: takes you to the choice. */
  onClick?: () => void;
  active?: boolean;
}) {
  const body = (
    <>
      <span className="text-ui-caption text-muted-foreground">{role}</span>
      <span className="text-ui-body font-medium">{network}</span>
      {address ? (
        <CardAddress address={address} safe={safe} connected={connected} />
      ) : (
        <span
          className={cn(
            "mt-1 text-ui-caption",
            onClick ? "text-foreground" : "text-muted-foreground"
          )}
        >
          {pending ?? "…"}
        </span>
      )}
      {(note ?? balance) != null && (
        <span className="truncate text-ui-caption text-muted-foreground tabular-nums">
          {note ?? balance}
        </span>
      )}
      {address && connected === false && (
        <span className="text-ui-caption text-muted-foreground">
          Not connected
        </span>
      )}
    </>
  );
  const frame = "flex min-w-0 flex-col gap-0.5 rounded-lg border px-3 py-2.5";
  if (onClick) {
    // An empty slot to fill: dashed, and it takes you to the choice.
    return (
      <button
        type="button"
        onClick={onClick}
        className={cn(
          frame,
          "cursor-pointer text-left transition-colors hover:bg-hover",
          address ? "border-hairline" : "border-dashed border-foreground/30"
        )}
      >
        {body}
      </button>
    );
  }
  return (
    <div
      className={cn(frame, active ? "border-foreground/25" : "border-hairline")}
    >
      {body}
    </div>
  );
}

/** A side's address: its avatar and name, as the rest of the app shows it. */
function CardAddress({
  address,
  safe,
  connected,
}: {
  address: string;
  safe: boolean;
  connected?: boolean;
}) {
  const { name, avatar } = useIdentity(address);
  const { list } = useAddresses();
  const label = list.find((w) => w.address === address.toLowerCase())?.label;
  return (
    <span className="mt-1 flex min-w-0 items-center gap-1.5 text-ui-caption">
      <span className="relative inline-flex shrink-0">
        <Avatar address={address} src={avatar} size={14} />
        {connected && (
          <span
            title="Connected"
            className="absolute -right-0.5 -bottom-0.5 size-1.5 rounded-full bg-green-fill ring-1 ring-popover"
          >
            <span className="sr-only">Connected</span>
          </span>
        )}
      </span>
      <span className="truncate">{label ?? name ?? shortAddress(address)}</span>
      {safe && <span className="shrink-0 text-muted-foreground">· Safe</span>}
    </span>
  );
}
