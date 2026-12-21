"use client";

import { useState } from "react";
import { zeroAddress } from "viem";

import { Button } from "@/components/ui/button";
import {
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/misc";
import { useAddressInput } from "@/lib/hooks/address-input";
import { usePortfolioAccounts } from "@/lib/hooks/watchlist";
import { imitatedWallet, imitationMessage } from "@/lib/staking/authorization";

/**
 * Which wallet to authorize, typed or pasted. Never filled in from anywhere
 * else, so a link can't choose it. What it's for and the warnings about the
 * chosen address are on the signing step that follows.
 */
export function AuthorizeForm({
  account,
  who,
  listed,
  onBack,
  onSubmit,
}: {
  /** The wallet that will receive stake. */
  account: string;
  who: string;
  /** Wallets already authorized. */
  listed: string[];
  onBack: () => void;
  onSubmit: (bonder: string, ens?: string) => void;
}) {
  const [value, setValue] = useState("");
  const { address, ens, resolved, resolving, invalid, disagree } =
    useAddressInput(value);
  const { accounts } = usePortfolioAccounts();
  // The portfolio's wallets, and those already authorized: in this wallet's
  // history, so the likeliest to be imitated.
  const imitated = address
    ? imitatedWallet(address, [
        ...accounts,
        ...listed.map((b) => ({
          address: b,
          label: accounts.find((a) => a.address === b)?.label,
        })),
      ])
    : undefined;

  const problem = disagree
    ? "Ethereum nodes gave different addresses for that name, so it can't be trusted. Paste the address instead."
    : invalid || address === zeroAddress
    ? "Not a valid address or ENS name"
    : address === account.toLowerCase()
    ? "That's the wallet receiving the stake."
    : address && listed.includes(address)
    ? "That wallet is already authorized."
    : imitated
    ? imitationMessage(imitated)
    : null;

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (address && !problem && !resolving) onSubmit(address, ens);
      }}
    >
      <DialogHeader>
        <DialogTitle>Authorize a wallet</DialogTitle>
        <DialogDescription>
          The wallet that will transfer stake into {who}. Only authorize a
          wallet you control.
        </DialogDescription>
      </DialogHeader>
      <DialogBody>
        <label className="flex flex-col gap-1.5">
          <span className="text-ui-caption text-muted-foreground">
            Address or ENS name
          </span>
          <Input
            autoFocus
            autoComplete="off"
            spellCheck={false}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder="0x… or name.eth"
            aria-invalid={Boolean(problem)}
            className="font-mono"
          />
          {problem ? (
            <span role="alert" className="text-ui-caption text-destructive">
              {problem}
            </span>
          ) : resolving ? (
            <span className="text-ui-caption text-muted-foreground">
              Looking up that name…
            </span>
          ) : (
            ens &&
            resolved && (
              <span className="font-mono text-ui-caption break-all text-muted-foreground">
                {resolved}
              </span>
            )
          )}
        </label>
      </DialogBody>
      <DialogFooter>
        <Button type="button" onClick={onBack}>
          Back
        </Button>
        <Button
          type="submit"
          variant="primary"
          disabled={!address || Boolean(problem) || resolving}
        >
          Continue
        </Button>
      </DialogFooter>
    </form>
  );
}
