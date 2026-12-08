"use client";

import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import {
  ArrowUpRight,
  BookOpen,
  Globe,
  Menu as MenuIcon,
  Search,
  ShieldAlert,
  X,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useMemo, useState } from "react";

import { ExplorerBadge } from "@/components/brand/explorer-badge";
import { LivepeerWordmark } from "@/components/brand/logo";
import { useOpenVotes } from "@/components/governance/open-votes";
import { useIdentity } from "@/components/identity";
import { PAGE_ACTIONS_SLOT, PAGE_INFO_SLOT } from "@/components/page-header";
import { THEME_OPTIONS, useTheme } from "@/components/theme";
import { Tooltip } from "@/components/ui/tooltip";
import { trackEvent } from "@/lib/analytics";
import { cn } from "@/lib/cn";
import { shortAddress } from "@/lib/format";
import { usePortfolio, useSubgraphHealth } from "@/lib/hooks/queries";
import { usePortfolioAccounts } from "@/lib/hooks/watchlist";
import { getCompromisedOrchestrator } from "@/lib/orchestrators/compromised";

import { Breadcrumbs } from "./breadcrumbs";
import { CommandSearch } from "./command-search";
import { ConnectedPill } from "./connected-pill";
import { NAV } from "./nav";
import { SidebarRoundClock } from "./round-clock";
import { WalletButton } from "./wallet-button";

/**
 * Portfolio is only the portfolio itself. An account page, even one of your
 * wallets, is somewhere else, so Portfolio stays clickable to get back.
 */
function isActive(href: string, pathname: string) {
  if (href === "/") return pathname === "/";
  return pathname.startsWith(href);
}

