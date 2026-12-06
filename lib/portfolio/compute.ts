/**
 * Portfolio reconstruction from the subgraph's cumulative factors, with the
 * contract's own arithmetic (BondingManager on Arbitrum). Everything is in
 * wei and every division rounds down, as PreciseMathUtils does:
 *
 *   percOf(a, n, d) = a · (n · 10^27 / d) / 10^27
 *
 * A delegator's position is the stake bonded at its last claim and the round
 * of that claim, `start`. Until the next claim, with D the orchestrator it
 * is bonded to and CRF_D / CFF_D that round's *final* factors,
 *
 *   stake[r] = percOf(bonded, CRF_D[r], CRF_D[start])
 *   fees owed by r = percOf(bonded, CFF_D[r] − CFF_D[start], CRF_D[start])
 *
 * which is what pendingStake() and pendingFees() return on-chain. Every
 * bond, unbond, rebond and claim ends with a `DelegatorSnapshot` holding the
 * new bonded amount. Deployments from before claims wrote one are covered
 * too: the missing snapshot is rebuilt from the claim event, which says what
 * the claim added to the bonded stake. See `withClaimSnapshots`.
 *
 * Round r's reward goes to the stake held going into round r (stake bonded
 * during r is not in that round's pool): the growth from stake[r−1] to
 * stake[r] of *that* position. Rewards come from factor growth, never from
 * differences between positions, so principal moves (bond, unbond, and
 * especially transferBond) are never misread as earnings.
 *
 * A claim made in round r before D's reward() call forfeits that reward: the
 * delegator's stake restarts at r, whose final factor already includes it.
 * Any bond, unbond or rebond claims first. The formula alone doesn't show
 * this, so a claim is ordered against the reward call of the orchestrator
 * claimed from (the old one on a switch) by block and log index, since
 * timestamps can tie. Fees credited after a claim in the same round aren't
 * paid either; the claim event says exactly what was.
 *
 * An orchestrator that delegates to itself additionally earns commission
 * (its reward cut, plus rewards on the commission it has staked) which sits
 * outside its bonded stake until claimed. Claiming never forfeits it: a
 * claim bonds whatever is pending, and a reward call later that round simply
 * starts the next balance, mirroring `Transcoder.pendingRewardCommission`.
 */

export const PRECISE = 10n ** 27n;
const PPM = 1_000_000n;

export type PoolPoint = {
  round: number;
  crf: bigint;
  cff: bigint;
  /** Reward minted to the pool this round, in wei. Null if reward wasn't called. */
  rewardTokens: bigint | null;
  rewardCut: bigint;
  feeShare: bigint;
  totalStake: bigint;
  fees: bigint;
};

export type Snapshot = {
  account: string;
  delegate: string | null;
  round: number;
  /** Bonded stake at the end of the round it was taken in, wei. */
  bondedAmount: bigint;
};

/** Where an event sits on-chain. Timestamps tie on Arbitrum; this doesn't. */
export type EventOrder = { block: number; logIndex: number };

/**
 * An EarningsClaimed event. The contract claims at most once per delegator
 * per round, so (account, round) identifies it.
 */
export type EarningsClaim = {
  account: string;
  /** Orchestrator claimed from: the old one when the claim is a switch. */
  delegate: string;
  round: number;
  order: EventOrder;
  /** What the claim added to the bonded stake, wei. */
  rewards: bigint;
  /** Fees the claim paid, wei. */
  fees: bigint;
};

/** A RewardEvent: an orchestrator calling reward() for a round. */
export type RewardCall = { delegate: string; round: number; order: EventOrder };

export type RoundPoint = {
  round: number;
  ts: number;
  totalActiveStake: number;
};

export type AccountState = {
  id: string;
  delegate: string | null;
  /** Bonded stake as of `lastClaimRound`, wei. */
  bondedAmount: bigint;
  /** Claimed-but-unwithdrawn fees, wei. */
  fees: bigint;
  lastClaimRound: number;
  /** Only for accounts that are themselves orchestrators. */
  pendingRewardCommission?: bigint;
  pendingFeeCommission?: bigint;
};

