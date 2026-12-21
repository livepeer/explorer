"use client";

import { useState } from "react";
import { useAccount } from "wagmi";

import { Identity } from "@/components/identity";
import { AuthorizeForm } from "@/components/staking/authorize-form";
import { useStaking } from "@/components/staking/staking";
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
import { formatRelativeTime, shortAddress } from "@/lib/format";
import { useThirdPartyBonders } from "@/lib/hooks/queries";
import { useAddresses } from "@/lib/hooks/watchlist";

/**
 * The wallets that can transfer stake into `account`, each with a way to
 * remove it, and a way to authorize another. Both are signed by `account`,
 * in the staking dialog.
 */
export function AuthorizedWalletsDialog({
  account,
  name,
  open,
  onOpenChange,
}: {
  account: string;
  /** What the wallet is called here, for the description. */
  name?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const {
    data: bonders,
    isError,
    refetch,
  } = useThirdPartyBonders(open ? account : null);
  const { open: start } = useStaking();
  const { list } = useAddresses();
  const who = name ?? shortAddress(account);
  // Removing is signed by `account`, which a wallet kept in the portfolio
  // from an earlier connection can't do until it's connected again.
  const { address } = useAccount();
  const canSign = address?.toLowerCase() === account.toLowerCase();
  // Choosing a wallet to authorize; always the list first on opening.
  const [adding, setAdding] = useState(false);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setAdding(false);
  }
  const empty = bonders?.length === 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        {adding ? (
          <AuthorizeForm
            account={account}
            who={who}
            listed={bonders?.map((b) => b.bonder) ?? []}
            onBack={() => setAdding(false)}
            onSubmit={(bonder, ens) => {
              onOpenChange(false);
              start({
                kind: "authorizeBonder",
                account,
                bonder,
                ens,
                authorized: true,
              });
            }}
          />
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>Manage authorized wallets</DialogTitle>
              <DialogDescription>
                {empty
                  ? `No wallet can transfer stake into ${who}.`
                  : `These wallets can transfer stake into ${who}. They can't move stake out, but each transfer settles ${who}'s earnings for the round, which can cost it that round's later fees.`}
              </DialogDescription>
            </DialogHeader>
            <DialogBody>
              {!bonders && isError ? (
                <p className="text-ui-body text-muted-foreground">
                  Couldn&apos;t load the authorized wallets.{" "}
                  <button
                    type="button"
                    onClick={() => refetch()}
                    className="cursor-pointer font-medium text-foreground underline-offset-2 hover:underline"
                  >
                    Try again
                  </button>
                </p>
              ) : !bonders ? (
                <div className="flex items-center gap-2.5 rounded-lg border border-hairline px-3 py-2.5">
                  <Skeleton className="size-[26px] rounded-full" />
                  <div className="flex flex-col gap-1.5">
                    <Skeleton className="h-4 w-28" />
                    <Skeleton className="h-3 w-36" />
                  </div>
                </div>
              ) : bonders.length === 0 ? (
                <p className="text-ui-body text-muted-foreground">
                  You only need this to move stake here from another wallet you
                  control, such as your orchestrator&apos;s node wallet.
                  It&apos;s never needed to earn rewards or fees.
                </p>
              ) : (
                <ul className="flex flex-col divide-y divide-hairline rounded-lg border border-hairline">
                  {bonders.map((b) => (
                    <li
                      key={b.bonder}
                      className="flex items-center justify-between gap-3 px-3 py-2.5"
                    >
                      <Identity
                        address={b.bonder}
                        size={26}
                        label={list.find((w) => w.address === b.bonder)?.label}
                        secondary={`Authorized ${formatRelativeTime(
                          b.authorizedAt
                        )}`}
                        className="min-w-0"
                      />
                      <Button
                        size="sm"
                        onClick={() => {
                          onOpenChange(false);
                          start({
                            kind: "authorizeBonder",
                            account,
                            bonder: b.bonder,
                            authorized: false,
                          });
                        }}
                      >
                        {canSign ? "Remove" : "Connect to remove"}
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </DialogBody>
            <DialogFooter>
              <Button
                variant={empty ? "primary" : undefined}
                // Not before the list is in: the address is checked
                // against it.
                disabled={!bonders}
                onClick={() => setAdding(true)}
              >
                {canSign ? "Authorize a wallet" : "Connect to authorize"}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
