"use client";

import { ArrowRightLeft, ArrowUp, Info, Search, X } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Fragment, Suspense, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { isAddress } from "viem";
import { useAccount, useReadContracts } from "wagmi";

import {
  Avatar,
  CopyButton,
  useEnsNames,
  useIdentity,
} from "@/components/identity";
import { CompromisedBadge } from "@/components/orchestrators/compromised";
import { EmptyState, ErrorNotice, Page, PageHeader } from "@/components/page";
import { PAGE_ACTIONS_SLOT, useSlot } from "@/components/page-header";
import { useStaking } from "@/components/staking/staking";
import { Button } from "@/components/ui/button";
import { Input, Segmented, Skeleton } from "@/components/ui/misc";
import {
  PINNED_RANK_CELL,
  RankAvatarLink,
  ScrollTable,
} from "@/components/ui/scroll-table";
import { SortHeader } from "@/components/ui/sort-header";
import { Tooltip } from "@/components/ui/tooltip";
import { bondingManager } from "@/lib/abis/BondingManager";
import { trackEvent } from "@/lib/analytics";
import { cn } from "@/lib/cn";
import { L2_CHAIN, PROTOCOL_CONTRACTS } from "@/lib/config";
import { formatETH, formatLPT, formatNumber, shortAddress } from "@/lib/format";
import {
  useHasSetRates,
  useOrchestrators,
  usePrices,
  useProtocol,
} from "@/lib/hooks/queries";
import { getCompromisedOrchestrator } from "@/lib/orchestrators/compromised";
import {
  countedFeeShare,
  expectedApr,
  feeApr,
  feeShareRaised,
  MIN_HISTORY,
  rankByYield,
} from "@/lib/orchestrators/ranking";
import { hasRates } from "@/lib/orchestrators/setup";
import { TERMS } from "@/lib/orchestrators/terms";
import { searchRank } from "@/lib/search";
import type { Orchestrator } from "@/lib/subgraph/network";

type SortKey =
  | "stake"
  | "apr"
  | "calls"
  | "rewardCut"
  | "feeShare"
  | "fees"
  | "delegators";

const RELIABLE_HINT =
  "Reliable orchestrators called reward in every completed round they were active over the last 30 (30/30 in Reward calls). A missed call means its delegators earn no inflation rewards that round. It doesn't measure how well it handles video or AI work, or the fees it earns.";

/** A filter option with how many orchestrators it shows. */
function Counted({ label, n }: { label: string; n: number | undefined }) {
  return (
    <>
      {label}
      {n != null && (
        <span className="ml-1.5 text-ui-caption text-muted-foreground tabular-nums">
          {n}
        </span>
      )}
    </>
  );
}

/** An orchestrator with its fee yield, once prices are in. */
type Listed = Orchestrator & { feeApr: number | null };

const SORTS: Record<SortKey, (o: Listed) => number> = {
  stake: (o) => o.totalStake,
  apr: (o) => expectedApr(o) ?? -1,
  calls: (o) => (o.rewardWindow ? o.rewardCalls / o.rewardWindow : 0),
  rewardCut: (o) => o.rewardCut,
  feeShare: (o) => o.feeShare,
  fees: (o) => o.thirtyDayVolumeETH,
  delegators: (o) => o.delegatorCount,
};

