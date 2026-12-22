"use client";

import {
  keepPreviousData,
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { type Config, useConfig } from "wagmi";
import { getBlockNumber } from "wagmi/actions";

import { L2_CHAIN } from "@/lib/config";
import { calculateParticipation } from "@/lib/governance/participation";
import { pricesAt } from "@/lib/prices/client";
import { fetchThirdPartyBonders } from "@/lib/subgraph/authorizations";
import {
  fetchGateway,
  fetchGatewayPayouts,
  fetchGateways,
} from "@/lib/subgraph/gateways";
import {
  type FeedFilter,
  fetchAccountEvents,
  fetchAddressEvents,
  fetchDays,
  fetchEvents,
  fetchFeedPage,
  fetchFeedSince,
  fetchGatewayEvents,
  fetchGovernance,
  fetchGovernanceHistory,
  fetchHasSetRates,
  fetchMintedSince,
  fetchNextActiveSet,
  fetchOrchestrator,
  fetchOrchestrators,
  fetchOrchestratorUpdates,
  fetchProtocol,
  fetchRewardProgress,
  fetchRoundStart,
  fetchTransactionEvents,
} from "@/lib/subgraph/network";
import { type Cursor, FIRST_CURSOR } from "@/lib/subgraph/paging";
import { fetchPortfolio } from "@/lib/subgraph/portfolio";
import {
  fetchElectorate,
  fetchPollVotes,
  fetchProposalVotes,
  fetchRoundAtBlock,
} from "@/lib/subgraph/votes";
import type { TreasuryState } from "@/lib/treasury-model";

const MINUTE = 60_000;

export function useProtocol() {
  return useQuery({
    queryKey: ["protocol"],
    queryFn: fetchProtocol,
    staleTime: MINUTE,
    refetchInterval: MINUTE,
  });
}

export function usePortfolio(addresses: string[]) {
  const key = [...addresses].map((a) => a.toLowerCase()).sort();
  return useQuery({
    queryKey: ["portfolio", key],
    queryFn: () => fetchPortfolio(key),
    enabled: key.length > 0,
    staleTime: 5 * MINUTE,
    placeholderData: keepPreviousData,
  });
}

/** The latest block, or nothing if the node doesn't say soon. */
const headBlock = (config: Config) =>
  Promise.race([
    getBlockNumber(config, { chainId: L2_CHAIN.id }).catch(() => undefined),
    new Promise<undefined>((r) => setTimeout(r, 4_000, undefined)),
  ]);

/** The wallets `address` lets transfer stake into it. */
export function useThirdPartyBonders(address: string | null | undefined) {
  const account = address?.toLowerCase();
  const config = useConfig();
  return useQuery({
    queryKey: ["third-party-bonders", account],
    queryFn: async () =>
      fetchThirdPartyBonders(account!, await headBlock(config)),
    enabled: Boolean(account),
    // Short: it decides whether a menu offers the list at all, and it
    // changes from other wallets and other tabs.
    staleTime: MINUTE / 2,
  });
}

/**
 * The same, for a menu that only offers the list once there's something in
 * it: opening the menu asks again when there isn't, since the menu is all
 * there is to notice an authorization made somewhere else.
 */
export function useThirdPartyBondersMenu(address: string | null | undefined) {
  const { data, refetch } = useThirdPartyBonders(address);
  const hasBonders = Boolean(data?.length);
  const onOpenChange = (open: boolean) => {
    if (open && address && !hasBonders) refetch({ cancelRefetch: false });
  };
  return { hasBonders, onOpenChange };
}

export function useOrchestrators() {
  const { data: protocol } = useProtocol();
  return useQuery({
    queryKey: ["orchestrators", protocol?.currentRound],
    queryFn: () => fetchOrchestrators(protocol!),
    enabled: Boolean(protocol),
    staleTime: 5 * MINUTE,
  });
}

/** The active set as it stands for the next round; see the query. */
export function useNextActiveSet() {
  const { data: protocol } = useProtocol();
  const round = protocol?.currentRound;
  return useQuery({
    // Under "orchestrators", so it's read again whenever they are.
    queryKey: ["orchestrators", "next", round],
    queryFn: () => fetchNextActiveSet(round!),
    enabled: round != null,
    staleTime: MINUTE,
    // The stake it takes moves as others delegate.
    refetchInterval: MINUTE,
  });
}

export const hasSetRatesKey = (id: string | undefined) => [
  "orchestrators",
  "has-set-rates",
  id?.toLowerCase(),
];

/** Whether `id` has ever set its rates, zeros included. */
export function useHasSetRates(id: string | undefined, enabled = true) {
  const queryClient = useQueryClient();
  const queryKey = hasSetRatesKey(id);
  return useQuery({
    queryKey,
    // Once true it stays true, even while the subgraph is behind a change
    // that was just confirmed.
    // Checked after reading: it can be confirmed meanwhile.
    queryFn: async () => {
      const set = await fetchHasSetRates(id!);
      return set || queryClient.getQueryData(queryKey) === true;
    },
    enabled: Boolean(id) && enabled,
    staleTime: MINUTE,
  });
}

export function useOrchestrator(id: string) {
  const { data: protocol } = useProtocol();
  return useQuery({
    queryKey: ["orchestrator", id.toLowerCase(), protocol?.currentRound],
    queryFn: () => fetchOrchestrator(id, protocol!),
    enabled: Boolean(protocol),
    staleTime: 5 * MINUTE,
  });
}

export function useGateways({ enabled = true }: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: ["gateways"],
    queryFn: () => fetchGateways(),
    enabled,
    staleTime: 10 * MINUTE,
  });
}

