"use client";

import { Identity } from "@/components/identity";
import { useStaking } from "@/components/staking/staking";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatRelativeTime, shortAddress } from "@/lib/format";
import { useThirdPartyBonders } from "@/lib/hooks/queries";
import { useAddresses } from "@/lib/hooks/watchlist";

/**
 * The wallets that can transfer stake into `account`, each with a way to
 * remove it. Removing is signed by `account`, in the staking dialog.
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
  const { data: bonders } = useThirdPartyBonders(open ? account : null);
  const { open: start } = useStaking();
  const { list } = useAddresses();
  const who = name ?? shortAddress(account);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Manage authorized wallets</DialogTitle>
          <DialogDescription>
            These wallets can transfer stake into {who}. They can&apos;t move
            stake out of it or act for it.
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          {bonders && bonders.length === 0 ? (
            <p className="text-ui-body text-muted-foreground">
              No wallets are authorized now.
            </p>
          ) : (
            <ul className="flex flex-col divide-y divide-hairline rounded-lg border border-hairline">
              {(bonders ?? []).map((b) => (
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
                    Remove
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