function NameCell({
  o,
  rank,
  copy = false,
}: {
  o: Orchestrator;
  rank: number | null;
  /** A copy button for the address, revealed on hover, within the width. */
  copy?: boolean;
}) {
  const { name, avatar } = useIdentity(o.id);
  const compromised = Boolean(getCompromisedOrchestrator(o.id));
  return (
    // The cell takes whatever width the visible columns leave (--rest is
    // their combined width), so the name is only cut short when there's no
    // room; the copy button fits inside that width, not beside it. On a
    // phone the table scrolls sideways instead: the rank and avatar are in
    // a pinned cell of their own (RankAvatarLink), and the name, held narrow,
    // scrolls away with the figures.
    <span
      className={cn(
        "group/copy flex max-w-[6.5rem] md:max-w-[clamp(10.5rem,calc(100cqw_-_var(--rest)),16rem)] min-w-0 items-center gap-1 [--rest:455px] @min-[726px]:[--rest:545px] @min-[816px]:[--rest:635px] @min-[906px]:[--rest:709px]",
        // In the table the Compromised badge sits beside the name, so the
        // cell is wider by the badge: the name keeps the room it had.
        compromised &&
          "md:max-w-[clamp(17rem,calc(100cqw_-_var(--rest)),22.5rem)]"
      )}
    >
      <Link
        href={`/orchestrators/${o.id}`}
        // Fills the cell, so anywhere but the copy button opens the page.
        className="flex min-w-0 flex-1 items-center gap-2 outline-none"
      >
        <span className="w-5 shrink-0 text-right text-ui-caption text-subtle-foreground tabular-nums max-md:hidden">
          {rank}
        </span>
        <Avatar
          address={o.id}
          src={avatar}
          size={28}
          className="max-md:hidden"
        />
        <span className="flex min-w-0 flex-col">
          <span className="truncate text-ui-body text-foreground group-hover:underline group-hover:decoration-foreground/30 group-hover:underline-offset-4">
            {name ?? (
              <span className="font-mono text-[13px]">
                {shortAddress(o.id)}
              </span>
            )}
          </span>
          {name && (
            <span className="font-mono text-ui-caption text-subtle-foreground">
              {shortAddress(o.id)}
            </span>
          )}
          {/* On a phone, under the name, where there's room. */}
          <CompromisedBadge address={o.id} className="mt-1 md:hidden" />
        </span>
      </Link>
      <CompromisedBadge address={o.id} className="hidden md:inline-flex" />
      {/* Not on a phone: it's always shown on touch, and would take a
          quarter of the name's width. The orchestrator's page has it. */}
      {copy && (
        <span className="contents max-md:hidden">
          <CopyButton value={o.id} reveal />
        </span>
      )}
    </span>
  );
}

function CallsMeter({ calls, window }: { calls: number; window: number }) {
  const missed = window - calls;
  return (
    <Tooltip
      content={
        missed === 0
          ? `Called reward every round (${window}/${window})`
          : `Missed ${missed} of the last ${window} reward calls`
      }
    >
      {/* The count alone: a bar beside it said the same thing twice. */}
      <span
        className={cn(
          "cursor-default text-ui-body tabular-nums",
          missed > 2 && "text-warm"
        )}
      >
        {calls}/{window}
      </span>
    </Tooltip>
  );
}

const pct = (n: number) => `${n.toFixed(n % 1 ? 1 : 0)}%`;

/** Days since a timestamp, for "raised 6 days ago". */
const daysAgo = (ts: number) => {
  const d = Math.floor((Date.now() / 1000 - ts) / 86400);
  return d <= 0 ? "today" : d === 1 ? "yesterday" : `${d} days ago`;
};

/** The cut, marked when it went up during the window. */
function CutValue({ o }: { o: Orchestrator }) {
  if (o.cutRaisedFrom == null) return <>{pct(o.rewardCut)}</>;
  return (
    <Tooltip
      content={`Raised from ${pct(o.cutRaisedFrom)} ${daysAgo(
        o.rewardCutUpdateTimestamp
      )}. Its realised APR was earned at the lower cut, so it's ranked on what the new cut pays.`}
    >
      <span className="inline-flex cursor-default items-center gap-0.5 text-warm">
        <ArrowUp className="size-3" aria-label="Raised" />
        {pct(o.rewardCut)}
      </span>
    </Tooltip>
  );
}

/** The stake the APR hover turns into tokens a year. */
const ESTIMATE_LPT = 1000;

/**
 * Realised rewards plus fees, with the split and a yearly estimate on
 * hover, and what a new delegator can expect when a raised cut makes that
 * lower.
 */