/** One gateway; resolves to null for an address that has never funded one. */
export function useGateway(id: string | null | undefined) {
  return useQuery({
    queryKey: ["gateway", id?.toLowerCase()],
    queryFn: () => fetchGateway(id!),
    enabled: Boolean(id),
    staleTime: 5 * MINUTE,
  });
}

/** Who a gateway paid over the last 90 days. */
export function useGatewayPayouts(id: string | undefined) {
  return useQuery({
    queryKey: ["gateway-payouts", id?.toLowerCase()],
    queryFn: () =>
      fetchGatewayPayouts(id!, Math.floor(Date.now() / 1000) - 90 * 86400),
    enabled: Boolean(id),
    staleTime: 10 * MINUTE,
  });
}

export function useGatewayEvents(id: string | undefined, first = 50) {
  return useQuery({
    queryKey: ["gateway-events", id?.toLowerCase(), first],
    queryFn: () => fetchGatewayEvents(id!, first),
    enabled: Boolean(id),
    staleTime: MINUTE,
  });
}

/** The last `first` days, or all of them. */
export function useDays(first?: number) {
  return useQuery({
    queryKey: ["days", first ?? "all"],
    queryFn: () => fetchDays(first),
    staleTime: 30 * MINUTE,
  });
}

/** LPT minted over the last `days` days, counted from the start of today. */
export function useMintedSince(days: number) {
  // Read the clock once, at mount, and key by day: one request a day.
  const [today] = useState(() => Math.floor(Date.now() / 86_400_000) * 86_400);
  const since = today - days * 86_400;
  return useQuery({
    queryKey: ["minted-since", since],
    queryFn: () => fetchMintedSince(since),
    staleTime: 30 * MINUTE,
  });
}

/** Protocol-wide events, polled often enough to feel live. */
export function useEvents(first = 100) {
  return useQuery({
    queryKey: ["events", first],
    queryFn: () => fetchEvents(first),
    staleTime: 10_000,
    refetchInterval: 15_000,
  });
}

/** Who has called reward in the current round so far. */
export function useRewardProgress(round: number | undefined) {
  return useQuery({
    queryKey: ["reward-progress", round],
    queryFn: () => fetchRewardProgress(round!),
    enabled: round != null,
    staleTime: 10_000,
    refetchInterval: 30_000,
  });
}

/**
 * The protocol feed for a filter: pages of older events on request, plus a
 * live head polling for anything newer than the first page. The head only
 * ever asks for newer events, so pages already loaded never shift.
 */
