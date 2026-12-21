"use client";

import { useConnectModal } from "@rainbow-me/rainbowkit";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, ExternalLink, Loader2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { encodeFunctionData, formatEther } from "viem";
import {
  useAccount,
  useBalance,
  useBytecode,
  useConfig,
  usePublicClient,
  useSendCalls,
  useSwitchChain,
  useWriteContract,
} from "wagmi";

import { Identity } from "@/components/identity";
import { Notice, Row } from "@/components/staking/staking";
import { Button } from "@/components/ui/button";
import {
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { SafeProposed } from "@/components/wallet/safe-proposed";
import {
  trackBridgeBlocked,
  trackSafeProposal,
  trackTransaction,
  trackTransactionFailed,
} from "@/lib/analytics";
import { checkClaim, fetchClaim } from "@/lib/bridge/claim";
import {
  ARB_OUTBOX,
  executeTransactionAbi,
  l1TxUrl,
} from "@/lib/bridge/config";
import { BridgeChanged, checkOutbox } from "@/lib/bridge/guards";
import { isSafeProxy } from "@/lib/bridge/safe";
import type { BridgeWithdrawal } from "@/lib/bridge/types";
import { markClaimed } from "@/lib/bridge/withdrawals";
import { L1_CHAIN, txUrl } from "@/lib/config";
import { formatLPT, fromWei } from "@/lib/format";
import { safeAppUrl } from "@/lib/hooks/safe";
import { notSwitched, txErrorMessage } from "@/lib/tx";

import { useTxOutcome } from "./use-tx-outcome";

/**
 * Claiming a withdrawal that's through Arbitrum's withdrawal period: one
 * transaction on Ethereum, to Arbitrum's Outbox, which pays the LPT out to
 * whoever the withdrawal named. Any wallet can send it and pay the gas;
 * the recipient is fixed by the withdrawal itself.
 */
export function ClaimFlow({
  withdrawal: w,
  onDone,
  onBack,
}: {
  withdrawal: BridgeWithdrawal;
  onDone: () => void;
  /** Opened from the bridge dialog: back returns there. */
  onBack?: () => void;
}) {
  const { address, chainId, isConnected, connector } = useAccount();
  const { openConnectModal } = useConnectModal();
  const { switchChainAsync, isPending: switching } = useSwitchChain();
  const queryClient = useQueryClient();
  const config = useConfig();
  const l1 = usePublicClient({ chainId: L1_CHAIN.id });
  const [error, setError] = useState<string | null>(null);

  // Prepared by the server, then checked here against the withdrawal.
  const prepared = useQuery({
    queryKey: ["bridge-claim", w.id],
    queryFn: () => fetchClaim(w.id),
    staleTime: 5 * 60_000,
    retry: 1,
  });
  const checked = useMemo(() => {
    if (!prepared.data) return null;
    try {
      return { call: checkClaim(prepared.data, w), error: null };
    } catch (e) {
      return { call: null, error: (e as Error).message };
    }
  }, [prepared.data, w]);
  const call = checked?.call ?? null;

  // What it costs on Ethereum, and whether the wallet has it.
  const fee = useQuery({
    queryKey: ["bridge-claim-fee", w.id, address],
    enabled: Boolean(l1 && call && address),
    staleTime: 30_000,
    queryFn: async () => {
      const [gas, price] = await Promise.all([
        l1!.estimateContractGas({
          address: ARB_OUTBOX,
          abi: executeTransactionAbi,
          functionName: "executeTransaction",
          args: call!,
          account: address!,
        }),
        l1!.getGasPrice(),
      ]);
      return gas * price;
    },
  });
  const { data: eth } = useBalance({
    address,
    chainId: L1_CHAIN.id,
    query: { enabled: Boolean(address) },
  });
  // A Safe on Ethereum claims by proposal: its owners sign, and whoever
  // executes it pays the gas, so its own ETH doesn't matter.
  const {
    data: code,
    isSuccess: codeRead,
    isError: codeFailed,
    refetch: rereadCode,
  } = useBytecode({
    address,
    chainId: L1_CHAIN.id,
    query: { enabled: Boolean(address), staleTime: 5 * 60_000 },
  });
  const safeApp = connector?.id === "safe";
  const isSafe = safeApp || isSafeProxy(code ?? undefined);
  // Whether it's a Safe decides what sending returns: a transaction to wait
  // for, or a proposal that has none. Not sent until that's known.
  const kindKnown = safeApp || codeRead;
  const short =
    !isSafe && fee.data != null && eth != null && eth.value < fee.data;

  const { writeContractAsync, isPending: writing } = useWriteContract();
  const { sendCallsAsync, isPending: batching } = useSendCalls();
  const signing = writing || batching;
  const [hash, setHash] = useState<`0x${string}`>();
  // A Safe's proposal: its id inside Safe{Wallet}, or its hash elsewhere.
  // Neither is a transaction, so there's no receipt to wait for.
  const [proposal, setProposal] = useState<string | null>(null);
  const receipt = useTxOutcome(hash, L1_CHAIN.id);
  const done = receipt.outcome === "success";
  const reverted = receipt.outcome === "reverted";

  // Claimed: the list, and the Ethereum balances it paid into, wherever
  // they're shown (single and batched reads alike).
  const refresh = () => {
    markClaimed(w.id);
    queryClient.invalidateQueries({ queryKey: ["bridge-withdrawals"] });
    queryClient.invalidateQueries({ queryKey: ["readContract"] });
    queryClient.invalidateQueries({ queryKey: ["readContracts"] });
  };

  useEffect(() => {
    if (reverted) setError("The claim reverted, so nothing changed.");
    if (receipt.outcome === "abandoned") {
      setError(
        "Your wallet cancelled or replaced the claim, so it didn't go through."
      );
    }
  }, [reverted, receipt.outcome]);
  useEffect(() => {
    if (!done || !hash) return;
    refresh();
    toast.success(`Claimed ${formatLPT(fromWei(BigInt(w.amount)))}`, {
      action: {
        label: "View",
        onClick: () => window.open(l1TxUrl(hash), "_blank"),
      },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [done]);

  // Held from the click, before anything is awaited (the network switch,
  // the Outbox check), so a second click can't reach the wallet twice.
  const submitting = useRef(false);
  const [submitted, setSubmitted] = useState(false);
  const amount = formatLPT(fromWei(BigInt(w.amount)));
  const busy = submitted || signing || receipt.waiting;
  const onEthereum = chainId === L1_CHAIN.id;
  // Safe{Wallet} opens a Safe on one network and can't switch it: a Safe
  // opened on Arbitrum can't claim on Ethereum from here.
  const safeElsewhere = safeApp && !onEthereum;
  const safeOnEthereum = isSafeProxy(code ?? undefined);

  const claim = async () => {
    if (submitting.current || !kindKnown) return;
    submitting.current = true;
    setSubmitted(true);
    setError(null);
    try {
      // Claiming happens on Ethereum: the wallet moves there as part of
      // it, so the button only ever says Claim.
      if (!onEthereum) {
        await switchChainAsync({ chainId: L1_CHAIN.id }).catch((e) => {
          throw notSwitched(e);
        });
      }
      // Reports its own failures.
      await send();
    } catch (e) {
      setError(txErrorMessage(e));
      trackTransactionFailed("bridge_claim", e);
    } finally {
      submitting.current = false;
      setSubmitted(false);
    }
  };

  const send = async () => {
    try {
      if (!call || !address) return;
      await checkOutbox(l1!);
      if (safeApp) {
        const { id } = await sendCallsAsync({
          account: address,
          chainId: L1_CHAIN.id,
          calls: [
            {
              to: ARB_OUTBOX,
              data: encodeFunctionData({
                abi: executeTransactionAbi,
                functionName: "executeTransaction",
                args: call,
              }),
            },
          ],
        });
        setProposal(id);
        trackSafeProposal("bridge_claim");
        return;
      }
      const h = await writeContractAsync({
        account: address,
        address: ARB_OUTBOX,
        abi: executeTransactionAbi,
        functionName: "executeTransaction",
        args: call,
        chainId: L1_CHAIN.id,
      });
      if (isSafe) {
        setProposal(h);
        trackSafeProposal("bridge_claim");
      } else {
        setHash(h);
        trackTransaction(config, {
          action: "bridge_claim",
          hash: h,
          chainId: L1_CHAIN.id,
          connector: connector?.type,
        });
      }
    } catch (e) {
      setError(txErrorMessage(e));
      trackTransactionFailed("bridge_claim", e);
      // A claim ends a withdrawal to Ethereum.
      if (e instanceof BridgeChanged) {
        trackBridgeBlocked("toEthereum", "bridge_changed");
      }
    }
  };

  const problem =
    checked?.error ??
    (prepared.error ? (prepared.error as Error).message : null) ??
    (fee.error ? txErrorMessage(fee.error) : null);

  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {done ? "LPT claimed" : "Claim LPT on Ethereum"}
        </DialogTitle>
        {!done && !proposal && (
          <DialogDescription>
            Arbitrum&apos;s withdrawal period is over. Claiming releases the LPT
            on Ethereum, in one transaction there.
          </DialogDescription>
        )}
      </DialogHeader>
      <DialogBody>
        {proposal && address ? (
          <SafeProposed
            safe={address}
            chain="eth"
            id={safeApp ? proposal : undefined}
            onExecuted={refresh}
          >
            Once your Safe&apos;s owners sign and execute it, {amount} is
            released on Ethereum.
          </SafeProposed>
        ) : done ? (
          <div className="flex flex-col items-center gap-3 py-4 text-center">
            <span className="flex size-12 items-center justify-center rounded-full bg-green-subtle text-green-bright">
              <Check className="size-6" />
            </span>
            <p className="text-ui-body text-muted-foreground">
              {amount} is now on Ethereum.
            </p>
            {hash && (
              <a
                href={l1TxUrl(hash)}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-ui-caption text-foreground underline-offset-4 hover:underline"
              >
                View on Etherscan <ExternalLink className="size-3" />
              </a>
            )}
          </div>
        ) : (
          <>
            <div className="rounded-lg border border-hairline p-3">
              <Identity
                address={w.to}
                href={null}
                size={26}
                secondary="Receives the LPT on Ethereum"
              />
            </div>
            <div className="flex flex-col gap-2">
              <Row label="Amount">{amount}</Row>
              <Row label="Withdrawn from Arbitrum">
                <a
                  href={txUrl(w.tx)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 hover:underline"
                >
                  {new Date(w.timestamp * 1000).toLocaleDateString("en-US", {
                    month: "short",
                    day: "numeric",
                    year: "numeric",
                  })}
                  <ExternalLink className="size-3" />
                </a>
              </Row>
              {fee.data != null && (
                <Row label="Network fee">
                  ~{Number(formatEther(fee.data)).toFixed(5)} ETH on Ethereum
                </Row>
              )}
            </div>
            <Notice>
              Any wallet can claim and pay the network fee. The LPT always goes
              to the address above.
            </Notice>
            {safeElsewhere && address && (
              <Notice tone="warning">
                Your Safe is open on Arbitrum, and claiming happens on Ethereum.{" "}
                {safeOnEthereum ? (
                  <>
                    <a
                      href={safeAppUrl(address, "eth")}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 font-medium underline-offset-4 hover:underline"
                    >
                      Open the explorer in your Safe on Ethereum
                      <ExternalLink className="size-3" />
                    </a>{" "}
                    to claim, or connect another wallet: any wallet can claim.
                  </>
                ) : (
                  "Connect another wallet to claim: any wallet can, and the LPT still goes to the address above."
                )}
              </Notice>
            )}
            {!safeApp && codeFailed && (
              <Notice tone="warning">
                Couldn&apos;t check this wallet on Ethereum, so it can&apos;t
                claim yet.{" "}
                <button
                  type="button"
                  onClick={() => rereadCode()}
                  className="cursor-pointer font-medium underline-offset-4 hover:underline"
                >
                  Try again
                </button>
              </Notice>
            )}
            {short && (
              <Notice tone="warning">
                This wallet doesn&apos;t have enough ETH on Ethereum for the
                network fee.
              </Notice>
            )}
            {(error ?? problem) && (
              <p className="text-ui-caption text-destructive">
                {error ?? problem}
              </p>
            )}
          </>
        )}
      </DialogBody>
      <DialogFooter>
        {onBack && !done && !proposal && (
          <Button
            variant="ghost"
            className="w-full sm:w-auto"
            disabled={busy || switching}
            onClick={onBack}
          >
            Back
          </Button>
        )}
        {done || proposal ? (
          <Button
            variant="primary"
            onClick={onDone}
            className="w-full sm:w-auto"
          >
            {onBack ? "Back to bridge" : "Done"}
          </Button>
        ) : !isConnected ? (
          <Button
            variant="primary"
            className="w-full sm:w-auto"
            onClick={() => openConnectModal?.()}
          >
            Connect wallet
          </Button>
        ) : (
          <Button
            variant="primary"
            className="w-full sm:w-auto"
            disabled={
              !call ||
              !kindKnown ||
              busy ||
              switching ||
              short ||
              safeElsewhere ||
              Boolean(problem)
            }
            onClick={claim}
          >
            {(busy || switching || prepared.isLoading) && (
              <Loader2 className="animate-spin" />
            )}
            {switching
              ? "Switching network…"
              : signing
              ? "Confirm in wallet…"
              : receipt.waiting
              ? "Confirming…"
              : prepared.isLoading
              ? "Preparing claim…"
              : "Claim"}
          </Button>
        )}
      </DialogFooter>
    </>
  );
}
