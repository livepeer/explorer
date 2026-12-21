"use client";

import { AlertTriangle, ArrowDown, ArrowRight } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo } from "react";

import { ActivityList } from "@/components/activity-list";
import { useIdentity } from "@/components/identity";
import { FromEthereumCard } from "@/components/migration/leftovers";
import { useL1Leftovers } from "@/components/migration/migrate";
import {
  ErrorNotice,
  Kpi,
  KpiStrip,
  Section,
  SectionHeader,
} from "@/components/page";
import { useNow } from "@/components/shell/round-clock";
import { useStaking } from "@/components/staking/staking";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/misc";
import { Tooltip } from "@/components/ui/tooltip";
import { trackEventOnce } from "@/lib/analytics";
import { usePendingDeposits } from "@/lib/bridge/pending";
import { useBridgeWithdrawals } from "@/lib/bridge/withdrawals";
import { cn } from "@/lib/cn";
import {
  formatETH,
  formatLPT,
  formatNumber,
  formatUSD,
  fromWei,
  shortAddress,
} from "@/lib/format";
import {
  useAccountEvents,
  useOrchestrators,
  useOrchestratorUpdates,
  usePortfolio,
  usePrices,
  useProtocol,
} from "@/lib/hooks/queries";
import { useSafeProposals } from "@/lib/hooks/safe";
import type { PortfolioAccount } from "@/lib/hooks/watchlist";
import { useMigrationClaim } from "@/lib/migration/claim";
import { hasLeftovers } from "@/lib/migration/l1";
import { getCompromisedOrchestrator } from "@/lib/orchestrators/compromised";
import {
  annualize,
  annualizeFees,
  averageRoundSeconds,
  projectEarnings,
  sumSince,
  trailingCommission,
  trailingFeeRate,
  trailingRoundRate,
} from "@/lib/portfolio/compute";
import { flowsByRound } from "@/lib/portfolio/value";

import { useBridgeInsights } from "./bridge-insights";
import { IdleLptAction, useIdleLpt } from "./delegate";
import { ExportEarnings } from "./export-earnings";
import { PortfolioHero } from "./hero";
import { AccountHeadline, type HeadlineSlots } from "./position-header";
import { DUST_ETH, LPT_DUST, type Position, Positions } from "./positions";
import { safeInsights } from "./safe-insights";
import {
  type Insight,
  insightOrchestrator,
  Insights,
  PendingWithdrawals,
  Projections,
} from "./side-panels";
import { OpenVotes, useVoteInsights } from "./vote-insights";
import { WithdrawFees } from "./withdraw-fees";

/** A wallet as the portfolio calls it: its label, ENS name or address. */
function WalletName({ account }: { account: PortfolioAccount }) {
  const { name } = useIdentity(account.address);
  return <>{account.label ?? name ?? shortAddress(account.address)}</>;
}

/** "3 wallets", or "2 delegations · 3 wallets" when some have none. */
function delegationCount(delegations: number, wallets: number) {
  const w = `${wallets} wallet${wallets === 1 ? "" : "s"}`;
  if (delegations === wallets) return w;
  return `${delegations} delegation${delegations === 1 ? "" : "s"} · ${w}`;
}