export type SeriesPoint = {
  round: number;
  ts: number;
  /** LPT */
  stake: number;
  /** LPT earned this round (all sources) */
  rewards: number;
  /**
   * The part of `rewards` that is reward-cut commission (orchestrators bonded
   * to themselves). It's income from other people's stake, so it is left out
   * of yield on the account's own stake.
   */
  commission: number;
  /** ETH earned this round */
  fees: number;
  /**
   * The part of `fees` that is the fee cut an orchestrator bonded to itself
   * keeps from every job, whoever's stake it came from: like `commission`,
   * income, but not yield on its own stake.
   */
  feeCommission: number;
  /** % of network active stake */
  share: number | null;
  /**
   * Orchestrator this round's earnings came from (its reward call and
   * fees). Per account only; merged series leave it out.
   */
  from?: string;
};

export type AccountResult = {
  id: string;
  delegate: string | null;
  pendingStake: bigint;
  pendingFees: bigint;
  series: SeriesPoint[];
};

export type PortfolioResult = {
  accounts: AccountResult[];
  series: SeriesPoint[];
  pendingStake: bigint;
  pendingFees: bigint;
};

/** Pools for one orchestrator, sorted by round, with carry-forward lookup. */
export class PoolHistory {
  private rounds: number[];
  private byRound: Map<number, PoolPoint>;

  constructor(points: PoolPoint[]) {
    const sorted = [...points].sort((a, b) => a.round - b.round);
    this.rounds = sorted.map((p) => p.round);
    this.byRound = new Map(sorted.map((p) => [p.round, p]));
  }

  exact(round: number): PoolPoint | undefined {
    return this.byRound.get(round);
  }