export function useFeed(filter: FeedFilter, enabled = true) {
  const queryClient = useQueryClient();
  const pages = useInfiniteQuery({
    queryKey: ["feed", filter],
    queryFn: ({ pageParam }) => fetchFeedPage(filter, pageParam),
    initialPageParam: FIRST_CURSOR as Cursor,
    getNextPageParam: (last) => last.next,
    enabled,
    staleTime: Infinity,
  });
  const base = pages.data?.pages[0]?.events[0]?.timestamp;
  const head = useQuery({
    queryKey: ["feed-since", filter, base],
    queryFn: () => fetchFeedSince(filter, base!),
    enabled: enabled && base != null,
    refetchInterval: 15_000,
  });

  // A head this long has probably missed some: start again from the top.
  useEffect(() => {
    if ((head.data?.length ?? 0) >= 100)
      queryClient.resetQueries({ queryKey: ["feed", filter] });
  }, [head.data, filter, queryClient]);

  const events = useMemo(() => {
    const seen = new Set<string>();
    return [
      ...(head.data ?? []),
      ...(pages.data?.pages ?? []).flatMap((p) => p.events),
    ]
      .filter((e) => (seen.has(e.id) ? false : (seen.add(e.id), true)))
      .sort((a, b) => b.timestamp - a.timestamp);
  }, [head.data, pages.data]);

  return {
    events: pages.data ? events : undefined,
    isLoading: pages.isLoading,
    error: pages.error ?? head.error,
    refetch: pages.refetch,
    updatedAt: Math.max(head.dataUpdatedAt, pages.dataUpdatedAt),
    hasMore: pages.hasNextPage,
    loadingMore: pages.isFetchingNextPage,
    loadMore: () => pages.fetchNextPage(),
  };
}

/**
 * Everything involving an address, newest first, a page at a time. The
 * filter is part of the query, so filtered results reach back through all
 * of the address's history, not just what's loaded.
 */
export function useAddressEvents(
  address: string | null,
  filter: FeedFilter = "all"
) {
  return useInfiniteQuery({
    queryKey: ["address-events", address?.toLowerCase(), filter],
    queryFn: ({ pageParam }) => fetchAddressEvents(address!, filter, pageParam),
    initialPageParam: FIRST_CURSOR as Cursor,
    getNextPageParam: (last) => last.next,
    enabled: Boolean(address),
    staleTime: MINUTE,
  });
}

export function useTransactionEvents(hash: string | null) {
  return useQuery({
    queryKey: ["transaction-events", hash?.toLowerCase()],
    queryFn: () => fetchTransactionEvents(hash!),
    enabled: Boolean(hash),
    staleTime: 5 * MINUTE,
  });
}

export function useAccountEvents(ids: string[], first = 50) {
  const key = [...ids].map((a) => a.toLowerCase()).sort();
  return useQuery({
    queryKey: ["account-events", key, first],
    queryFn: () => fetchAccountEvents(key, first),
    enabled: key.length > 0,
    staleTime: MINUTE,
  });
}

export function useOrchestratorUpdates(ids: string[], sinceTs: number) {
  const key = [...new Set(ids.map((a) => a.toLowerCase()))].sort();
  return useQuery({
    queryKey: ["orchestrator-updates", key, Math.floor(sinceTs / 3600)],
    queryFn: () => fetchOrchestratorUpdates(key, sinceTs),
    enabled: key.length > 0,
    staleTime: 10 * MINUTE,
  });
}

/**
 * An orchestrator's treasury participation: of the proposals that opened
 * while it was active, how many it voted on.
 */
export function useGovernanceParticipation(
  orchestrator: string | null | undefined,
  currentRound: number | undefined
) {
  const id = orchestrator?.toLowerCase();
  return useQuery({
    queryKey: ["governance-participation", id, currentRound],
    queryFn: async () =>
      calculateParticipation(
        await fetchGovernanceHistory(id!),
        String(currentRound)
      ),
    enabled: Boolean(id && currentRound != null),
    staleTime: 10 * MINUTE,
  });
}

export function useGovernance({ enabled = true }: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: ["governance"],
    queryFn: fetchGovernance,
    enabled,
    staleTime: 5 * MINUTE,
    // The nav count stays mounted: pick up votes that open during a visit.
    refetchInterval: 5 * MINUTE,
  });
}

export function usePollVotes(poll: string | undefined) {
  return useQuery({
    queryKey: ["votes", "poll", poll],
    queryFn: () => fetchPollVotes(poll!),
    enabled: Boolean(poll),
    staleTime: MINUTE,
  });
}