function AprValue({ o }: { o: Listed }) {
  if (o.realizedApr == null) return <>—</>;
  const fees = o.feeApr ?? 0;
  const raised = o.feeApr != null && feeShareRaised(o);
  const total = o.realizedApr + fees;
  const expected = expectedApr(o);
  const lower = expected != null && expected < total - 0.05 ? expected : null;
  return (
    <>
      <Tooltip
        content={
          <span className="flex flex-col gap-1">
            <span>
              Rewards {o.realizedApr.toFixed(1)}%, paid over the last 30 rounds.
            </span>
            {o.feeApr != null ? (
              <span>
                Fees {o.feeApr.toFixed(1)}%, from the last 90 days at{" "}
                {raised ? "the" : "a"} {pct(countedFeeShare(o))} fee share
                {raised && " they were paid at"}, valued at today&apos;s ETH/LPT
                price.
              </span>
            ) : (
              <span>Fees aren&apos;t counted: prices are unavailable.</span>
            )}
            {raised && (
              <span>
                Fee share now {pct(o.feeShare)}, last changed{" "}
                {daysAgo(o.feeShareUpdateTimestamp)}. It counts as fees are paid
                at it.
              </span>
            )}
            {o.selfPaidFees90 > 0 && (
              <span>
                Leaves out {formatETH(o.selfPaidFees90)} it paid itself as a
                gateway.
              </span>
            )}
            {/* What it means in tokens, at the rate it's ranked on. */}
            {(expected ?? total) > 0 && (
              <span className="font-medium">
                About +
                {formatNumber(ESTIMATE_LPT * ((expected ?? total) / 100), {
                  decimals: 0,
                })}{" "}
                LPT a year on {ESTIMATE_LPT.toLocaleString()} LPT.
              </span>
            )}
          </span>
        }
      >
        <span className="cursor-default">{total.toFixed(1)}%</span>
      </Tooltip>
      {lower != null && (
        // Wraps on a phone, so the note doesn't make the first column twice
        // as wide as its figures.
        <div className="font-sans text-ui-caption text-warm max-md:whitespace-normal">
          ~{lower.toFixed(1)}% at new cut
        </div>
      )}
    </>
  );
}

/**
 * Keeps a group's heading within the visible width of the table (its
 * container) when the table is wider and scrolls sideways.
 */
const HEADING_IN_VIEW = "sticky left-4 w-[calc(100cqw_-_2rem)]";

type Row = {
  o: Listed;
  rank: number | null;
  /** The group it opens under the yield sort, apart from the ranked ones. */
  group?: "fresh" | "compromised";
};

