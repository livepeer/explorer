"use client";

import { ConnectButton } from "@rainbow-me/rainbowkit";
import {
  AlertTriangle,
  Check,
  ChevronsUpDown,
  Copy,
  Eye,
  Layers,
  LogOut,
  MoreHorizontal,
  Pencil,
  ShieldCheck,
  Trash2,
  Wallet,
} from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { useDisconnect } from "wagmi";

import { Avatar, useIdentity } from "@/components/identity";
import {
  AddAddressDialog,
  RenameAddressDialog,
} from "@/components/portfolio/addresses";
import { AuthorizedWalletsDialog } from "@/components/staking/authorized-wallets";
import { Button } from "@/components/ui/button";
import {
  Menu,
  MenuContent,
  MenuItem,
  MenuSeparator,
  MenuSub,
  MenuSubContent,
  MenuSubTrigger,
  MenuTrigger,
} from "@/components/ui/misc";
import { cn } from "@/lib/cn";
import { formatLPT, fromWei, shortAddress } from "@/lib/format";
import { useConnectWallet } from "@/lib/hooks/connect";
import { usePortfolio, useThirdPartyBondersMenu } from "@/lib/hooks/queries";
import {
  type PortfolioAccount,
  useAddresses,
  usePortfolioAccounts,
} from "@/lib/hooks/watchlist";

function AccountAvatar({
  address,
  connected,
  size,
}: {
  address: string;
  connected?: boolean;
  size: number;
}) {
  const { avatar } = useIdentity(address);
  return (
    <span className="relative inline-flex shrink-0">
      <Avatar address={address} src={avatar} size={size} />
      {connected && (
        <span
          aria-label="Connected"
          className="absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full border-2 border-popover bg-green-fill"
        />
      )}
    </span>
  );
}

function AccountName({ account }: { account: PortfolioAccount }) {
  const { display } = useIdentity(account.address);
  return <>{account.label ?? display}</>;
}

function AllWalletsIcon({ size }: { size: number }) {
  return (
    <span
      className="inline-flex shrink-0 items-center justify-center rounded-full bg-hover"
      style={{ width: size, height: size }}
    >
      <Layers className="size-3.5! text-foreground!" />
    </span>
  );
}

/** What can be done with one wallet, in a submenu beside it. */
function AccountActions({
  account: a,
  onCopy,
  onRename,
  onManageAuthorized,
  onRemove,
}: {
  account: PortfolioAccount;
  onCopy: () => void;
  onRename: () => void;
  onManageAuthorized: () => void;
  onRemove: () => void;
}) {
  // Here as well as on a position, which a wallet with nothing delegated
  // doesn't have. Read before the submenu opens, so it doesn't shift.
  const { hasBonders, onOpenChange } = useThirdPartyBondersMenu(a.address);
  return (
    <MenuSub onOpenChange={onOpenChange}>
      <MenuSubTrigger
        aria-label={`Actions for ${a.label ?? a.address}`}
        className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground outline-none hover:text-foreground data-highlighted:bg-hover data-popup-open:bg-hover data-popup-open:text-foreground"
      >
        <MoreHorizontal className="size-4" />
      </MenuSubTrigger>
      <MenuSubContent>
        <MenuItem onClick={onCopy}>
          <Copy /> Copy address
        </MenuItem>
        <MenuItem onClick={onRename}>
          <Pencil /> Rename…
        </MenuItem>
        {hasBonders && (
          <MenuItem onClick={onManageAuthorized}>
            <ShieldCheck /> Manage authorized wallets
          </MenuItem>
        )}
        <MenuSeparator />
        <MenuItem
          className="text-destructive [&_svg]:text-destructive"
          onClick={onRemove}
        >
          <Trash2 />
          {a.connected ? "Disconnect and remove" : "Remove"}
        </MenuItem>
      </MenuSubContent>
    </MenuSub>
  );
}

const lpt = (v: number | null) =>
  v == null ? "…" : formatLPT(v, { compact: true });

/**
 * The portfolio switcher: picks what the portfolio shows, every address or
 * one, like a wallet app's account picker. It doesn't change the connected
 * account; acting for another address asks you to connect it.
 */