  /** Latest pool at or before `round`; factors carry forward when absent. */
  at(round: number): PoolPoint | undefined {
    const rounds = this.rounds;
    let lo = 0;
    let hi = rounds.length - 1;
    let found = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (rounds[mid] <= round) {
        found = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return found < 0 ? undefined : this.byRound.get(rounds[found]);
  }

  latest(): PoolPoint | undefined {
    return this.byRound.get(this.rounds[this.rounds.length - 1]);
  }
}

const toFloat = (wei: bigint) => Number(wei) / 1e18;

/** PreciseMathUtils.percOf: the fraction is rounded down before it's applied. */
export const percOf = (amount: bigint, num: bigint, denom: bigint) =>
  (amount * ((num * PRECISE) / denom)) / PRECISE;

/**
 * An orchestrator's final factors for a round. Missing pools carry the last
 * one forward. Before its first pool (or for an orchestrator that has never
 * had one) the reward factor is 1.0, as the contract takes an unset one to
 * be, not 0: otherwise its first active round would count the whole stake
 * as rewards.
 */
export const rewardFactor = (pools: PoolHistory | undefined, round: number) =>
  pools?.at(round)?.crf || PRECISE;
const feeFactor = (pools: PoolHistory | undefined, round: number) =>
  pools?.at(round)?.cff ?? 0n;

/** Stake bonded at round `start`, with rewards through round `round`. */
export const stakeAt = (
  pools: PoolHistory | undefined,
  bonded: bigint,
  start: number,
  round: number
) => percOf(bonded, rewardFactor(pools, round), rewardFactor(pools, start));

/** Fees owed on stake bonded at round `start`, through round `round`. */
export const feesAt = (
  pools: PoolHistory | undefined,
  bonded: bigint,
  start: number,
  round: number
) => {
  const growth = feeFactor(pools, round) - feeFactor(pools, start);
  return growth > 0n ? percOf(bonded, growth, rewardFactor(pools, start)) : 0n;
};

const isBefore = (a: EventOrder, b: EventOrder) =>
  a.block !== b.block ? a.block < b.block : a.logIndex < b.logIndex;

const callKey = (delegate: string, round: number) =>
  `${delegate.toLowerCase()}:${round}`;

/**
 * One account's snapshots by round, with any a claim should have left but
 * the deployment didn't write. A claim on its own changes nothing but the
 * bonded amount, by exactly what its event reports.
 */
function withClaimSnapshots(
  snapshots: Snapshot[],
  claims: EarningsClaim[]
): Snapshot[] {
  const recorded = new Map(snapshots.map((s) => [s.round, s]));
  const claimed = new Map(claims.map((c) => [c.round, c]));
  const rounds = [...new Set([...recorded.keys(), ...claimed.keys()])].sort(
    (a, b) => a - b
  );
  const out: Snapshot[] = [];
  for (const round of rounds) {
    const snapshot = recorded.get(round);
    if (snapshot) {
      out.push(snapshot);
      continue;
    }
    const claim = claimed.get(round)!;
    const held = out[out.length - 1];
    if (held?.delegate !== claim.delegate) continue;
    out.push({
      account: held.account,
      delegate: held.delegate,
      round,
      bondedAmount: held.bondedAmount + claim.rewards,
    });
  }
  return out;
}

/** The position at the end of each round, from ascending snapshots. */
function holdingsLookup(sorted: Snapshot[]) {
  return (round: number): Snapshot | null => {
    let found: Snapshot | null = null;
    for (const s of sorted) {
      if (s.round <= round) found = s;
      else break;
    }
    return found;
  };
}

export function computeAccount({
  account,
  snapshots,
  claims = [],
  rewardCalls = [],
  pools,
  rounds,
}: {
  account: AccountState;
  snapshots: Snapshot[];
  claims?: EarningsClaim[];
  rewardCalls?: RewardCall[];
  pools: Map<string, PoolHistory>;
  rounds: RoundPoint[];
}): AccountResult {
  const id = account.id.toLowerCase();
  const ownClaims = claims.filter((c) => c.account.toLowerCase() === id);
  const claimAt = new Map(ownClaims.map((c) => [c.round, c]));
  const holdingAt = holdingsLookup(
    withClaimSnapshots(
      snapshots.filter((s) => s.account.toLowerCase() === id),
      ownClaims
    )
  );
  const callAt = new Map(
    rewardCalls.map((c) => [callKey(c.delegate, c.round), c.order])
  );
  // With no reward call to be found, none came before the claim.
  const claimedBeforeReward = (c: EarningsClaim) => {
    const call = callAt.get(callKey(c.delegate, c.round));
    return !call || isBefore(c.order, call);
  };

  const series: SeriesPoint[] = [];
  // Unclaimed commission (self-delegated only). `feeCommission` includes the
  // fees earned by staked commission, like `pendingFeeCommission`.
  let commission = 0n;
  let feeCommission = 0n;

  const ordered = [...rounds].sort((a, b) => a.round - b.round);
  for (const { round: r, ts, totalActiveStake } of ordered) {
    const now = holdingAt(r);
    const prev = holdingAt(r - 1);

    let rewardWei = 0n;
    let cutWei = 0n;
    let feeCutWei = 0n;
    let feeWei = 0n;

    // A claim only says something about the position it settled. One from
    // another orchestrator's pool would mix their factors.
    const event = claimAt.get(r);
    const claim =
      event && event.delegate === prev?.delegate ? event : undefined;
    const beforeReward = claim != null && claimedBeforeReward(claim);

    // Commission for an orchestrator bonded to itself. Its own claims move
    // it into bonded stake; nobody else's claim, and no snapshot, does.
    const selfClaim = claim?.delegate === id;
    const selfDelegated = now?.delegate === id || prev?.delegate === id;
    const ownPool = selfDelegated ? pools.get(id)?.exact(r) : undefined;

    // Through the previous round, for splitting a self-claim's fees below.
    const feeCommissionBefore = feeCommission;
    // Fees before a claim are still earned on the commission it bonds.
    const feeBasis = commission;
    if (selfClaim && beforeReward) commission = 0n;
    // What was staked through the round: its own reward adds to the next.
    const stakedCommission = commission;
    if (ownPool?.rewardTokens && ownPool.rewardTokens > 0n) {
      const cut = (ownPool.rewardTokens * ownPool.rewardCut) / PPM;
      const onStaked =
        ownPool.totalStake > 0n
          ? percOf(
              ownPool.rewardTokens - cut,
              stakedCommission,
              ownPool.totalStake
            )
          : 0n;
      commission += cut + onStaked;
      rewardWei += cut + onStaked;
      cutWei += cut;
    }
    // Claimed after the reward call, so that round's commission went too.
    if (selfClaim && !beforeReward) commission = 0n;

    let feeCut = 0n;
    let stakedFees = 0n; // earned by the staked commission
    if (ownPool && ownPool.fees > 0n) {
      const toDelegators = (ownPool.fees * ownPool.feeShare) / PPM;
      feeCut = ownPool.fees - toDelegators;
      if (ownPool.totalStake > 0n)
        stakedFees = percOf(toDelegators, feeBasis, ownPool.totalStake);
      feeWei += feeCut;
      feeCutWei += feeCut;
      if (!selfClaim) {
        feeWei += stakedFees;
        feeCommission += feeCut + stakedFees;
      }
    }

    if (prev?.delegate && prev.bondedAmount > 0n) {
      const pool = pools.get(prev.delegate);
      const { bondedAmount, round: start } = prev;
      const grown =
        stakeAt(pool, bondedAmount, start, r) -
        stakeAt(pool, bondedAmount, start, r - 1);
      if (grown > 0n && !beforeReward) rewardWei += grown;

      const owedBefore = feesAt(pool, bondedAmount, start, r - 1);
      const owed = feesAt(pool, bondedAmount, start, r) - owedBefore;
      if (!claim) {
        if (owed > 0n) feeWei += owed;
      } else if (!selfClaim) {
        // What the claim paid, less what earlier rounds were shown earning.
        const paid = claim.fees - owedBefore;
        if (paid > 0n) feeWei += paid;
      } else {
        // A self-claim pays own fees and commission as one sum. Both accrue
        // on the same tickets, so what it paid beyond the previous round's
        // balance says how much of this round's fees came before it. Of the
        // rest, the own part is forfeited and the fee cut stays pending.
        // Staked commission keeps earning after the claim only if the round's
        // reward call had already fixed what was staked.
        const accrued = owed + feeCut + stakedFees;
        let paid = claim.fees - owedBefore - feeCommissionBefore;
        if (paid < 0n) paid = 0n;
        if (paid > accrued) paid = accrued;
        const beforeClaim = (fees: bigint) =>
          accrued > 0n ? (fees * paid) / accrued : 0n;
        const stakedEarned = beforeReward
          ? beforeClaim(stakedFees)
          : stakedFees;
        feeWei += beforeClaim(owed) + stakedEarned;
        feeCommission =
          feeCut -
          beforeClaim(feeCut) +
          (stakedEarned - beforeClaim(stakedFees));
      }
    }

    let stakeWei = 0n;
    if (now?.delegate) {
      stakeWei = stakeAt(
        pools.get(now.delegate),
        now.bondedAmount,
        now.round,
        r
      );
    }
    if (now?.delegate === id) stakeWei += commission;

    if (stakeWei === 0n && rewardWei === 0n && series.length === 0) continue;

    const stake = toFloat(stakeWei);
    series.push({
      round: r,
      ts,
      stake,
      rewards: toFloat(rewardWei),
      commission: toFloat(cutWei),
      fees: toFloat(feeWei),
      feeCommission: toFloat(feeCutWei),
      share: totalActiveStake > 0 ? (stake / totalActiveStake) * 100 : null,
      from: prev?.delegate ?? (selfDelegated ? id : undefined),
    });
  }

  // Current position, from live entity state rather than the last snapshot.
  let pendingStake = 0n;
  let pendingFees = account.fees;
  const d = account.delegate?.toLowerCase() ?? null;
  if (d) {
    const history = pools.get(d);
    const { bondedAmount, lastClaimRound } = account;
    // No pools at all: the orchestrator has never been active, so nothing
    // has been earned and the stake is just what was bonded.
    const latest = history?.latest()?.round ?? lastClaimRound;
    pendingStake = stakeAt(history, bondedAmount, lastClaimRound, latest);
    pendingFees += feesAt(history, bondedAmount, lastClaimRound, latest);
  }
  if (d === id) {
    pendingStake += account.pendingRewardCommission ?? 0n;
    pendingFees += account.pendingFeeCommission ?? 0n;
  }

  return { id, delegate: d, pendingStake, pendingFees, series };
}

/** Sum per-account series on round; share is recomputed from summed stake. */
export function mergeSeries(
  perAccount: SeriesPoint[][],
  rounds: RoundPoint[]
): SeriesPoint[] {
  const tas = new Map(rounds.map((r) => [r.round, r.totalActiveStake]));
  const byRound = new Map<number, SeriesPoint>();
  for (const series of perAccount) {
    for (const p of series) {
      const acc = byRound.get(p.round);
      if (acc) {
        acc.stake += p.stake;
        acc.rewards += p.rewards;
        acc.commission += p.commission;
        acc.feeCommission += p.feeCommission;
        acc.fees += p.fees;
      } else {
        byRound.set(p.round, { ...p, from: undefined });
      }
    }
  }
  return [...byRound.values()]
    .sort((a, b) => a.round - b.round)
    .map((p) => {
      const total = tas.get(p.round) ?? 0;
      return { ...p, share: total > 0 ? (p.stake / total) * 100 : null };
    });
}

export function computePortfolio(input: {
  accounts: AccountState[];
  snapshots: Snapshot[];
  claims?: EarningsClaim[];
  rewardCalls?: RewardCall[];
  pools: Map<string, PoolHistory>;
  rounds: RoundPoint[];
}): PortfolioResult {
  const accounts = input.accounts.map((account) =>
    computeAccount({ ...input, account })
  );
  return {
    accounts,
    series: mergeSeries(
      accounts.map((a) => a.series),
      input.rounds
    ),
    pendingStake: accounts.reduce((s, a) => s + a.pendingStake, 0n),
    pendingFees: accounts.reduce((s, a) => s + a.pendingFees, 0n),
  };
}

/* ── Derived metrics ─────────────────────────────────────────────────────── */

/** Median seconds per round from consecutive round start timestamps. */
export function averageRoundSeconds(rounds: RoundPoint[], sample = 30) {
  const sorted = [...rounds]
    .sort((a, b) => a.round - b.round)
    .slice(-sample - 1);
  const deltas: number[] = [];
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].round !== sorted[i - 1].round + 1) continue;
    const dt = sorted[i].ts - sorted[i - 1].ts;
    if (dt > 0) deltas.push(dt);
  }
  if (!deltas.length) return 22.4 * 3600;
  deltas.sort((a, b) => a - b);
  const mid = deltas.length >> 1;
  return deltas.length % 2 ? deltas[mid] : (deltas[mid - 1] + deltas[mid]) / 2;
}