export function useProposalVotes(proposal: string | undefined) {
  return useQuery({
    queryKey: ["votes", "proposal", proposal],
    queryFn: () => fetchProposalVotes(proposal!),
    enabled: Boolean(proposal),
    staleTime: MINUTE,
  });
}

/**
 * The active set and stake a vote is measured against: a past round's
 * (by round, or by the L1 block a poll ended at), or null when no snapshot
 * applies or the round has no pools indexed.
 */
export function useElectorate(at: { round?: number; block?: number } | null) {
  return useQuery({
    queryKey: ["electorate", at?.round ?? null, at?.block ?? null],
    queryFn: async () => {
      const round =
        at?.round ??
        (at?.block != null ? await fetchRoundAtBlock(at.block) : null);
      return round != null ? fetchElectorate(round) : null;
    },
    enabled: at != null,
    staleTime: 60 * MINUTE,
  });
}

/**
 * LPT's USD price when a treasury proposal was submitted: during the round
 * before its snapshot round (the governor's voting delay is one round),
 * priced at that round's midpoint since the exact moment isn't indexed.
 * Non-critical, like usePrices.
 */
export function useLptPriceWhenProposed(
  voteStart: number | undefined,
  roundSeconds: number | undefined
) {
  const round = voteStart != null ? voteStart - 1 : undefined;
  return useQuery({
    queryKey: ["lpt-price-when-proposed", round, roundSeconds],
    enabled: round != null && roundSeconds != null,
    staleTime: Infinity,
    retry: 1,
    queryFn: async () => {
      const start = await fetchRoundStart(round!);
      if (start == null) return null;
      const at = Math.round(start + roundSeconds! / 2);
      const res = await fetch(`/api/prices/history?times=${at}`);
      if (!res.ok) return null;
      const json = (await res.json()) as { lpt?: (number | null)[] };
      return json.lpt?.[0] ?? null;
    },
  });
}

/**
 * LPT and ETH in USD at each of `times` (unix seconds), for charting value
 * over time. Only fetched while `enabled`: a long history takes a few
 * requests the first time it's priced.
 */
export function usePriceHistory(times: number[], enabled = true) {
  const first = times[0];
  const last = times[times.length - 1];
  return useQuery({
    queryKey: ["price-history", times.length, first, last],
    enabled: enabled && times.length > 0,
    staleTime: 5 * MINUTE,
    retry: 1,
    queryFn: () => pricesAt(times),
  });
}

/** LPT and ETH in USD. Non-critical: every caller renders without it. */
export function usePrices() {
  return useQuery({
    queryKey: ["prices"],
    queryFn: async () => {
      const res = await fetch(
        "https://api.coingecko.com/api/v3/simple/price?ids=livepeer,ethereum&vs_currencies=usd&include_24hr_change=true"
      );
      if (!res.ok) throw new Error("price unavailable");
      const json = await res.json();
      return {
        lpt: json?.livepeer?.usd as number | undefined,
        lptChange24h: json?.livepeer?.usd_24h_change as number | undefined,
        eth: json?.ethereum?.usd as number | undefined,
      };
    },
    staleTime: 5 * MINUTE,
    retry: 1,
  });
}

/** The treasury's balance, ceiling, cut and history, from the server. */
export function useTreasury() {
  return useQuery({
    queryKey: ["treasury"],
    queryFn: async (): Promise<TreasuryState> => {
      const res = await fetch("/api/treasury");
      if (!res.ok) throw new Error("Treasury data is unavailable right now.");
      return res.json();
    },
    staleTime: 10 * MINUTE,
  });
}

/**
 * Whether the subgraph is far enough behind the chain that figures may be
 * stale, from the shared server-side check.
 */
export function useSubgraphHealth() {
  return useQuery({
    queryKey: ["subgraph-health"],
    queryFn: async (): Promise<{
      degraded: boolean;
      lagMinutes: number | null;
    }> => {
      const res = await fetch("/api/subgraph-health");
      if (!res.ok) return { degraded: false, lagMinutes: null };
      return res.json();
    },
    staleTime: MINUTE,
    refetchInterval: MINUTE,
  });
}