function OrchestratorTable() {
  const params = useSearchParams();
  const router = useRouter();
  const moving = params.get("move") === "1";
  // The wallet a portfolio card sent you from, so delegating acts for it
  // rather than whichever wallet happens to be connected.
  const fromAccount = params.get("account");
  const account =
    fromAccount && isAddress(fromAccount)
      ? fromAccount.toLowerCase()
      : undefined;
  // The query waits for the protocol, and reports isLoading: false while it
  // does, so "not loaded yet" is isPending, on the server too. A failed
  // protocol read is this page's error as well, not an endless skeleton.
  const {
    data: raw,
    error: listError,
    isPending,
    refetch,
  } = useOrchestrators();
  const {
    data: protocol,
    error: protocolError,
    refetch: refetchProtocol,
  } = useProtocol();
  const error = listError ?? protocolError;
  const { data: prices } = usePrices();
  const lptPerEth = prices?.eth && prices?.lpt ? prices.eth / prices.lpt : null;
  const data = useMemo(
    (): Listed[] | undefined =>
      raw?.map((o) => ({
        ...o,
        feeApr: lptPerEth ? feeApr(o, lptPerEth) : null,
      })),
    [raw, lptPerEth]
  );
  const { open } = useStaking();
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<SortKey>("apr");
  const [dir, setDir] = useState<"asc" | "desc">("desc");
  const [filter, setFilter] = useState<"all" | "reliable">("all");
  const ids = useMemo(() => (data ?? []).map((o) => o.id), [data]);
  // The rows resolve these names anyway; the filter reads the same cache.
  const names = useEnsNames(ids, true);

  const rows = useMemo((): Row[] => {
    if (!data) return [];
    const q = query.trim().toLowerCase();
    let ordered: Row[];
    if (sort === "apr") {
      // By yield, with orchestrators too new to judge in a group of their
      // own. Compromised ones go last, unranked: this order is where to
      // stake, and nothing can be delegated to them. Other sorts are plain
      // facts, so there they keep their place.
      const { ranked, fresh, aside } = rankByYield(data, (o) =>
        Boolean(getCompromisedOrchestrator(o.id))
      );
      if (dir === "asc") ranked.reverse();
      ordered = [
        ...ranked.map((o, i) => ({ o, rank: i + 1 })),
        ...fresh.map((o) => ({ o, rank: null, group: "fresh" as const })),
        ...aside.map((o) => ({ o, rank: null, group: "compromised" as const })),
      ];
    } else {
      ordered = [...data]
        .sort((a, b) => {
          const d = SORTS[sort](a) - SORTS[sort](b);
          return dir === "desc" ? -d : d;
        })
        .map((o, i) => ({ o, rank: i + 1 }));
    }
    // Filter after numbering, so a row keeps its place when you search.
    return ordered
      .filter(({ o }) => searchRank(o.id, names.get(o.id), q) != null)
      .filter(({ o }) => filter === "all" || o.rewardCalls >= o.rewardWindow);
  }, [data, query, sort, dir, filter, names]);
  const firstFresh = rows.findIndex((r) => r.group === "fresh");
  const firstCompromised = rows.findIndex((r) => r.group === "compromised");
  const reliableCount = data?.filter(
    (o) => o.rewardCalls >= o.rewardWindow
  ).length;

  const onSort = (k: SortKey) => {
    if (k === sort) setDir(dir === "desc" ? "asc" : "desc");
    else {
      setSort(k);
      setDir(k === "rewardCut" ? "asc" : "desc");
    }
  };

  const totalStake = protocol?.totalActiveStake;
  // The Delegate column's pin (see the header).
  const pinned =
    "sticky right-0 z-10 bg-surface shadow-[-1px_0_0_var(--hairline)]";
  const pinnedHover =
    "group-hover:bg-[color-mix(in_oklch,var(--surface),var(--foreground)_2.5%)]";
  const pinAction = moving
    ? pinned
    : "md:sticky md:right-0 md:z-10 md:bg-surface md:shadow-[-1px_0_0_var(--hairline)]";
  const pinActionHover = moving
    ? pinnedHover
    : "md:group-hover:bg-[color-mix(in_oklch,var(--surface),var(--foreground)_2.5%)]";

  const headRow = (
    <tr className="border-b border-hairline text-ui-caption">
      {/* A phone pins the rank and avatar only: pinning the name
                      too took half the screen from the figures. */}
      <th aria-label="Rank" className={PINNED_RANK_CELL} />
      <th className="px-1.5 py-2.5 pl-2.5 font-normal text-muted-foreground md:sticky md:left-0 md:z-10 md:bg-surface md:pl-4">
        Orchestrator
      </th>
      <SortHeader
        className="px-1.5"
        label="Est. APR"
        k="apr"
        sort={sort}
        dir={dir}
        onSort={onSort}
        hint={`${TERMS.estApr} Hover a figure for the split.`}
      />
      <SortHeader
        className="px-1.5"
        label="Reward calls"
        k="calls"
        sort={sort}
        dir={dir}
        onSort={onSort}
        hint={TERMS.rewardCalls}
      />
      <SortHeader
        className="px-1.5"
        label="Reward cut"
        k="rewardCut"
        sort={sort}
        dir={dir}
        onSort={onSort}
        hint={TERMS.rewardCut}
      />
      <SortHeader
        className="px-1.5"
        label="Fee share"
        k="feeShare"
        sort={sort}
        dir={dir}
        onSort={onSort}
        hint={TERMS.feeShare}
      />
      <SortHeader
        className="hidden max-md:table-cell @min-[816px]:table-cell px-1.5"
        label="30d fees"
        k="fees"
        sort={sort}
        dir={dir}
        onSort={onSort}
      />
      <SortHeader
        className="hidden max-md:table-cell @min-[726px]:table-cell px-1.5"
        label="Total stake"
        k="stake"
        sort={sort}
        dir={dir}
        onSort={onSort}
      />
      <SortHeader
        className="hidden max-md:table-cell @min-[906px]:table-cell px-1.5"
        label="Delegators"
        k="delegators"
        sort={sort}
        dir={dir}
        onSort={onSort}
      />
      {/* Pinned like the name, so the action stays in view however
                      far the table scrolls. On a phone two pinned columns
                      would leave the figures no room, so it's the last
                      column, unless you're here to pick where to move. */}
      <th className={cn("px-1.5 py-2.5", pinAction)} aria-label="Actions" />
    </tr>
  );

  return (
    <>
      {moving && (
        <div className="mb-6 flex items-center gap-3 rounded-md border border-hairline bg-surface px-4 py-3">
          <ArrowRightLeft className="size-4 text-muted-foreground" />
          <p className="flex-1 text-ui-body text-muted-foreground">
            Choose the orchestrator to switch to. Your full stake moves in one
            transaction.
          </p>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Cancel switch"
            onClick={() => router.replace("/orchestrators")}
          >
            <X />
          </Button>
        </div>
      )}

      <div className="mb-4 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div className="relative w-full md:max-w-xs">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter by name or address"
            aria-label="Filter orchestrators by ENS name or address"
            className="h-8 pl-8"
          />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Segmented
            label="Filter"
            value={filter}
            onChange={setFilter}
            options={[
              {
                value: "all",
                label: <Counted label="All active" n={data?.length} />,
              },
              {
                value: "reliable",
                label: <Counted label="Reliable only" n={reliableCount} />,
              },
            ]}
          />
          <Tooltip content={RELIABLE_HINT}>
            <button
              type="button"
              aria-label="What does Reliable mean?"
              className="-ml-1.5 inline-flex size-7 cursor-help items-center justify-center rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-1 focus-visible:ring-green-bright/40"
            >
              <Info className="size-3.5" />
            </button>
          </Tooltip>
        </div>
      </div>

      {error ? (
        <ErrorNotice
          error={error}
          onRetry={() => (protocolError ? refetchProtocol() : refetch())}
        />
      ) : (
        <>
          {/* From a tablet up, columns appear as the table has room for them
              (it measures itself, not the screen), most useful first, so
              nothing sits out of sight behind a sideways scroll. Each
              threshold leaves room for a typical name beside the columns it
              adds. A phone can't fit even the first few, so there the table
              has every column and scrolls sideways under a pinned rank and
              avatar, with the yield first. */}
          <ScrollTable
            className="@container"
            tableClassName="w-full text-left text-ui-body"
            head={headRow}
            // Not while the action is pinned to the right edge.
            fade={!moving}
            after={
              !isPending &&
              rows.length === 0 && (
                <EmptyState
                  title="No orchestrators match"
                  description="Try a different name or address, or clear the filter."
                />
              )
            }
          >
            <tbody>
              {isPending &&
                Array.from({ length: 10 }).map((_, i) => (
                  <tr
                    key={i}
                    className="h-14 border-b border-hairline last:border-0"
                  >
                    <td className="px-4 py-2" colSpan={10}>
                      <div className="flex items-center gap-3">
                        <Skeleton className="size-7 rounded-full" />
                        <Skeleton className="h-3.5 w-40" />
                        <Skeleton className="ml-auto h-3.5 w-1/2" />
                      </div>
                    </td>
                  </tr>
                ))}
              {rows.map(({ o, rank }, i) => {
                const share = totalStake
                  ? (o.totalStake / totalStake) * 100
                  : null;
                return (
                  <Fragment key={o.id}>
                    {i === firstFresh && (
                      <tr className="border-b border-hairline">
                        <td colSpan={10} className="px-4 py-3">
                          <FreshHeading className={HEADING_IN_VIEW} />
                        </td>
                      </tr>
                    )}
                    {i === firstCompromised && (
                      <tr className="border-b border-hairline">
                        <td colSpan={10} className="px-4 py-3">
                          <CompromisedHeading className={HEADING_IN_VIEW} />
                        </td>
                      </tr>
                    )}
                    <tr className="h-14 group border-b border-hairline transition-colors last:border-0 hover:bg-hover/60">
                      <td className={cn(PINNED_RANK_CELL, "py-2 pr-2 pl-1")}>
                        <RankAvatarLink
                          address={o.id}
                          href={`/orchestrators/${o.id}`}
                          rank={rank}
                        />
                      </td>
                      <td className="px-1.5 py-2 pl-2.5 md:sticky md:left-0 md:z-10 md:bg-surface md:pl-1 md:group-hover:bg-[color-mix(in_oklch,var(--surface),var(--foreground)_2.5%)]">
                        <NameCell o={o} rank={rank} copy />
                      </td>
                      <td className="px-1.5 py-2 text-right text-ui-body whitespace-nowrap tabular-nums">
                        <AprValue o={o} />
                      </td>
                      <td className="px-1.5 py-2 text-right">
                        <CallsMeter
                          calls={o.rewardCalls}
                          window={o.rewardWindow}
                        />
                      </td>
                      <td className="px-1.5 py-2 text-right text-ui-body whitespace-nowrap tabular-nums">
                        <CutValue o={o} />
                      </td>
                      <td className="px-1.5 py-2 text-right text-ui-body whitespace-nowrap tabular-nums">
                        {o.feeShare.toFixed(o.feeShare % 1 ? 1 : 0)}%
                      </td>
                      <td className="hidden max-md:table-cell @min-[816px]:table-cell px-1.5 py-2 text-right text-ui-body whitespace-nowrap text-muted-foreground tabular-nums">
                        {o.thirtyDayVolumeETH > 0
                          ? formatETH(o.thirtyDayVolumeETH)
                          : "—"}
                      </td>
                      <td className="hidden max-md:table-cell @min-[726px]:table-cell px-1.5 py-2 text-right">
                        <div className="text-ui-body whitespace-nowrap tabular-nums">
                          {formatLPT(o.totalStake, { compact: true })}
                        </div>
                        {share != null && (
                          <div className="text-ui-caption text-subtle-foreground tabular-nums">
                            {share.toFixed(2)}%
                          </div>
                        )}
                      </td>
                      <td className="hidden max-md:table-cell @min-[906px]:table-cell px-1.5 py-2 text-right text-ui-body whitespace-nowrap text-muted-foreground tabular-nums">
                        {o.delegatorCount >= 1000
                          ? "1,000+"
                          : o.delegatorCount.toLocaleString()}
                      </td>
                      <td
                        className={cn(
                          "px-1.5 py-2 pr-2 text-right max-md:pr-3",
                          pinAction,
                          pinActionHover
                        )}
                      >
                        {/* Always shown: on hover alone it never appeared
                              on a touch screen. */}
                        <Button
                          size="xs"
                          disabled={Boolean(getCompromisedOrchestrator(o.id))}
                          onClick={() =>
                            open({ kind: "delegate", to: o.id, account })
                          }
                        >
                          {moving ? (
                            <>
                              {/* Short on a phone, where the pinned column
                                  would otherwise cover the APR. */}
                              <span className="md:hidden">Switch</span>
                              <span className="max-md:hidden">Switch here</span>
                            </>
                          ) : (
                            "Delegate"
                          )}
                        </Button>
                      </td>
                    </tr>
                  </Fragment>
                );
              })}
            </tbody>
          </ScrollTable>
        </>
      )}
      {data && (
        <p className="mt-3 text-ui-caption text-subtle-foreground">
          Ranked by what delegators earned: rewards over the last 30 rounds,
          adjusted down where an orchestrator has since raised its reward cut,
          plus fees over the last 90 days at the fee share they were paid at and
          today&apos;s ETH/LPT price. Near-ties go to the smaller orchestrator.
          Past yield doesn&apos;t guarantee future yield.
        </p>
      )}
    </>
  );
}