function PortfolioSwitcher({
  accounts,
  compact,
  connected,
}: {
  accounts: PortfolioAccount[];
  compact?: boolean;
  connected: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const { disconnect } = useDisconnect();
  const connectWallet = useConnectWallet();
  const addresses = useMemo(() => accounts.map((a) => a.address), [accounts]);
  const { data } = usePortfolio(addresses);
  const [adding, setAdding] = useState(false);
  const [renaming, setRenaming] = useState<PortfolioAccount | null>(null);
  const [managing, setManaging] = useState<PortfolioAccount | null>(null);
  const [showManaging, setShowManaging] = useState(false);
  const { add, remove } = useAddresses();

  const copy = async (address: string) => {
    try {
      await navigator.clipboard.writeText(address);
      toast.success("Address copied");
    } catch {
      // clipboard blocked
    }
  };

  // Removing only makes the explorer forget the address, so offer an undo
  // rather than asking first.
  const removeAccount = (a: PortfolioAccount) => {
    // Still connected, it would be added straight back.
    if (a.connected) disconnect();
    remove(a.address);
    toast(`Removed ${a.label ?? shortAddress(a.address)}`, {
      action: { label: "Undo", onClick: () => add(a.address, a.label) },
    });
  };

  const stakeOf = (address: string) => {
    if (!data) return null;
    const a = data.accounts.find((x) => x.id === address);
    return a ? fromWei(a.pendingStake) : 0;
  };
  const total = data ? fromWei(data.pendingStake) : null;
  const multi = accounts.length > 1;
  // Where you are, not a filter: the wallet whose page this is, else all of
  // them (one account is its own "all").
  const [, section, here] = pathname.split("/");
  const viewing = multi
    ? section === "accounts"
      ? accounts.find((a) => a.address === here?.toLowerCase())
      : undefined
    : accounts[0];

  // All wallets is the portfolio; one wallet is its account page.
  const view = (next: string) =>
    router.push(next === "all" ? "/" : `/accounts/${next}`);

  return (
    <>
      <Menu>
        <MenuTrigger
          render={
            <button
              type="button"
              aria-label="Switch portfolio"
              className={cn(
                "flex min-w-0 cursor-pointer items-center gap-2.5 rounded-sm text-left transition-colors outline-none hover:bg-hover focus-visible:ring-1 focus-visible:ring-green-bright/40 aria-expanded:bg-hover",
                compact ? "p-1" : "w-full px-2 py-2"
              )}
            />
          }
        >
          {viewing ? (
            <AccountAvatar
              address={viewing.address}
              connected={viewing.connected}
              size={compact ? 26 : 28}
            />
          ) : (
            <AllWalletsIcon size={compact ? 26 : 28} />
          )}
          {!compact && (
            <>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-ui-caption text-foreground">
                  {viewing ? <AccountName account={viewing} /> : "All wallets"}
                </span>
                <span className="truncate text-ui-caption text-muted-foreground tabular-nums">
                  {lpt(viewing ? stakeOf(viewing.address) : total)}
                </span>
              </span>
              <ChevronsUpDown className="size-3.5 shrink-0 text-subtle-foreground" />
            </>
          )}
        </MenuTrigger>
        <MenuContent align={compact ? "end" : "start"} className="w-72">
          {multi && (
            <MenuItem className="h-auto py-2" onClick={() => view("all")}>
              <AllWalletsIcon size={28} />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate">All wallets</span>
                <span className="truncate text-ui-caption text-muted-foreground tabular-nums">
                  {lpt(total)}
                </span>
              </span>
              {!viewing && <Check className="text-green-bright!" />}
            </MenuItem>
          )}
          {accounts.map((a) => (
            <div key={a.address} className="flex items-center gap-0.5">
              <MenuItem
                className="h-auto min-w-0 flex-1 py-2"
                onClick={() => view(a.address)}
              >
                <AccountAvatar
                  address={a.address}
                  connected={a.connected}
                  size={28}
                />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate">
                    <AccountName account={a} />
                  </span>
                  <span className="truncate text-ui-caption text-muted-foreground">
                    <span className="tabular-nums">
                      {lpt(stakeOf(a.address))}
                    </span>
                    {a.connected && " · Connected"}
                  </span>
                </span>
                {viewing?.address === a.address && (
                  <Check className="text-green-bright!" />
                )}
              </MenuItem>
              <AccountActions
                account={a}
                onCopy={() => copy(a.address)}
                onRename={() => setRenaming(a)}
                onManageAuthorized={() => {
                  setManaging(a);
                  setShowManaging(true);
                }}
                onRemove={() => removeAccount(a)}
              />
            </div>
          ))}
          <MenuSeparator />
          <MenuItem onClick={() => setAdding(true)}>
            <Eye /> Watch address
          </MenuItem>
          <MenuSeparator />
          <MenuItem onClick={connectWallet}>
            {connected ? (
              <>
                <Wallet /> Connect a different wallet
              </>
            ) : (
              <>
                <Wallet /> Connect wallet
              </>
            )}
          </MenuItem>
          {connected && (
            <MenuItem onClick={() => disconnect()}>
              <LogOut /> Disconnect
            </MenuItem>
          )}
        </MenuContent>
      </Menu>
      <AddAddressDialog
        open={adding}
        onOpenChange={setAdding}
        onAdded={(address) => view(address)}
      />
      <RenameAddressDialog
        account={renaming}
        onOpenChange={(o) => !o && setRenaming(null)}
      />
      {managing && (
        <AuthorizedWalletsDialog
          account={managing.address}
          name={managing.label}
          open={showManaging}
          onOpenChange={setShowManaging}
        />
      )}
    </>
  );
}

export function WalletButton({ compact = false }: { compact?: boolean }) {
  const { accounts } = usePortfolioAccounts();
  return (
    <ConnectButton.Custom>
      {({ account, chain, openChainModal, openConnectModal, mounted }) => {
        if (!mounted) {
          return (
            <div className={compact ? "size-8" : "h-11"} aria-hidden="true" />
          );
        }
        if (account && chain?.unsupported) {
          return (
            <Button
              variant="outline"
              size={compact ? "sm" : "default"}
              onClick={openChainModal}
              className={cn("text-warm", !compact && "w-full")}
            >
              <AlertTriangle />
              Switch to Arbitrum
            </Button>
          );
        }
        if (accounts.length === 0) {
          return (
            // Quiet in the sidebar, where a filled button outshouts the page;
            // a wallet is asked for again wherever it's needed (delegate,
            // vote). The phone header keeps its filled button.
            <Button
              variant={compact ? "primary" : "outline"}
              size={compact ? "sm" : "default"}
              onClick={openConnectModal}
              className={compact ? "" : "w-full"}
            >
              <Wallet />
              {compact ? "Connect" : "Connect wallet"}
            </Button>
          );
        }
        return (
          <PortfolioSwitcher
            accounts={accounts}
            compact={compact}
            connected={Boolean(account)}
          />
        );
      }}
    </ConnectButton.Custom>
  );
}