function NavList({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  const openVotes = useOpenVotes().votes.length;
  return (
    <nav aria-label="Primary">
      <ul className="flex flex-col gap-0.5">
        {NAV.map(({ href, label, icon: Icon }) => {
          const active = isActive(href, pathname);
          return (
            <li key={href}>
              <Link
                href={href}
                onClick={() => {
                  if (href === "/orchestrators") {
                    trackEvent("orchestrators_nav_clicked");
                  }
                  onNavigate?.();
                }}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "group flex h-8 items-center gap-2.5 rounded-sm px-2 text-ui-body transition-colors outline-none focus-visible:ring-1 focus-visible:ring-green-bright/40",
                  // Labels in the text colour, icons quieter; the current page
                  // adds a background and medium weight.
                  active
                    ? "bg-active font-medium text-foreground"
                    : "text-foreground/85 hover:bg-hover hover:text-foreground"
                )}
              >
                <Icon
                  className={cn(
                    "size-4 transition-colors",
                    active
                      ? "text-foreground"
                      : "text-subtle-foreground group-hover:text-foreground"
                  )}
                  strokeWidth={1.75}
                />
                {label}
                {href === "/governance" && openVotes > 0 && (
                  <span className="ml-auto inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-green-subtle px-1 text-[11px] font-medium text-green-bright tabular-nums">
                    {openVotes}
                    <span className="sr-only">
                      {" "}
                      open {openVotes === 1 ? "vote" : "votes"}
                    </span>
                  </span>
                )}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

function ThemeSwitch() {
  const { preference, setPreference } = useTheme();
  return (
    <div
      role="group"
      aria-label="Appearance"
      className="inline-flex rounded-full bg-hover p-0.5"
    >
      {THEME_OPTIONS.map(({ value, label, icon: Icon }) => (
        <Tooltip key={value} content={label}>
          <button
            type="button"
            aria-label={`${label} appearance`}
            aria-pressed={preference === value}
            onClick={() => setPreference(value)}
            className={cn(
              "inline-flex size-6 cursor-pointer items-center justify-center rounded-full transition-colors",
              preference === value
                ? "bg-secondary text-foreground light:bg-card light:shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            <Icon className="size-3.5" />
          </button>
        </Tooltip>
      ))}
    </div>
  );
}

function SearchTrigger({ onOpen }: { onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex h-8 w-full cursor-pointer items-center gap-2 rounded-sm border border-hairline bg-foreground/[0.03] px-2 text-ui-body text-muted-foreground transition-colors hover:border-foreground/25 hover:text-foreground light:bg-card"
    >
      <Search className="size-3.5" />
      <span className="flex-1 text-left">Search</span>
      <kbd className="rounded-[4px] border border-hairline px-1 font-sans text-[10px] leading-4 text-subtle-foreground">
        ⌘K
      </kbd>
    </button>
  );
}

function ExternalLink({
  href,
  icon,
  children,
}: {
  href: string;
  icon: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="flex h-7 items-center gap-2.5 rounded-sm px-2 text-ui-caption text-subtle-foreground transition-colors hover:bg-hover hover:text-foreground [&>svg:first-child]:size-3.5"
    >
      {icon}
      {children}
      <ArrowUpRight className="ml-auto size-3 opacity-60" />
    </a>
  );
}

function SidebarBody({
  onSearch,
  onNavigate,
}: {
  onSearch: () => void;
  onNavigate?: () => void;
}) {
  return (
    <div className="flex h-full flex-col">
      <div className="flex h-14 shrink-0 items-center px-4">
        <Link
          href="/"
          onClick={onNavigate}
          aria-label="Livepeer Explorer home"
          className="flex items-center gap-2.5 rounded-sm outline-none"
        >
          <LivepeerWordmark className="h-[14px] w-auto text-foreground" />
          <ExplorerBadge />
        </Link>
      </div>

      <div className="flex flex-col gap-4 px-3 pt-1">
        <SearchTrigger onOpen={onSearch} />
        <NavList onNavigate={onNavigate} />
      </div>

      <div className="flex-1" />

      <div className="flex flex-col gap-0.5 px-3 pb-3">
        <ExternalLink
          href="https://docs.livepeer.org/network/tutorials/delegate-your-first-lpt"
          icon={<BookOpen />}
        >
          Delegation guide
        </ExternalLink>
        <ExternalLink href="https://livepeer.org" icon={<Globe />}>
          Livepeer.org
        </ExternalLink>
        {/* Live status, set apart from the links above. */}
        <div className="mt-2">
          <SidebarRoundClock />
        </div>
        {/* A footer for what's yours, your wallet and display preference,
            under a line inset to the column's width: the sidebar has no
            right edge for a full-width line to meet. */}
        <div className="mt-3 flex flex-col gap-3 border-t border-hairline pt-3">
          <WalletButton />
          <div className="flex items-center justify-between px-1">
            <span className="text-ui-caption text-subtle-foreground">
              Appearance
            </span>
            <ThemeSwitch />
          </div>
        </div>
      </div>
    </div>
  );
}

/** Shown while the subgraph trails the chain, so stale figures aren't trusted. */
function StaleDataBanner() {
  const { data } = useSubgraphHealth();
  if (!data?.degraded) return null;
  return (
    <div
      role="status"
      className="border-b border-hairline bg-warm-subtle px-4 py-2 text-center text-ui-caption text-warm sm:px-6"
    >
      Network data is delayed
      {data.lagMinutes != null && <> by about {data.lagMinutes} minutes</>}: the
      subgraph is catching up with the chain, so recent activity and figures may
      be out of date.
    </div>
  );
}

/**
 * On every page while a portfolio wallet is delegated to an orchestrator
 * whose keys were compromised, leading to where the move to its new
 * orchestrator is: that orchestrator's page, or the named wallet's own.
 */
function CompromisedDelegateBanner() {
  const pathname = usePathname();
  const { accounts } = usePortfolioAccounts();
  const addresses = useMemo(() => accounts.map((a) => a.address), [accounts]);
  const { data } = usePortfolio(addresses);
  // The query keeps the last portfolio while the next one loads, and after
  // the last wallet is removed, so only wallets still in it count.
  const affected = data?.accounts.find(
    (a) =>
      addresses.includes(a.id) &&
      a.pendingStake > 0n &&
      a.delegate !== a.id &&
      getCompromisedOrchestrator(a.delegate)
  );
  const entry = getCompromisedOrchestrator(affected?.delegate);
  const { name } = useIdentity(entry?.address ?? null);
  // With several wallets in the portfolio, say which one this is about.
  const wallet =
    accounts.length > 1
      ? accounts.find((a) => a.address === affected?.id)
      : undefined;
  const { name: walletName } = useIdentity(wallet?.address ?? null);
  // A named wallet's own page has the move for that wallet; the
  // orchestrator's page would offer it for the connected one instead.
  const href = wallet
    ? `/accounts/${wallet.address}`
    : entry
    ? `/orchestrators/${entry.address}`
    : "";
  // Its own page says so already, at length.
  if (!entry || pathname === href) return null;
  return (
    <Link
      href={href}
      role="alert"
      className="flex items-center justify-center gap-2 border-b border-hairline bg-destructive/15 px-4 py-2 text-center text-ui-caption text-destructive transition-colors hover:bg-destructive/20 sm:px-6"
    >
      <ShieldAlert className="size-3.5 shrink-0" />
      <span>
        {wallet
          ? `${
              wallet.label ?? walletName ?? shortAddress(wallet.address)
            } is delegated to `
          : "Your orchestrator "}
        {name ?? entry.name ?? shortAddress(entry.address)}
        {wallet ? ", which has been compromised. " : " has been compromised. "}
        <span className="font-medium underline underline-offset-4">
          {wallet ? "Move its stake" : "Move your stake"}
        </span>
      </span>
    </Link>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const [searchOpen, setSearchOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const pathname = usePathname();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearchOpen((o) => !o);
      } else if (
        e.key === "/" &&
        !(e.target instanceof HTMLInputElement) &&
        !(e.target instanceof HTMLTextAreaElement)
      ) {
        e.preventDefault();
        setSearchOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const openVotes = useOpenVotes().votes.length;

  // Close the mobile drawer on navigation.
  useEffect(() => setDrawerOpen(false), [pathname]);

  return (
    <div className="flex min-h-screen">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[200] focus:rounded-sm focus:bg-primary focus:px-3 focus:py-2 focus:text-primary-foreground"
      >
        Skip to content
      </a>

      {/*
        Fixed, not sticky: wallet modals lock scrolling with overflow:hidden
        on <body>, which makes body the sticky container and pins these to
        the top of the page instead of the screen.
      */}
      <aside className="app-sidebar fixed inset-y-0 left-0 z-30 hidden w-[244px] border-r border-hairline bg-background lg:block">
        <SidebarBody onSearch={() => setSearchOpen(true)} />
      </aside>

      <div className="flex min-w-0 flex-1 flex-col pt-14 lg:pt-0 lg:pl-[244px]">
        {/* Mobile / tablet top bar */}
        <header className="fixed inset-x-0 top-0 z-40 flex h-14 items-center gap-2 border-b border-hairline bg-background/80 px-4 backdrop-blur-md lg:hidden">
          <button
            type="button"
            aria-label={
              openVotes > 0
                ? `Open navigation, ${openVotes} open ${
                    openVotes === 1 ? "vote" : "votes"
                  }`
                : "Open navigation"
            }
            onClick={() => setDrawerOpen(true)}
            className="relative -ml-2 inline-flex size-9 cursor-pointer items-center justify-center rounded-sm text-foreground hover:bg-hover"
          >
            <MenuIcon className="size-5" />
            {openVotes > 0 && (
              <span className="absolute top-1.5 right-1.5 size-2 rounded-full bg-green-bright ring-2 ring-background" />
            )}
          </button>
          <Link
            href="/"
            aria-label="Livepeer Explorer home"
            className="flex items-center gap-2 outline-none"
          >
            <LivepeerWordmark className="h-[13px] w-auto text-foreground" />
            <ExplorerBadge />
          </Link>
          <div className="flex-1" />
          <button
            type="button"
            aria-label="Search"
            onClick={() => setSearchOpen(true)}
            className="inline-flex size-9 cursor-pointer items-center justify-center rounded-sm text-muted-foreground hover:bg-hover hover:text-foreground"
          >
            <Search className="size-[18px]" />
          </button>
          <WalletButton compact />
        </header>

        {/* On desktop, the content sits in one rounded panel
            inset from the sidebar's background (see .app-frame in globals.css). */}
        <div aria-hidden="true" className="app-frame" />
        <main id="main" className="app-main min-w-0 flex-1">
          {/* Desktop header, Linear-style: where you are on the left, who
              you'd sign as on the right. Level with the sidebar's logo, and
              padded like Page so both ends line up with the content. Pinned
              to the panel's top edge (8px down) as the page scrolls under
              it, translucent with a blur so the content shows faintly as
              it passes; the panel frame sits above it, so its corners stay
              round. */}
          <header className="sticky top-2 z-20 hidden h-14 border-b border-hairline bg-(--panel)/80 backdrop-blur-md lg:block">
            <div className="mx-auto flex h-full w-full max-w-[1200px] items-center justify-between gap-4 px-4 sm:px-6 min-[1360px]:px-10">
              <div className="flex min-w-0 items-center gap-1">
                <Breadcrumbs />
                <span id={PAGE_INFO_SLOT} className="contents" />
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {/* The page's own buttons, then a hairline, then your wallet. */}
                <div
                  id={PAGE_ACTIONS_SLOT}
                  className="flex items-center gap-2 after:mx-1 after:h-5 after:w-px after:bg-hairline empty:hidden"
                />
                <ConnectedPill />
              </div>
            </div>
          </header>
          <CompromisedDelegateBanner />
          <StaleDataBanner />
          {children}
        </main>
      </div>

      <DialogPrimitive.Root open={drawerOpen} onOpenChange={setDrawerOpen}>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Backdrop className="fixed inset-0 z-50 bg-overlay transition-opacity duration-200 ease-out data-starting-style:opacity-0 data-ending-style:opacity-0 lg:hidden" />
          <DialogPrimitive.Popup className="fixed inset-y-0 left-0 z-50 w-[284px] max-w-[85vw] border-r border-hairline bg-background outline-none transition-transform duration-300 ease-(--ease-out) data-starting-style:-translate-x-full data-ending-style:-translate-x-full lg:hidden">
            <DialogPrimitive.Title className="sr-only">
              Navigation
            </DialogPrimitive.Title>
            <DialogPrimitive.Close
              aria-label="Close navigation"
              className="absolute top-3 right-3 z-10 inline-flex size-8 cursor-pointer items-center justify-center rounded-sm text-muted-foreground hover:bg-hover hover:text-foreground"
            >
              <X className="size-4" />
            </DialogPrimitive.Close>
            <SidebarBody
              onNavigate={() => setDrawerOpen(false)}
              onSearch={() => {
                setDrawerOpen(false);
                setSearchOpen(true);
              }}
            />
          </DialogPrimitive.Popup>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>

      <CommandSearch open={searchOpen} onOpenChange={setSearchOpen} />
    </div>
  );
}