/** Heads the orchestrators too new to rank. */
function FreshHeading({ className }: { className?: string }) {
  return (
    <div className={cn("flex flex-col gap-0.5", className)}>
      <span className="text-ui-caption text-foreground">
        New, not ranked yet
      </span>
      <span className="text-ui-caption text-muted-foreground">
        In the active set for fewer than {MIN_HISTORY} of the last 30 rounds,
        too few to judge what they pay.
      </span>
    </div>
  );
}

function CompromisedHeading({ className }: { className?: string }) {
  return (
    <div className={cn("flex flex-col gap-0.5", className)}>
      <span className="text-ui-caption text-foreground">
        Compromised, not ranked
      </span>
      <span className="text-ui-caption text-muted-foreground">
        Their keys were compromised, so the Explorer no longer offers delegating
        to them.
      </span>
    </div>
  );
}

/**
 * Whether to offer setting one up: not to a wallet that already has. One that
 * staked to itself but never set its rates still sees it, to finish.
 */
function useOffersSetup() {
  const { address } = useAccount();
  const onBm = {
    address: PROTOCOL_CONTRACTS.BondingManager,
    abi: bondingManager,
    chainId: L2_CHAIN.id,
  } as const;
  const { data, isError } = useReadContracts({
    allowFailure: false,
    contracts: [
      { ...onBm, functionName: "isRegisteredTranscoder", args: [address!] },
      { ...onBm, functionName: "getTranscoder", args: [address!] },
    ],
    query: { enabled: Boolean(address) },
  });
  const [registered, info] = data ?? [];
  const rated =
    info && hasRates({ cut: Number(info[1]), share: Number(info[2]) });
  // Zeros can be chosen or never set; only a past change tells which.
  const setBefore = useHasSetRates(address, Boolean(registered && !rated));
  if (!address || isError) return true;
  // Nothing until it's known, so it never shows and then goes.
  if (!data) return false;
  if (!registered) return true;
  // If that can't be read, offer it: someone partway needs a way back in.
  return !rated && (setBefore.isError || setBefore.data === false);
}