/**
 * Realised per-round growth over the trailing window: rewards the stake
 * earned divided by that stake. Commission is excluded — it comes from other
 * delegators' stake, and dividing it by an orchestrator's own (often tiny)
 * bond would report an absurd yield. Averaging over a window keeps one missed
 * reward call from swinging the yield to zero.
 */
export function trailingRoundRate(series: SeriesPoint[], window = 30) {
  if (series.length < 2) return 0;
  const tail = series.slice(-(window + 1));
  let rewards = 0;
  let stake = 0;
  for (let i = 1; i < tail.length; i++) {
    if (tail[i - 1].stake <= 0) continue;
    rewards += tail[i].rewards - tail[i].commission;
    stake += tail[i - 1].stake;
  }
  return stake > 0 ? Math.max(0, rewards / stake) : 0;
}

/**
 * ETH fees per LPT staked, per round, over the trailing window: the fee
 * counterpart of `trailingRoundRate`. The fee cut an orchestrator keeps is
 * excluded for the same reason its reward cut is: it's earned on everyone's
 * stake, and over its own bond alone it reads as thousands of percent.
 */
export function trailingFeeRate(series: SeriesPoint[], window = 30) {
  if (series.length < 2) return 0;
  const tail = series.slice(-(window + 1));
  let fees = 0;
  let stake = 0;
  for (let i = 1; i < tail.length; i++) {
    if (tail[i - 1].stake <= 0) continue;
    fees += tail[i].fees - tail[i].feeCommission;
    stake += tail[i - 1].stake;
  }
  return stake > 0 ? Math.max(0, fees / stake) : 0;
}