export function PortfolioView({
  accounts,
  canManage,
  showScope = true,
  header,
}: {
  accounts: PortfolioAccount[];
  canManage: (address: string) => boolean;
  /** The portfolio page (all your wallets), rather than one account's. */
  showScope?: boolean;
  /** The page's own header, leading the main column (so a rail beside it
   *  starts level with it). */
  header?: React.ReactNode;
}) {
  const addresses = useMemo(() => accounts.map((a) => a.address), [accounts]);
  // Every account given: the portfolio is all your wallets, and one wallet
  // has its own page (the sidebar switcher goes to it).
  const scoped = addresses;

  const { data, error, isLoading, refetch } = usePortfolio(addresses);
  // A single wallet's stake still waiting from Ethereum, to claim or
  // migrate (shared with the card that shows it, so no extra requests).
  const { data: migrationClaim } = useMigrationClaim(
    addresses.length === 1 ? addresses[0] : null
  );
  const { data: l1Leftovers } = useL1Leftovers(
    addresses.length === 1 ? addresses[0] : null
  );
  const { data: protocol } = useProtocol();
  const { data: prices } = usePrices();
  const { data: orchestratorList } = useOrchestrators();
  const now = useNow(5000);
  const nowSec = Math.floor(now / 1000);
  const { open } = useStaking();

  // The connected wallet's own delegations: the previous explorer's
  // Delegating tab on your own account.
  const connected = accounts.find((a) => a.connected)?.address;
  useEffect(() => {
    if (connected) trackEventOnce("account_delegating_tab_viewed", connected);
  }, [connected]);

  const orchestrators = useMemo(
    () => new Map((orchestratorList ?? []).map((o) => [o.id, o])),
    [orchestratorList]
  );

  const view = useMemo(() => {
    if (!data) return null;
    const accts = data.accounts.filter((a) => scoped.includes(a.id));
    const series = data.series;
    const stakeWei = accts.reduce((s, a) => s + a.pendingStake, 0n);
    const stake = fromWei(stakeWei);
    const fees = fromWei(accts.reduce((s, a) => s + a.pendingFees, 0n));
    const roundSeconds = averageRoundSeconds(data.rounds);
    const rate = trailingRoundRate(series);
    const apr = annualize(rate, roundSeconds);
    const feeRate = trailingFeeRate(series);
    const commission = trailingCommission(series);
    const since30 = nowSec - 30 * 86400;
    const rewards30 = sumSince(series, "rewards", since30);
    const fees30 = sumSince(series, "fees", since30);
    const share = series.length ? series[series.length - 1].share : null;
    const lastReward =
      [...series].reverse().find((p) => p.rewards > 0)?.rewards ?? 0;

    const positions: Position[] = accounts
      .filter((a) => scoped.includes(a.address))
      .map((account) => {
        const r = accts.find((x) => x.id === account.address);
        const d = data.delegators.find((x) => x.id === account.address);
        const s = r?.series ?? [];
        return {
          account,
          delegate: r?.delegate ?? null,
          stake: r ? fromWei(r.pendingStake) : 0,
          stakeWei: r?.pendingStake ?? 0n,
          fees: r ? fromWei(r.pendingFees) : 0,
          rewards30d: sumSince(s, "rewards", since30),
          delegatorRewards30d:
            sumSince(s, "rewards", since30) -
            sumSince(s, "commission", since30),
          trend: s.slice(-30).map((p) => p.stake),
          active: d?.delegate?.active ?? true,
        };
      })
      .filter((p) => p.stake > 0 || p.fees > 0 || p.delegate)
      .sort((a, b) => b.stake - a.stake);

    const unbonding = data.unbonding.filter((l) => scoped.includes(l.account));
    const flows = flowsByRound(
      accts.map((a) => ({ id: a.id, series: a.series })),
      data.transfers
    );

    return {
      series,
      stake,
      stakeWei,
      commission,
      fees,
      roundSeconds,
      rate,
      apr,
      feeRate,
      rewards30,
      fees30,
      share,
      lastReward,
      positions,
      unbonding,
      flows,
    };
  }, [data, scoped, accounts, nowSec]);

  const delegates = useMemo(
    () => [
      ...new Set(
        (view?.positions ?? [])
          .map((p) => p.delegate)
          .filter(Boolean) as string[]
      ),
    ],
    [view]
  );
  const { data: updates } = useOrchestratorUpdates(
    delegates,
    nowSec - 30 * 86400
  );
  const { data: events, isLoading: eventsLoading } = useAccountEvents(
    scoped,
    12
  );

  const proposals = useSafeProposals(scoped);
  // Addresses you can act for, and the unstaked LPT they hold.
  const manageable = useMemo(
    () => scoped.filter((a) => canManage(a)),
    [scoped, canManage]
  );
  const idle = useIdleLpt(manageable);
  // Any unstaked LPT beyond dust: what "Delegate more" can add. The prompt
  // above uses a higher bar (a balance worth nudging about).
  const free = useIdleLpt(manageable, LPT_DUST);
  const holdings = useMemo(
    () =>
      (view?.positions ?? []).map((p) => ({
        account: p.account.address,
        delegate: p.delegate,
        stake: p.stake,
      })),
    [view]
  );
  const votes = useVoteInsights(holdings, scoped, canManage);
  // Someone else's account (not in your portfolio): its problems are
  // shown as facts about it, not as yours to fix.
  const yours = manageable.length > 0;
  const bridge = useBridgeInsights(scoped, accounts);
  const { data: bridged = [] } = useBridgeWithdrawals(scoped);
  const arriving = usePendingDeposits(scoped);
  const insights = useMemo<Insight[]>(() => {
    if (!view || !data) return [];
    // A compromised orchestrator comes before everything: one row per
    // wallet delegated to it, each with the move to its new orchestrator.
    const out: Insight[] = [];
    // With several wallets, each row says whose stake its button moves.
    const severalWallets = accounts.length > 1;
    for (const p of view.positions) {
      const compromised = getCompromisedOrchestrator(p.delegate);
      // Its operator's own stake isn't a delegation to warn about.
      if (!compromised || p.account.address === compromised.address) continue;
      const to = compromised.newAddress;
      const account = p.account.address;
      out.push({
        id: `compromised-${compromised.address}-${account}`,
        tone: "warning",
        kind: "compromised",
        title: (
          <>
            {insightOrchestrator(compromised.address)} has been compromised. It
            is strongly recommended that you move{" "}
            {severalWallets ? (
              <>
                <WalletName account={p.account} />
                &apos;s
              </>
            ) : (
              "your"
            )}{" "}
            stake.
          </>
        ),
        detail: to
          ? "Your stake is not known to be at risk, but rewards since the compromise may be. Its operator has a new orchestrator; moving takes one transaction."
          : "Your stake is not known to be at risk, but rewards since the compromise may be. Its operator has not announced a new orchestrator yet; you can switch to any other orchestrator.",
        ...(!canManage(account)
          ? { href: `/orchestrators/${compromised.address}` }
          : to
          ? {
              action: (
                <Button
                  size="xs"
                  variant="primary"
                  onClick={() => open({ kind: "delegate", to, account })}
                >
                  Move stake
                </Button>
              ),
            }
          : // Nowhere to send it yet: pick one, still acting for this wallet.
            { href: `/orchestrators?move=1&account=${account}` }),
      });
    }
    // Then actions waiting on a Safe's signers: they're blocked on you.
    out.push(...safeInsights(proposals, accounts));
    // Then a deposit to Arbitrum that's late.
    out.push(...bridge);
    for (const d of delegates) {
      const o = orchestrators.get(d);
      const pos = view.positions.find((p) => p.delegate === d);
      // Already said above, and nothing else about it matters as much.
      if (getCompromisedOrchestrator(d)) continue;
      if (pos && !pos.active) {
        out.push({
          id: `inactive-${d}`,
          tone: "warning",
          kind: "inactive",
          href: `/orchestrators/${d}`,
          title: (
            <>
              {insightOrchestrator(d)} is not in the active set, so{" "}
              {yours ? "your stake" : "stake"} with it isn&apos;t earning.
            </>
          ),
          detail: yours
            ? "Consider switching to an active orchestrator."
            : undefined,
        });
        continue;
      }
      if (o && o.rewardWindow > 0 && o.rewardCalls < o.rewardWindow) {
        const missed = o.rewardWindow - o.rewardCalls;
        // Every wallet delegated to it, each counting its own delegator
        // rewards (commission is tracked apart), so the estimate covers the
        // whole portfolio and doesn't depend on which wallet comes first.
        const rewards30d = view.positions
          .filter((p) => p.delegate === d)
          .reduce((s, p) => s + p.delegatorRewards30d, 0);
        const perRound = o.rewardCalls > 0 ? rewards30d / o.rewardCalls : 0;
        out.push({
          id: `missed-${d}`,
          tone: missed >= 3 ? "warning" : "info",
          kind: "missed",
          href: `/orchestrators/${d}`,
          title: (
            <>
              {insightOrchestrator(d)} missed {missed} of the last{" "}
              {o.rewardWindow} reward calls
            </>
          ),
          detail:
            perRound > 0
              ? `Roughly ${formatLPT(missed * perRound)} of rewards ${
                  yours ? "you" : "this account"
                } didn't receive.`
              : undefined,
        });
      }
    }
    // Most recent cut change per orchestrator in the last 30 days.
    const seen = new Set<string>();
    for (const u of updates ?? []) {
      if (!u.delegate || seen.has(u.delegate)) continue;
      seen.add(u.delegate);
      const prev = (updates ?? []).find(
        (x) => x.delegate === u.delegate && x.timestamp < u.timestamp
      );
      const parts: string[] = [];
      const pct = (v?: number) => `${v?.toFixed(1)}%`;
      if (!prev || prev.rewardCut !== u.rewardCut) {
        parts.push(
          prev
            ? `reward cut ${pct(prev.rewardCut)} → ${pct(u.rewardCut)}`
            : `reward cut to ${pct(u.rewardCut)}`
        );
      }
      if (!prev || prev.feeShare !== u.feeShare) {
        parts.push(
          prev
            ? `fee share ${pct(prev.feeShare)} → ${pct(u.feeShare)}`
            : `fee share to ${pct(u.feeShare)}`
        );
      }
      if (!parts.length) continue;
      const raised = prev && (u.rewardCut ?? 0) > (prev.rewardCut ?? 0);
      out.push({
        id: `cut-${u.id}`,
        tone: raised ? "warning" : "info",
        kind: "cut",
        href: `/orchestrators/${u.delegate}`,
        title: (
          <>
            {insightOrchestrator(u.delegate)}{" "}
            {parts.some((x) => x.includes("→")) ? "changed" : "set"} its{" "}
            {parts.join(" and ")}
          </>
        ),
        detail: new Date(u.timestamp * 1000).toLocaleDateString("en-US", {
          month: "short",
          day: "numeric",
        }),
      });
    }
    // Unlocked stake isn't listed here: the Pending withdrawals card on the
    // same page shows it whenever there's any, with its Withdraw button.
    return out;
  }, [
    view,
    data,
    delegates,
    orchestrators,
    updates,
    proposals,
    accounts,
    bridge,
    yours,
    canManage,
    open,
  ]);

  if (error) return <ErrorNotice error={error} onRetry={() => refetch()} />;

  const loading = isLoading || !view;
  const single = scoped.length === 1;
  const idleAction = view && (
    <IdleLptAction idle={idle} accounts={accounts} positions={view.positions} />
  );
  const lpt = prices?.lpt;
  // Realised APR is rewards plus fees, as on the Orchestrators page: fees
  // valued in LPT at today's prices (left out, and said so, without them).
  const feeApr =
    view && lpt && prices?.eth
      ? annualizeFees(view.feeRate, view.roundSeconds, prices.eth / lpt)
      : null;
  const aprSplit = view && (
    <span className="flex flex-col gap-1">
      <span>
        Rewards {view.apr.toFixed(2)}%, realised over the last 30 rounds and
        compounded to a year.
      </span>
      {feeApr != null ? (
        <span>
          Fees {feeApr.toFixed(2)}%, from the same rounds, valued at
          today&apos;s ETH/LPT price.
        </span>
      ) : (
        <span>Fees aren&apos;t counted: prices are unavailable.</span>
      )}
      <span>Not a promise: inflation, reward calls and cuts all move it.</span>
    </span>
  );
  // Problems costing the delegator rewards, lifted to the top of the page;
  // Safe actions and withdrawals wait in the list below. Votes have their
  // own card at the top. Only on your own wallets: on someone else's,
  // they wait in Needs attention without a banner calling you to act.
  const urgent = yours ? insights.filter((i) => i.tone === "warning") : [];
  // Connected wallets with fees to withdraw, most first.
  const withdrawable =
    view?.positions
      .filter((p) => canManage(p.account.address) && p.fees >= DUST_ETH)
      .sort((a, b) => b.fees - a.fees) ?? [];

  const heroEl = (slots?: HeadlineSlots) => (
    <PortfolioHero
      variant={single ? "page" : "card"}
      label={slots?.label}
      headline={slots?.headline}
      position={slots?.position}
      positionActions={slots?.actions}
      balances={slots?.balances}
      series={view?.series ?? []}
      flows={view?.flows}
      stake={view?.stake ?? 0}
      stakeWei={view?.stakeWei}
      lptPrice={lpt}
      nowSec={nowSec}
      loading={loading}
      actions={
        data && (
          <ExportEarnings
            name={
              showScope
                ? "portfolio"
                : accounts[0]?.label ?? accounts[0]?.address ?? ""
            }
            accounts={data.accounts
              .filter((a) => scoped.includes(a.id))
              .map((a) => ({
                address: a.id,
                label: accounts.find((x) => x.address === a.id)?.label,
                series: a.series,
              }))}
          />
        )
      }
    />
  );
  const insightsEl = insights.length > 0 && (
    <Section id="needs-attention">
      <SectionHeader
        title="Needs attention"
        description={
          yours
            ? "Pending Safe actions, bridge deposits to retry, and your orchestrators' last 30 rounds"
            : "This account's orchestrator over the last 30 rounds"
        }
      />
      <Insights items={insights} />
    </Section>
  );
  const activityEl = (
    <section>
      <SectionHeader
        title="Recent activity"
        action={
          scoped.length === 1 ? (
            <Link
              href={`/activity?q=${scoped[0]}`}
              className="inline-flex items-center gap-1 text-ui-caption text-muted-foreground hover:text-foreground"
            >
              All activity <ArrowRight className="size-3" />
            </Link>
          ) : undefined
        }
      />
      <ActivityList
        events={events}
        loading={eventsLoading}
        emptyText="No staking activity for these accounts yet."
      />
    </section>
  );
  // On one wallet's page, unclaimed fees join unlocked stake here, so
  // everything you can take out of the protocol is in one place (the
  // portfolio shows fees in its tile instead).
  const feeItems =
    single && view
      ? view.positions
          .filter((p) => p.fees >= DUST_ETH)
          .map((p) => ({ account: p.account.address, amount: p.fees }))
      : [];
  // Everything on its way or waiting to be taken: unlocking stake, fees,
  // and LPT crossing the bridge in either direction.
  const withdrawalsEl = view &&
    data &&
    (view.unbonding.length > 0 ||
      feeItems.length > 0 ||
      bridged.length > 0 ||
      arriving.length > 0) && (
      <section>
        {/* Each row says its own amount and status; no summary needed. */}
        <SectionHeader title="Pending" />
        <PendingWithdrawals
          locks={view.unbonding}
          currentRound={data.currentRound}
          roundSeconds={view.roundSeconds}
          canManage={canManage}
          fees={feeItems}
          bridge={bridged}
          deposits={arriving}
          ethPrice={prices?.eth}
          accounts={single ? undefined : accounts}
        />
      </section>
    );

  // One wallet: its balance is its position, so the page reads top to
  // bottom from it (see the layout below).
  if (single) {
    const account = accounts.find((a) => a.address === scoped[0]);
    // An account with nothing delegated still gets a card, to start from.
    const position: Position | undefined =
      view?.positions[0] ??
      (account && {
        account,
        delegate: null,
        stake: 0,
        stakeWei: 0n,
        fees: 0,
        rewards30d: 0,
        delegatorRewards30d: 0,
        trend: [],
        active: false,
      });
    const manage = position ? canManage(position.account.address) : false;
    // Anything on Arbitrum to show: stake now or in its history, stake
    // unlocking or ready to withdraw, fees, or LPT not yet staked. Such a
    // wallet keeps its balance and chart, with what's waiting from Ethereum
    // above them, even when it has nothing delegated right now.
    const hasHistory = (view?.series ?? []).some((p) => p.stake >= LPT_DUST);
    const freeLpt = free.get(scoped[0]);
    const onArbitrum =
      hasHistory ||
      (position?.delegate != null && position.stake >= LPT_DUST) ||
      (position?.fees ?? 0) >= DUST_ETH ||
      (view?.unbonding.length ?? 0) > 0 ||
      (freeLpt ?? 0) >= LPT_DUST;
    // Something waiting from Ethereum while nothing's on Arbitrum yet: that
    // is this wallet's position, so it leads the page.
    const fromEthereumLeads =
      !loading &&
      !onArbitrum &&
      ((migrationClaim?.status === "claimable" &&
        (migrationClaim.stake > 0 || migrationClaim.fees > 0)) ||
        hasLeftovers(l1Leftovers));
    return (
      <div className="flex flex-col">
        {header}
        {/* Everything waiting from before the move to Arbitrum: a claim and
            anything to migrate. Here, unless it's all this wallet has, when
            it's the headline below instead. */}
        {!fromEthereumLeads && (
          <FromEthereumCard accounts={scoped} canManage={canManage} />
        )}
        {urgent.length > 0 && (
          <a
            href="#needs-attention"
            className="mb-5 flex items-center gap-2.5 rounded-md bg-warm-subtle px-3.5 py-2.5 text-ui-caption text-warm transition-colors hover:bg-warm-subtle/80"
          >
            <AlertTriangle className="size-3.5 shrink-0" />
            <span className="min-w-0 flex-1 truncate">
              {urgent[0].title}
              {urgent.length > 1 && ` · and ${urgent.length - 1} more`}
            </span>
            <span className="flex shrink-0 items-center gap-1">
              Review <ArrowDown className="size-3" />
            </span>
          </a>
        )}
        <OpenVotes items={votes} />
        {/* One column, in the order you'd read it: the account, its
            balance and position, its history; then what needs doing and
            what's coming out, only when there's any; then activity. Side by
            side on wide screens when there's both. */}
        <div className="min-w-0 animate-rise">
          {fromEthereumLeads ? (
            // Nothing on Arbitrum yet: what's waiting is the position, not
            // "0 LPT, not delegated", which would contradict it.
            <FromEthereumCard
              accounts={scoped}
              canManage={canManage}
              headline
              className="mb-0"
            />
          ) : (
            <AccountHeadline
              loading={loading}
              position={position}
              canManage={manage}
              freeLpt={freeLpt}
              render={heroEl}
            />
          )}
        </div>
        {(insightsEl || withdrawalsEl) && (
          <div
            className={cn(
              "mt-10 grid grid-cols-1 gap-x-8 gap-y-10",
              insightsEl && withdrawalsEl && "lg:grid-cols-2"
            )}
          >
            {insightsEl && <div className="min-w-0">{insightsEl}</div>}
            {withdrawalsEl && <div className="min-w-0">{withdrawalsEl}</div>}
          </div>
        )}
        {/* While what's waiting is the headline, an empty history says
            nothing: show activity once there is some (after claiming or
            migrating, there is). And only once the account has loaded, so
            what lands above it (withdrawals, needs attention) doesn't push
            it down. */}
        {!loading &&
          !(fromEthereumLeads && !eventsLoading && !events?.length) && (
            <div className="mt-10 min-w-0">{activityEl}</div>
          )}
      </div>
    );
  }

  return (
    <div className="flex flex-col">
      {header}
      {/* Everything waiting from Ethereum, for every wallet, in one card. */}
      <FromEthereumCard accounts={scoped} canManage={canManage} />
      {urgent.length > 0 && (
        <a
          href="#needs-attention"
          className="mb-5 flex items-center gap-2.5 rounded-md bg-warm-subtle px-3.5 py-2.5 text-ui-caption text-warm transition-colors hover:bg-warm-subtle/80"
        >
          <AlertTriangle className="size-3.5 shrink-0" />
          <span className="min-w-0 flex-1 truncate">
            {urgent[0].title}
            {urgent.length > 1 && ` · and ${urgent.length - 1} more`}
          </span>
          <span className="flex shrink-0 items-center gap-1">
            Review <ArrowDown className="size-3" />
          </span>
        </a>
      )}
      <OpenVotes items={votes} />
      <div className="animate-rise">{heroEl()}</div>

      <div className="mt-4 animate-rise [animation-delay:60ms]">
        <KpiStrip>
          <Kpi
            label="Rewards · 30 days"
            loading={loading}
            value={
              !loading && (
                <>
                  +
                  {formatNumber(view!.rewards30, {
                    decimals: view!.rewards30 >= 1000 ? 0 : 2,
                  })}{" "}
                  <span className="text-[15px] text-muted-foreground">LPT</span>
                </>
              )
            }
            sub={
              lpt != null && view ? formatUSD(view.rewards30 * lpt) : undefined
            }
          />
          <Kpi
            label={
              <Tooltip content={aprSplit}>
                <span className="cursor-help underline decoration-dotted decoration-foreground/30 underline-offset-4">
                  Realised APR
                </span>
              </Tooltip>
            }
            loading={loading}
            value={!loading && `${(view!.apr + (feeApr ?? 0)).toFixed(2)}%`}
            sub={
              view && view.commission > 0
                ? "On your own stake, excluding commission"
                : view && protocol
                ? `Inflation ${(protocol.inflation / 1e7).toFixed(
                    4
                  )}% per round`
                : undefined
            }
          />
          <Kpi
            label="Unclaimed fees"
            loading={loading}
            value={!loading && formatETH(view!.fees)}
            sub={
              withdrawable.length ? (
                <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
                  {view && prices?.eth != null && (
                    <span>{formatUSD(view.fees * prices.eth)}</span>
                  )}
                  <WithdrawFees
                    withdrawable={withdrawable}
                    totalFees={view?.fees ?? 0}
                    onWithdraw={(p) =>
                      open({
                        kind: "withdrawFees",
                        amount: p.fees,
                        account: p.account.address,
                      })
                    }
                  />
                </span>
              ) : view && prices?.eth != null ? (
                formatUSD(view.fees * prices.eth)
              ) : view ? (
                `${formatETH(view.fees30)} earned in 30 days`
              ) : undefined
            }
          />
          <Kpi
            label="Network share"
            loading={loading}
            value={
              loading
                ? null
                : view!.share != null
                ? `${view!.share.toFixed(4)}%`
                : "—"
            }
            sub={
              protocol
                ? `of ${formatLPT(protocol.totalActiveStake, {
                    compact: true,
                  })} staked`
                : undefined
            }
          />
        </KpiStrip>
      </div>

      {insightsEl && <div className="mt-10">{insightsEl}</div>}

      <div className="mt-10 grid grid-cols-1 gap-x-6 gap-y-10 xl:grid-cols-[minmax(0,1fr)_320px]">
        <div className="flex min-w-0 flex-col gap-10">
          <section>
            <SectionHeader
              title="Delegations"
              description={
                view
                  ? delegationCount(view.positions.length, scoped.length)
                  : undefined
              }
              action={idleAction}
            />
            {loading ? (
              <Skeleton className="h-40 w-full rounded-md" />
            ) : (
              <Positions
                positions={view!.positions}
                orchestrators={orchestrators}
                total={view!.stake}
                canManage={canManage}
                showAccount
              />
            )}
          </section>
          {activityEl}
        </div>

        <aside className="flex flex-col gap-10">
          {/* Pending first: it only shows when something needs you. */}
          {withdrawalsEl}
          <section>
            <SectionHeader title="Projected earnings" />
            {loading ? (
              <Skeleton className="h-56 w-full rounded-md" />
            ) : (
              <Projections
                apr={view!.apr}
                commissionPerRound={view!.commission}
                lptPrice={lpt}
                rows={[
                  {
                    label: "Day",
                    lpt: projectEarnings(
                      view!.stake,
                      view!.rate,
                      1,
                      view!.roundSeconds,
                      view!.commission
                    ),
                  },
                  {
                    label: "Week",
                    lpt: projectEarnings(
                      view!.stake,
                      view!.rate,
                      7,
                      view!.roundSeconds,
                      view!.commission
                    ),
                  },
                  {
                    label: "Month",
                    lpt: projectEarnings(
                      view!.stake,
                      view!.rate,
                      30,
                      view!.roundSeconds,
                      view!.commission
                    ),
                  },
                  {
                    label: "Year",
                    lpt: projectEarnings(
                      view!.stake,
                      view!.rate,
                      365,
                      view!.roundSeconds,
                      view!.commission
                    ),
                  },
                ]}
              />
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}