export default function OrchestratorsPage() {
  const { data } = useOrchestrators();
  const { open } = useStaking();
  const offersSetup = useOffersSetup();
  const actionsSlot = useSlot(PAGE_ACTIONS_SLOT);
  const becomeOne = () => open({ kind: "becomeOrchestrator" });
  useEffect(() => trackEvent("orchestrators_page_viewed"), []);
  return (
    <Page>
      <PageHeader
        title="Orchestrators"
        description={
          data
            ? `${data.length} orchestrators in the active set, ranked by what each actually paid its delegators.`
            : "The active set, ranked by what each orchestrator actually paid its delegators."
        }
      />
      {/* In the header on desktop. On smaller screens it's a line under the
          list instead, so it doesn't push down what most people came for. */}
      {offersSetup &&
        actionsSlot &&
        createPortal(
          <Button size="sm" className="max-lg:hidden" onClick={becomeOne}>
            Become an orchestrator
          </Button>,
          actionsSlot
        )}
      <Suspense fallback={<Skeleton className="h-[480px] w-full rounded-md" />}>
        <OrchestratorTable />
      </Suspense>
      {offersSetup && (
        <p className="mt-6 text-ui-body lg:hidden">
          <button
            type="button"
            onClick={becomeOne}
            className="cursor-pointer font-medium text-foreground underline-offset-2 hover:underline"
          >
            Become an orchestrator
          </button>
        </p>
      )}
    </Page>
  );
}