/**
 * A per-round fee rate (ETH per LPT) as an annual % of stake, valued in LPT
 * at today's ETH/LPT price. Fees are paid out in ETH rather than added to
 * stake, so they don't compound: a simple rate.
 */
export function annualizeFees(
  feeRoundRate: number,
  roundSeconds: number,
  /** LPT one ETH buys today */
  lptPerEth: number
) {
  if (feeRoundRate <= 0 || roundSeconds <= 0 || lptPerEth <= 0) return 0;
  const roundsPerYear = (365 * 86400) / roundSeconds;
  return feeRoundRate * lptPerEth * roundsPerYear * 100;
}

/** Average reward-cut commission per round over the trailing window. */
export function trailingCommission(series: SeriesPoint[], window = 30) {
  const tail = series.slice(-window);
  if (!tail.length) return 0;
  return tail.reduce((s, p) => s + p.commission, 0) / tail.length;
}

export function annualize(roundRate: number, roundSeconds: number) {
  if (roundRate <= 0 || roundSeconds <= 0) return 0;
  const roundsPerYear = (365 * 86400) / roundSeconds;
  return (Math.pow(1 + roundRate, roundsPerYear) - 1) * 100;
}

/**
 * Earnings over `days`: the stake compounds at the realised rate; commission
 * accrues flat, since it tracks delegators' stake rather than this account's.
 */
