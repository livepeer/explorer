"use client";

import { useEffect, useRef, useState } from "react";
import {
  useAccount,
  useConfig,
  useSwitchChain,
  useWaitForTransactionReceipt,
  useWriteContract,
  type UseWriteContractReturnType,
} from "wagmi";
import { getAccount } from "wagmi/actions";

import {
  trackSafeProposal,
  trackTransaction,
  trackTransactionFailed,
  type TxAction,
} from "@/lib/analytics";
import { L2_CHAIN } from "@/lib/config";
import { useIsSafe } from "@/lib/hooks/safe";
import { notSwitched, REVERTED, txErrorMessage } from "@/lib/tx";

/**
 * One governance transaction on Arbitrum: switch the wallet there if it's
 * on another network, sign, then wait for the receipt. A Safe returns a
 * proposal's hash instead, with no receipt to wait for, so it ends at
 * `proposed` (see SafeProposed). `action` is what it sends, as counted
 * (lib/analytics.ts).
 */
export function useGovernanceTx(action: TxAction) {
  const isSafe = useIsSafe();
  const { address, chainId, connector } = useAccount();
  const config = useConfig();
  const { switchChainAsync, isPending: switching } = useSwitchChain();
  const { writeContractAsync, isPending: writing } = useWriteContract();
  const signing = switching || writing;
  const [hash, setHash] = useState<`0x${string}` | undefined>();
  const [error, setError] = useState<string | null>(null);
  const receipt = useWaitForTransactionReceipt({
    hash: isSafe ? undefined : hash,
    chainId: L2_CHAIN.id,
  });

  // A receipt only says the transaction was mined; its status says whether
  // it did anything.
  const reverted = receipt.isSuccess && receipt.data?.status === "reverted";

  // Counted once it's known whether this was a transaction or a Safe's
  // proposal: a form can be sent before the Safe check is back. Not if the
  // wallet has moved to another account by then, whose check and wallet
  // would be counted instead of the signer's.
  const tracked = useRef<string | undefined>(undefined);
  const signedBy = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!hash || isSafe === undefined || tracked.current === hash) return;
    tracked.current = hash;
    if (address?.toLowerCase() !== signedBy.current) return;
    if (isSafe) trackSafeProposal(action);
    else
      trackTransaction(config, {
        action,
        hash,
        chainId: L2_CHAIN.id,
        connector: connector?.type,
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hash, isSafe]);

  const send = async (
    args: Parameters<UseWriteContractReturnType["writeContractAsync"]>[0]
  ) => {
    setError(null);
    try {
      // Otherwise wagmi refuses with a chain mismatch rather than ask.
      if (chainId !== L2_CHAIN.id) {
        await switchChainAsync({ chainId: L2_CHAIN.id }).catch((e) => {
          throw notSwitched(e);
        });
      }
      const h = await writeContractAsync({ ...args, chainId: L2_CHAIN.id });
      signedBy.current = getAccount(config).address?.toLowerCase();
      setHash(h);
      return h;
    } catch (e) {
      setError(txErrorMessage(e));
      trackTransactionFailed(action, e);
      return undefined;
    }
  };

  return {
    send,
    hash,
    error:
      error ??
      (reverted
        ? REVERTED
        : receipt.isError
        ? txErrorMessage(receipt.error)
        : null),
    setError,
    /** Waiting for the Safe check: don't send yet. */
    checking: isSafe === undefined,
    signing,
    confirming: !isSafe && Boolean(hash) && receipt.isLoading,
    confirmed: receipt.isSuccess && receipt.data?.status === "success",
    proposed: Boolean(isSafe && hash),
    block: receipt.data?.blockNumber,
  };
}
