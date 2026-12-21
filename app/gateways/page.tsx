"use client";

import { Search } from "lucide-react";
import { useMemo, useState } from "react";

import {
  formatLastDay,
  formatRunway,
  GatewayName,
  RUNWAY_HINT,
  WeeklyTrend,
} from "@/components/gateways/shared";
import {
  EmptyState,
  ErrorNotice,
  Kpi,
  KpiStrip,
  Page,
  PageHeader,
} from "@/components/page";
import { Input, Skeleton } from "@/components/ui/misc";
import {
  PINNED_RANK_CELL,
  RankAvatarLink,
  ScrollTable,
} from "@/components/ui/scroll-table";
import { SortHeader } from "@/components/ui/sort-header";
import { Tooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/cn";
import { formatETH } from "@/lib/format";
import { useGateways } from "@/lib/hooks/queries";
import { depositRunway, type Gateway } from "@/lib/subgraph/gateways";

type SortKey = "fees90" | "fees30" | "deposit" | "reserve" | "total" | "last";

const SORTS: Record<SortKey, (g: Gateway) => number> = {
  fees90: (g) => g.ninetyDayVolumeETH,
  fees30: (g) => g.thirtyDayVolumeETH,
  deposit: (g) => g.deposit,
  reserve: (g) => g.reserve,
  total: (g) => g.totalVolumeETH,
  last: (g) => g.lastActiveDay,
};

function Runway({ g }: { g: Gateway }) {
  const days = depositRunway(g);
  if (days == null) return null;
  return (
    <div
      className={cn(
        "text-ui-caption tabular-nums",
        days < 14 ? "text-warm" : "text-subtle-foreground"
      )}
    >
      {formatRunway(days)}
    </div>
  );
}

function GatewayKpis({ data }: { data?: Gateway[] }) {
  const stats = useMemo(() => {
    if (!data) return null;
    const paying = data.filter((g) => g.ninetyDayVolumeETH > 0);
    const fees90 = paying.reduce((s, g) => s + g.ninetyDayVolumeETH, 0);
    const top3 = [...paying]
      .sort((a, b) => b.ninetyDayVolumeETH - a.ninetyDayVolumeETH)
      .slice(0, 3)
      .reduce((s, g) => s + g.ninetyDayVolumeETH, 0);
    return {
      paying: paying.length,
      listed: data.length,
      fees30: data.reduce((s, g) => s + g.thirtyDayVolumeETH, 0),
      fees90,
      deposits: data.reduce((s, g) => s + g.deposit, 0),
      reserves: data.reduce((s, g) => s + g.reserve, 0),
      top3Share: fees90 > 0 ? top3 / fees90 : 0,
    };
  }, [data]);
  return (
    <KpiStrip className="mb-8">
      <Kpi
        label="Paying gateways"
        loading={!stats}
        value={stats && stats.paying}
        sub="Paid fees in the last 90 days"
      />
      <Kpi
        label="Fees · 30 days"
        loading={!stats}
        value={stats && formatETH(stats.fees30)}
        sub={stats ? `${formatETH(stats.fees90)} over 90 days` : undefined}
      />
      <Kpi
        label="Held in deposits"
        loading={!stats}
        value={stats && formatETH(stats.deposits)}
        sub={stats ? `+ ${formatETH(stats.reserves)} in reserves` : undefined}
      />
      <Kpi
        label={
          <Tooltip content="How much of the last 90 days' fees came from the three largest gateways. The higher it is, the more orchestrator fees depend on a few gateways.">
            <span className="cursor-help underline decoration-dotted decoration-foreground/30 underline-offset-4">
              Top 3 share
            </span>
          </Tooltip>
        }
        loading={!stats}
        value={stats && `${(stats.top3Share * 100).toFixed(0)}%`}
        sub="Of 90-day fees"
      />
    </KpiStrip>
  );
}

export default function GatewaysPage() {
  const { data, error, isLoading, refetch } = useGateways();
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<SortKey>("fees90");
  const [dir, setDir] = useState<"asc" | "desc">("desc");

  const rows = useMemo(() => {
    if (!data) return [];
    const q = query.trim().toLowerCase();
    const ranked = [...data]
      .sort((a, b) => b.ninetyDayVolumeETH - a.ninetyDayVolumeETH)
      .map((g, i) => ({ g, rank: i + 1 }));
    return ranked
      .filter(({ g }) => !q || g.id.includes(q))
      .sort((a, b) => {
        const d = SORTS[sort](a.g) - SORTS[sort](b.g);
        return dir === "desc" ? -d : d;
      });
  }, [data, query, sort, dir]);

  const onSort = (k: SortKey) => {
    if (k === sort) setDir(dir === "desc" ? "asc" : "desc");
    else {
      setSort(k);
      setDir("desc");
    }
  };

  const header = { sort, dir, onSort };

  const headRow = (
    <tr className="border-b border-hairline text-ui-caption">
      <th aria-label="Rank" className={PINNED_RANK_CELL} />
      <th className="px-3 py-2.5 pl-2.5 font-normal text-muted-foreground md:sticky md:left-0 md:z-10 md:bg-surface md:pl-4">
        Gateway
      </th>
      <SortHeader
        label="Fees · 90d"
        k="fees90"
        {...header}
        hint="ETH paid to orchestrators over the last 90 days. The line shows it week by week."
      />
      <SortHeader label="Fees · 30d" k="fees30" {...header} />
      <SortHeader
        label="Deposit"
        k="deposit"
        {...header}
        hint={`Funds that pay for winning tickets. ${RUNWAY_HINT}`}
      />
      <SortHeader
        label="Reserve"
        k="reserve"
        {...header}
        hint="Backs the gateway's tickets if its deposit runs out, so orchestrators still get paid."
      />
      <SortHeader label="All-time fees" k="total" {...header} />
      <SortHeader label="Last paid" k="last" {...header} className="pr-4" />
    </tr>
  );

  return (
    <Page>
      <PageHeader
        title="Gateways"
        description="Gateways send video and AI jobs to orchestrators and pay for them in ETH through probabilistic tickets. They're where the network's fees come from, which orchestrators share with their delegators."
      />

      <GatewayKpis data={data} />

      <div className="mb-4 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div className="relative w-full md:max-w-xs">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter by address"
            aria-label="Filter gateways by address"
            className="h-8 pl-8"
          />
        </div>
        <p className="text-ui-caption text-muted-foreground">
          Gateways with fees in the last 90 days or started in the last year
        </p>
      </div>

      {error ? (
        <ErrorNotice error={error} onRetry={() => refetch()} />
      ) : (
        <>
          {/* One table at every size. A phone gets every column and
              scrolls sideways under a pinned rank and avatar. */}
          <ScrollTable
            tableClassName="w-full text-left text-ui-body md:min-w-[900px]"
            head={headRow}
            after={
              !isLoading &&
              rows.length === 0 && (
                <EmptyState
                  title="No gateways match"
                  description="Try a different address."
                />
              )
            }
          >
            <tbody>
              {isLoading &&
                Array.from({ length: 10 }).map((_, i) => (
                  <tr
                    key={i}
                    className="h-14 border-b border-hairline last:border-0"
                  >
                    <td className="px-4 py-2" colSpan={8}>
                      <div className="flex items-center gap-3">
                        <Skeleton className="size-7 rounded-full" />
                        <Skeleton className="h-3.5 w-40" />
                        <Skeleton className="ml-auto h-3.5 w-1/2" />
                      </div>
                    </td>
                  </tr>
                ))}
              {rows.map(({ g, rank }) => {
                const idle = g.ninetyDayVolumeETH <= 0;
                return (
                  <tr
                    key={g.id}
                    className="h-14 group border-b border-hairline transition-colors last:border-0 hover:bg-hover/60"
                  >
                    <td className={cn(PINNED_RANK_CELL, "py-2 pr-2 pl-1")}>
                      <RankAvatarLink
                        address={g.id}
                        href={`/gateways/${g.id}`}
                        rank={rank}
                      />
                    </td>
                    <td className="px-3 py-2 pl-2.5 md:sticky md:left-0 md:z-10 md:bg-surface md:pl-1 md:group-hover:bg-[color-mix(in_oklch,var(--surface),var(--foreground)_2.5%)]">
                      <GatewayName id={g.id} rank={rank} copy split />
                    </td>
                    <td className="px-3 py-2 text-right">
                      <div className="flex items-center justify-end gap-3">
                        {/* Not on a phone, where it pushed the figure itself off
                              the screen. The gateway's page charts it. */}
                        {!idle && (
                          <span className="max-md:hidden">
                            <WeeklyTrend days={g.days} />
                          </span>
                        )}
                        <span className="text-ui-body whitespace-nowrap tabular-nums">
                          {idle ? "—" : formatETH(g.ninetyDayVolumeETH)}
                        </span>
                      </div>
                    </td>
                    <td className="px-3 py-2 text-right text-ui-body whitespace-nowrap text-muted-foreground tabular-nums">
                      {g.thirtyDayVolumeETH > 0
                        ? formatETH(g.thirtyDayVolumeETH)
                        : "—"}
                    </td>
                    <td className="px-3 py-2 text-right">
                      <div className="text-ui-body whitespace-nowrap tabular-nums">
                        {formatETH(g.deposit)}
                      </div>
                      <Runway g={g} />
                    </td>
                    <td className="px-3 py-2 text-right text-ui-body whitespace-nowrap tabular-nums">
                      {formatETH(g.reserve)}
                    </td>
                    <td className="px-3 py-2 text-right text-ui-body whitespace-nowrap text-muted-foreground tabular-nums">
                      {formatETH(g.totalVolumeETH)}
                    </td>
                    <td className="px-3 py-2 pr-4 text-right text-[13px] whitespace-nowrap text-muted-foreground">
                      {formatLastDay(g.lastActiveDay)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </ScrollTable>
        </>
      )}
    </Page>
  );
}