export function projectEarnings(
  stake: number,
  roundRate: number,
  days: number,
  roundSeconds: number,
  commissionPerRound = 0
) {
  if (roundSeconds <= 0) return 0;
  const n = (days * 86400) / roundSeconds;
  const compounded =
    stake > 0 && roundRate > 0 ? stake * (Math.pow(1 + roundRate, n) - 1) : 0;
  return compounded + Math.max(0, commissionPerRound) * n;
}

export function sumSince<K extends "rewards" | "fees" | "commission">(
  series: SeriesPoint[],
  key: K,
  sinceTs: number
) {
  let total = 0;
  for (const p of series) if (p.ts >= sinceTs) total += p[key];
  return total;
}

/**
 * The stake a period's earnings were made on: the average over its rounds,
 * counting only rounds with stake, so a deposit counts from when it arrived
 * and a wallet that started partway through is measured while it earned.
 * Dividing by the starting stake instead turns a wallet that grew from 20
 * to 25,000 LPT into a 9,000% return. 0 when nothing was staked.
 */
export function averageStakeSince(series: SeriesPoint[], sinceTs: number) {
  let total = 0;
  let rounds = 0;
  for (const p of series) {
    if (p.ts < sinceTs || p.stake <= 0) continue;
    total += p.stake;
    rounds += 1;
  }
  return rounds > 0 ? total / rounds : 0;
}
