import {
  annualize,
  annualizeFees,
  averageRoundSeconds,
  averageStakeSince,
  computeAccount,
  computePortfolio,
  type EarningsClaim,
  PoolHistory,
  type PoolPoint,
  PRECISE,
  projectEarnings,
  type RewardCall,
  type RoundPoint,
  type Snapshot,
  stakeAt,
  trailingCommission,
  trailingFeeRate,
  trailingRoundRate,
} from "./compute";

const E18 = 10n ** 18n;
const lpt = (n: number) => BigInt(Math.round(n * 1e6)) * 10n ** 12n;
/** CRF as a decimal multiple of PRECISE, e.g. 1.01 → 1.01e27 */
const factor = (n: number) =>
  (BigInt(Math.round(n * 1e9)) * PRECISE) / 10n ** 9n;

const pool = (round: number, crf: number, extra: Partial<PoolPoint> = {}) => ({
  round,
  crf: factor(crf),
  cff: 0n,
  rewardTokens: null,
  rewardCut: 0n,
  feeShare: 1_000_000n,
  totalStake: 0n,
  fees: 0n,
  ...extra,
});

const rounds = (from: number, to: number, tas = 1000): RoundPoint[] =>
  Array.from({ length: to - from + 1 }, (_, i) => ({
    round: from + i,
    ts: 1_700_000_000 + (from + i) * 80_000,
    totalActiveStake: tas,
  }));

const D = "0xorch-d";
const E = "0xorch-e";
const A = "0xalice";

const at = (block: number) => ({ block, logIndex: 0 });
const claimed = (
  c: Pick<EarningsClaim, "account" | "round" | "order"> & Partial<EarningsClaim>
): EarningsClaim => ({ delegate: D, rewards: 0n, fees: 0n, ...c });

describe("computeAccount", () => {
  it("reconstructs stake and rewards from CRF growth", () => {
    const pools = new Map([
      [
        D,
        new PoolHistory([
          pool(10, 1),
          pool(11, 1.01),
          pool(12, 1.01),
          pool(13, 1.0201),
        ]),
      ],
    ]);
    const result = computeAccount({
      account: {
        id: A,
        delegate: D,
        bondedAmount: lpt(100),
        fees: 0n,
        lastClaimRound: 10,
      },
      snapshots: [
        { account: A, delegate: D, round: 10, bondedAmount: lpt(100) },
      ],
      pools,
      rounds: rounds(8, 13),
    });

    expect(result.series.map((p) => p.round)).toEqual([10, 11, 12, 13]);
    expect(result.series.map((p) => p.stake)).toEqual([100, 101, 101, 102.01]);
    // Round 12's reward wasn't called: zero, not a gap.
    expect(result.series.map((p) => +p.rewards.toFixed(6))).toEqual([
      0, 1, 0, 1.01,
    ]);
    expect(result.series[3].share).toBeCloseTo(10.201, 6);
    expect(result.pendingStake).toBe(lpt(102.01));
  });

  it("counts only the growth in an orchestrator's first active round as reward", () => {
    // Bonded in round 4000 to an orchestrator whose first pool is 4001.
    const pools = new Map([[D, new PoolHistory([pool(4001, 1.0003)])]]);
    const result = computeAccount({
      account: {
        id: A,
        delegate: D,
        bondedAmount: lpt(10_000),
        fees: 0n,
        lastClaimRound: 4000,
      },
      snapshots: [
        { account: A, delegate: D, round: 4000, bondedAmount: lpt(10_000) },
      ],
      pools,
      rounds: rounds(4000, 4001),
    });
    const last = result.series[result.series.length - 1];
    expect(+last.stake.toFixed(6)).toBe(10_003);
    expect(+last.rewards.toFixed(6)).toBe(3);
    // Before the first pool, the stake is what was bonded, not 0.
    expect(result.series[0].stake).toBe(10_000);
  });

  it("shows the stake of a wallet delegated to an orchestrator that's never been active", () => {
    const result = computeAccount({
      account: {
        id: A,
        delegate: D,
        bondedAmount: lpt(250),
        fees: 0n,
        lastClaimRound: 10,
      },
      snapshots: [
        { account: A, delegate: D, round: 10, bondedAmount: lpt(250) },
      ],
      pools: new Map(),
      rounds: rounds(10, 12),
    });
    expect(result.pendingStake).toBe(lpt(250));
    expect(result.series.map((p) => p.rewards)).toEqual([0, 0, 0]);
  });

  it("follows stake moved to another orchestrator without counting it as reward", () => {
    const pools = new Map([
      [
        D,
        new PoolHistory([
          pool(10, 1),
          pool(11, 1.1),
          pool(12, 1.1),
          pool(13, 1.2),
        ]),
      ],
      [
        E,
        new PoolHistory([
          pool(10, 2),
          pool(11, 2),
          pool(12, 2.2),
          pool(13, 2.2),
        ]),
      ],
    ]);
    // Alice bonds 100 LPT to D; at round 12 she transfers her 110 LPT
    // to E, at a factor of 2.2.
    const result = computeAccount({
      account: {
        id: A,
        delegate: E,
        bondedAmount: lpt(110),
        fees: 0n,
        lastClaimRound: 12,
      },
      snapshots: [
        { account: A, delegate: D, round: 10, bondedAmount: lpt(100) },
        { account: A, delegate: E, round: 12, bondedAmount: lpt(110) },
      ],
      pools,
      rounds: rounds(10, 13),
    });

    expect(result.series.map((p) => +p.stake.toFixed(6))).toEqual([
      100, 110, 110, 110,
    ]);
    // Round 12 is earned on D (flat there); round 13 on E (flat there).
    expect(result.series.map((p) => +p.rewards.toFixed(6))).toEqual([
      0, 10, 0, 0,
    ]);
  });

  it("does not read an unbond as negative reward", () => {
    const pools = new Map([
      [D, new PoolHistory([pool(10, 1), pool(11, 1), pool(12, 1.1)])],
    ]);
    const result = computeAccount({
      account: {
        id: A,
        delegate: D,
        bondedAmount: lpt(40),
        fees: 0n,
        lastClaimRound: 11,
      },
      snapshots: [
        { account: A, delegate: D, round: 10, bondedAmount: lpt(100) },
        { account: A, delegate: D, round: 11, bondedAmount: lpt(40) },
      ],
      pools,
      rounds: rounds(10, 12),
    });
    expect(result.series.map((p) => +p.stake.toFixed(6))).toEqual([
      100, 40, 44,
    ]);
    expect(result.series.map((p) => +p.rewards.toFixed(6))).toEqual([0, 0, 4]);
  });

  it("accrues fees from the cumulative fee factor", () => {
    const pools = new Map([
      [
        D,
        new PoolHistory([
          pool(10, 1, { cff: 0n }),
          // 0.001 ETH per LPT → 100 LPT earns 0.1 ETH
          pool(11, 1, { cff: PRECISE / 1000n }),
        ]),
      ],
    ]);
    const result = computeAccount({
      account: {
        id: A,
        delegate: D,
        bondedAmount: lpt(100),
        fees: E18 / 2n,
        lastClaimRound: 10,
      },
      snapshots: [
        { account: A, delegate: D, round: 10, bondedAmount: lpt(100) },
      ],
      pools,
      rounds: rounds(10, 11),
    });
    expect(result.series[1].fees).toBeCloseTo(0.1, 9);
    // 0.5 ETH claimed + 0.1 ETH unclaimed since round 10
    expect(result.pendingFees).toBe(E18 / 2n + E18 / 10n);
  });

  it("tracks commission for a self-delegated orchestrator and resets it on claim", () => {
    const pools = new Map([
      [
        D,
        new PoolHistory([
          pool(10, 1, { totalStake: lpt(1000) }),
          pool(11, 1.009, {
            rewardTokens: lpt(10),
            rewardCut: 100_000n, // 10%
            totalStake: lpt(1000),
          }),
          pool(12, 1.018, {
            rewardTokens: lpt(10),
            rewardCut: 100_000n,
            totalStake: lpt(1000),
          }),
        ]),
      ],
    ]);
    const result = computeAccount({
      account: {
        id: D,
        delegate: D,
        bondedAmount: lpt(100),
        fees: 0n,
        lastClaimRound: 10,
        pendingRewardCommission: lpt(2),
      },
      snapshots: [
        { account: D, delegate: D, round: 10, bondedAmount: lpt(100) },
      ],
      pools,
      rounds: rounds(10, 12),
    });
    // Round 11: 0.9 on stake + 1 commission. Round 12: 0.9 + 1 + 9·1/1000.
    expect(result.series[1].rewards).toBeCloseTo(1.9, 6);
    expect(result.series[2].rewards).toBeCloseTo(1.909, 6);
    // Only the reward cut is commission; the 0.009 earned by staked
    // commission is ordinary yield on stake.
    expect(result.series[1].commission).toBeCloseTo(1, 6);
    expect(result.series[2].commission).toBeCloseTo(1, 6);
    expect(result.series[2].stake).toBeCloseTo(101.8 + 2.009, 6);
    expect(result.pendingStake).toBe(lpt(101.8) + lpt(2));
  });

  describe("a claim in a round with a reward call", () => {
    // Rewards of 10 LPT at a 10% cut in rounds 11 and 12; the orchestrator
    // claims in round 11, either after that round's reward call or before.
    const pools = new Map([
      [
        D,
        new PoolHistory([
          pool(10, 1, { totalStake: lpt(1000) }),
          pool(11, 1.009, {
            rewardTokens: lpt(10),
            rewardCut: 100_000n,
            totalStake: lpt(1000),
          }),
          pool(12, 1.018, {
            rewardTokens: lpt(10),
            rewardCut: 100_000n,
            totalStake: lpt(1000),
          }),
        ]),
      ],
    ]);
    const run = (claimBlock: number, bondedAmount: bigint) =>
      computeAccount({
        account: {
          id: D,
          delegate: D,
          bondedAmount,
          fees: 0n,
          lastClaimRound: 11,
          pendingRewardCommission: 0n,
        },
        snapshots: [
          { account: D, delegate: D, round: 10, bondedAmount: lpt(100) },
          { account: D, delegate: D, round: 11, bondedAmount },
        ],
        claims: [
          claimed({
            account: D,
            round: 11,
            order: at(claimBlock),
            rewards: bondedAmount - lpt(100),
          }),
        ],
        rewardCalls: [{ delegate: D, round: 11, order: at(1100) }],
        pools,
        rounds: rounds(10, 12),
      });

    it("doesn't count the round's commission again after a claim that included it", () => {
      // Claimed after the call: 100.9 on stake plus the 1 LPT cut, bonded
      // at round 11's final factor.
      const result = run(1101, lpt(101.9));
      // Only round 12's cut is still pending.
      expect(result.series[2].stake).toBeCloseTo(
        (101.9 * 1.018) / 1.009 + 1,
        6
      );
      // Round 11 still earned its cut once, and its yield.
      expect(result.series[1].commission).toBeCloseTo(1, 6);
      expect(result.series[1].rewards).toBeCloseTo(1.9, 6);
      // No principal moved: the claim only turned earnings into stake.
      expect(result.series[1].stake).toBeCloseTo(101.9, 6);
    });

    it("keeps the round's commission pending, and only forfeits the stake's own reward, after a claim before its call", () => {
      const result = run(1099, lpt(100));
      expect(result.series[1].rewards).toBeCloseTo(1, 6);
      expect(result.series[1].commission).toBeCloseTo(1, 6);
      expect(result.series[1].stake).toBeCloseTo(101, 6);
      // 100 LPT restarted at 11's final factor, plus 11's cut and 12's, plus
      // 9·1/1000 earned by the first.
      expect(result.series[2].stake).toBeCloseTo(
        (100 * 1.018) / 1.009 + 2.009,
        6
      );
    });

    it("counts what staked commission earned in a round it was claimed after", () => {
      // 12's claim comes after its call, which paid 0.009 on 11's 1 LPT cut.
      const result = computeAccount({
        account: {
          id: D,
          delegate: D,
          bondedAmount: lpt(103.809),
          fees: 0n,
          lastClaimRound: 12,
        },
        snapshots: [
          { account: D, delegate: D, round: 10, bondedAmount: lpt(100) },
          { account: D, delegate: D, round: 12, bondedAmount: lpt(103.809) },
        ],
        claims: [
          claimed({
            account: D,
            round: 12,
            order: at(1201),
            rewards: lpt(3.809),
          }),
        ],
        rewardCalls: [{ delegate: D, round: 12, order: at(1200) }],
        pools,
        rounds: rounds(10, 12),
      });
      expect(result.series[2].rewards).toBeCloseTo(1.909, 6);
      expect(result.series[2].stake).toBeCloseTo(103.809, 6);
    });

    it("isn't reset by a delegator's claim", () => {
      const result = computeAccount({
        account: {
          id: D,
          delegate: D,
          bondedAmount: lpt(100),
          fees: 0n,
          lastClaimRound: 10,
        },
        snapshots: [
          { account: D, delegate: D, round: 10, bondedAmount: lpt(100) },
        ],
        claims: [claimed({ account: A, round: 12, order: at(1199) })],
        rewardCalls: [{ delegate: D, round: 12, order: at(1200) }],
        pools,
        rounds: rounds(10, 12),
      });
      expect(result.series[2].stake).toBeCloseTo(101.8 + 2.009, 6);
    });
  });
});

describe("claims around the reward call", () => {
  // +10% in rounds 11 and 12; round 11's reward call is at block 1100.
  const pools = new Map([
    [D, new PoolHistory([pool(10, 1), pool(11, 1.1), pool(12, 1.21)])],
    [E, new PoolHistory([pool(10, 1), pool(11, 2), pool(12, 2.2)])],
  ]);
  const rewardCalls: RewardCall[] = [
    { delegate: D, round: 11, order: at(1100) },
    { delegate: E, round: 11, order: at(1050) },
  ];
  const bonded: Snapshot = {
    account: A,
    delegate: D,
    round: 10,
    bondedAmount: lpt(100),
  };
  const run = ({
    claim,
    after,
    delegate = D,
    recorded = true,
    calls = rewardCalls,
  }: {
    claim: EarningsClaim;
    /** Bonded stake at the end of round 11. */
    after: bigint;
    delegate?: string | null;
    /** Whether the deployment wrote a snapshot for round 11. */
    recorded?: boolean;
    calls?: RewardCall[];
  }) =>
    computeAccount({
      account: {
        id: A,
        delegate,
        bondedAmount: after,
        fees: 0n,
        lastClaimRound: 11,
      },
      snapshots: recorded
        ? [bonded, { account: A, delegate, round: 11, bondedAmount: after }]
        : [bonded],
      claims: [claim],
      rewardCalls: calls,
      pools,
      rounds: rounds(10, 12),
    });
  const stakes = (r: ReturnType<typeof run>) => r.series.map((p) => p.stake);
  const rewards = (r: ReturnType<typeof run>) => r.series.map((p) => p.rewards);
  const before = claimed({ account: A, round: 11, order: at(1099) });
  const afterCall = claimed({
    account: A,
    round: 11,
    order: at(1101),
    rewards: lpt(10),
  });

  it("forfeits the round's reward on an ordinary claim before the call", () => {
    const result = run({ claim: before, after: lpt(100) });
    expect(result.pendingStake).toBe(lpt(110));
    expect(stakes(result)).toEqual([100, 100, 110]);
    expect(rewards(result)).toEqual([0, 0, 10]);
  });

  it("keeps the reward on an ordinary claim after the call", () => {
    const result = run({ claim: afterCall, after: lpt(110) });
    expect(result.pendingStake).toBe(lpt(121));
    expect(rewards(result)).toEqual([0, 10, 11]);
  });

  it("forfeits the reward when bonding before the call", () => {
    const result = run({ claim: before, after: lpt(150) });
    expect(result.pendingStake).toBe(lpt(165));
    expect(rewards(result)).toEqual([0, 0, 15]);
  });

  it("keeps the reward when bonding after the call", () => {
    const result = run({ claim: afterCall, after: lpt(160) });
    expect(result.pendingStake).toBe(lpt(176));
    expect(rewards(result)).toEqual([0, 10, 16]);
  });

  it("stays forfeited when a bond follows the call in the same round", () => {
    // The bond claims nothing, and its snapshot replaces the claim's.
    const result = run({ claim: before, after: lpt(150) });
    expect(result.pendingStake).toBe(lpt(165));
    expect(result.series[1]).toMatchObject({ stake: 150, rewards: 0 });
  });

  it("orders events of one block by log index", () => {
    const order = { block: 1100, logIndex: 7 };
    const calls = [{ delegate: D, round: 11, order }];
    const claimAt = (logIndex: number, rewards = 0n) =>
      claimed({
        account: A,
        round: 11,
        order: { block: 1100, logIndex },
        rewards,
      });
    const first = run({ claim: claimAt(6), after: lpt(100), calls });
    expect(rewards(first)[1]).toBe(0);
    // Numerically after 7, though not as text.
    const second = run({
      claim: claimAt(10, lpt(10)),
      after: lpt(110),
      calls,
    });
    expect(rewards(second)[1]).toBe(10);
  });

  it("orders a switch against the old orchestrator's call", () => {
    // After E's call (1050) but before D's (1100): D's reward is forfeited,
    // and E's, which the stake wasn't in, isn't earned.
    const early = run({ claim: before, after: lpt(100), delegate: E });
    expect(stakes(early)).toEqual([100, 100, 110]);
    expect(rewards(early)).toEqual([0, 0, 10]);
    const late = run({ claim: afterCall, after: lpt(110), delegate: E });
    expect(stakes(late)).toEqual([100, 110, 121]);
    expect(rewards(late)).toEqual([0, 10, 11]);
  });

  it("orders a full unbond against the call too", () => {
    const early = run({ claim: before, after: 0n, delegate: null });
    expect(stakes(early)).toEqual([100, 0, 0]);
    expect(rewards(early)).toEqual([0, 0, 0]);
    const late = run({ claim: afterCall, after: 0n, delegate: null });
    expect(rewards(late)).toEqual([0, 10, 0]);
    expect(late.pendingStake).toBe(0n);
  });

  it("rebuilds the snapshot a deployment didn't write for a claim", () => {
    for (const [claim, after] of [
      [before, lpt(100)],
      [afterCall, lpt(110)],
    ] as const) {
      const result = run({ claim, after, recorded: false });
      expect(result).toEqual(run({ claim, after }));
    }
  });

  it("rounds down twice, as the contract does", () => {
    const third = PRECISE / 3n;
    const history = new PoolHistory([
      { ...pool(10, 1), crf: 3n * PRECISE },
      { ...pool(11, 1), crf: 3n * PRECISE + third },
    ]);
    const amount = 123_456_789_012_345_678_901_234_567n;
    const frac = ((3n * PRECISE + third) * PRECISE) / (3n * PRECISE);
    const expected = (amount * frac) / PRECISE;
    expect(stakeAt(history, amount, 10, 11)).toBe(expected);
    expect(stakeAt(history, amount, 10, 10)).toBe(amount);
  });

  it("carries factors over missing pools", () => {
    const sparse = new Map([
      [D, new PoolHistory([pool(10, 1.5), pool(14, 3)])],
    ]);
    const result = computeAccount({
      account: {
        id: A,
        delegate: D,
        bondedAmount: lpt(100),
        fees: 0n,
        lastClaimRound: 12,
      },
      snapshots: [
        { account: A, delegate: D, round: 12, bondedAmount: lpt(100) },
      ],
      pools: sparse,
      rounds: rounds(12, 15),
    });
    expect(result.series.map((p) => p.stake)).toEqual([100, 100, 200, 200]);
    expect(result.series.map((p) => p.rewards)).toEqual([0, 0, 100, 0]);
    expect(result.pendingStake).toBe(lpt(200));
  });

  it("takes an unset factor to be 1, like the contract", () => {
    const history = new PoolHistory([{ ...pool(10, 1), crf: 0n }]);
    expect(stakeAt(history, lpt(5), 10, 10)).toBe(lpt(5));
  });
});

describe("fees around a claim", () => {
  // 0.1 ETH per 100 LPT in round 11 and again in 12.
  const milli = PRECISE / 1000n;
  const pools = (extra: Partial<PoolPoint> = {}) =>
    new Map([
      [
        D,
        new PoolHistory([
          pool(10, 1),
          pool(11, 1, { cff: milli, ...extra }),
          pool(12, 1, { cff: 2n * milli }),
        ]),
      ],
    ]);
  const run = (id: string, fees: bigint, extra?: Partial<PoolPoint>) =>
    computeAccount({
      account: {
        id,
        delegate: D,
        bondedAmount: lpt(100),
        fees,
        lastClaimRound: 11,
      },
      snapshots: [
        { account: id, delegate: D, round: 10, bondedAmount: lpt(100) },
        { account: id, delegate: D, round: 11, bondedAmount: lpt(100) },
      ],
      claims: [claimed({ account: id, round: 11, order: at(1100), fees })],
      pools: pools(extra),
      rounds: rounds(10, 12),
    });

  it("counts only what the claim paid in its round", () => {
    // 0.04 of the round's 0.1 ETH had come in by the claim.
    const paid = (E18 * 4n) / 100n;
    const result = run(A, paid);
    expect(result.series.map((p) => p.fees)).toEqual([0, 0.04, 0.1]);
    expect(result.pendingFees).toBe(paid + E18 / 10n);
  });

  it("splits a self-claim between own fees and commission, which isn't forfeited", () => {
    // 1 ETH in round 11, 50% kept: half the round's fees (0.05 own, 0.25
    // commission) had come in by the claim.
    const result = run(D, (E18 * 30n) / 100n, {
      fees: E18,
      feeShare: 500_000n,
      totalStake: lpt(500),
    });
    expect(result.series[1].feeCommission).toBeCloseTo(0.5, 9);
    expect(result.series[1].fees).toBeCloseTo(0.55, 9);
  });

  it("counts the fees staked commission earned, but not as fee cut", () => {
    // 1 LPT of commission from round 11 is staked through round 12's 1 ETH
    // of fees, half of it kept: 0.5 · 1/1000 earned by the commission.
    const history = new PoolHistory([
      pool(10, 1),
      pool(11, 1, {
        rewardTokens: lpt(10),
        rewardCut: 100_000n,
        totalStake: lpt(1000),
      }),
      pool(12, 1, { fees: E18, feeShare: 500_000n, totalStake: lpt(1000) }),
    ]);
    const { series } = computeAccount({
      account: {
        id: D,
        delegate: D,
        bondedAmount: lpt(100),
        fees: 0n,
        lastClaimRound: 10,
      },
      snapshots: [
        { account: D, delegate: D, round: 10, bondedAmount: lpt(100) },
      ],
      pools: new Map([[D, history]]),
      rounds: rounds(10, 12),
    });
    expect(series[2].feeCommission).toBeCloseTo(0.5, 12);
    expect(series[2].fees).toBeCloseTo(0.5005, 12);
  });

  describe("a self-claim with commission staked", () => {
    // 1 LPT of commission from round 11. Round 12's 1 ETH, half of it kept,
    // pays 0.5 as fee cut, 0.05 on the 100 LPT and 0.0005 on the commission.
    const history = new PoolHistory([
      pool(10, 1),
      pool(11, 1, {
        rewardTokens: lpt(10),
        rewardCut: 100_000n,
        totalStake: lpt(1000),
      }),
      pool(12, 1, {
        cff: PRECISE / 2000n,
        fees: E18,
        feeShare: 500_000n,
        totalStake: lpt(1000),
      }),
    ]);
    const feesIn12 = (paid: number, claimBlock: number) =>
      computeAccount({
        account: {
          id: D,
          delegate: D,
          bondedAmount: lpt(101),
          fees: 0n,
          lastClaimRound: 12,
        },
        snapshots: [
          { account: D, delegate: D, round: 10, bondedAmount: lpt(100) },
          { account: D, delegate: D, round: 12, bondedAmount: lpt(101) },
        ],
        claims: [
          claimed({
            account: D,
            round: 12,
            order: at(claimBlock),
            rewards: lpt(1),
            fees: lpt(paid),
          }),
        ],
        rewardCalls: [{ delegate: D, round: 12, order: at(1200) }],
        pools: new Map([[D, history]]),
        rounds: rounds(10, 12),
      }).series[2].fees;

    it("keeps what the commission earned before a claim ahead of the reward call", () => {
      expect(feesIn12(0.5505, 1199)).toBeCloseTo(0.5505, 12);
      // Half the fees came first; the rest earns only the fee cut.
      expect(feesIn12(0.27525, 1199)).toBeCloseTo(0.52525, 12);
      expect(feesIn12(0, 1199)).toBeCloseTo(0.5, 12);
    });

    it("keeps earning on it after a claim that follows the reward call", () => {
      expect(feesIn12(0.27525, 1201)).toBeCloseTo(0.5255, 12);
    });
  });

  it("discounts fees by the factor the stake was bonded at", () => {
    const history = new PoolHistory([
      pool(10, 2, { cff: milli }),
      pool(11, 2.2, { cff: 3n * milli }),
    ]);
    const result = computeAccount({
      account: {
        id: A,
        delegate: D,
        bondedAmount: lpt(100),
        fees: 0n,
        lastClaimRound: 10,
      },
      snapshots: [
        { account: A, delegate: D, round: 10, bondedAmount: lpt(100) },
      ],
      pools: new Map([[D, history]]),
      rounds: rounds(10, 11),
    });
    expect(result.pendingFees).toBe(E18 / 10n);
    expect(result.series[1].fees).toBeCloseTo(0.1, 9);
  });
});

describe("computePortfolio", () => {
  it("sums accounts and recomputes network share on the total", () => {
    const pools = new Map([
      [D, new PoolHistory([pool(10, 1), pool(11, 1.01)])],
    ]);
    const B = "0xbob";
    const result = computePortfolio({
      accounts: [
        {
          id: A,
          delegate: D,
          bondedAmount: lpt(100),
          fees: 0n,
          lastClaimRound: 10,
        },
        {
          id: B,
          delegate: D,
          bondedAmount: lpt(303),
          fees: 0n,
          lastClaimRound: 11,
        },
      ],
      snapshots: [
        { account: A, delegate: D, round: 10, bondedAmount: lpt(100) },
        { account: B, delegate: D, round: 11, bondedAmount: lpt(303) },
      ],
      pools,
      rounds: rounds(10, 11, 2000),
    });
    expect(result.series.map((p) => +p.stake.toFixed(6))).toEqual([100, 404]);
    expect(result.series[1].rewards).toBeCloseTo(1, 6); // Bob bonded in round 11
    expect(result.series[1].share).toBeCloseTo(20.2, 6);
    expect(result.pendingStake).toBe(lpt(404));
  });
});

describe("derived metrics", () => {
  it("measures round length from start timestamps", () => {
    expect(averageRoundSeconds(rounds(1, 10))).toBe(80_000);
  });

  it("annualizes a trailing per-round rate", () => {
    const series = [100, 101, 102.01, 103.0301].map((stake, i) => ({
      round: i,
      ts: i,
      stake,
      rewards: i === 0 ? 0 : stake - stake / 1.01,
      commission: 0,
      fees: 0,
      feeCommission: 0,
      share: null,
    }));
    const rate = trailingRoundRate(series);
    expect(rate).toBeCloseTo(0.01, 9);
    expect(annualize(0.01, 365 * 86400)).toBeCloseTo(1, 9);
    expect(projectEarnings(100, 0.01, 2, 86400)).toBeCloseTo(2.01, 9);
  });

  it("keeps an orchestrator's commission out of its yield", () => {
    // A 2 LPT self-bond that earns 0.2% a round on its own stake and 1.5 LPT
    // a round of reward-cut commission from its delegators.
    const series = Array.from({ length: 31 }, (_, i) => ({
      round: i,
      ts: i,
      stake: 2,
      rewards: i === 0 ? 0 : 0.004 + 1.5,
      commission: i === 0 ? 0 : 1.5,
      fees: 0,
      feeCommission: 0,
      share: null,
    }));
    const rate = trailingRoundRate(series);
    expect(rate).toBeCloseTo(0.002, 9);
    expect(trailingCommission(series)).toBeCloseTo(1.5, 9);
    // One year of 1-day rounds: stake compounds, commission accrues flat.
    const year = projectEarnings(2, rate, 365, 86400, 1.5);
    expect(year).toBeCloseTo(2 * (Math.pow(1.002, 365) - 1) + 1.5 * 365, 6);
    expect(annualize(rate, 86400)).toBeLessThan(200);
  });

  it("annualizes fees per LPT staked as a simple rate, valued in LPT", () => {
    // 1,000 LPT staked earning 0.01 ETH a round: 0.00001 ETH per LPT.
    const series = Array.from({ length: 31 }, (_, i) => ({
      round: i,
      ts: i,
      stake: 1000,
      rewards: 0,
      commission: 0,
      fees: i === 0 ? 0 : 0.01,
      feeCommission: 0,
      share: null,
    }));
    const rate = trailingFeeRate(series);
    expect(rate).toBeCloseTo(0.00001, 12);
    // 365 one-day rounds at 200 LPT per ETH: 0.00001 × 200 × 365 = 73%.
    expect(annualizeFees(rate, 86400, 200)).toBeCloseTo(73, 6);
    expect(annualizeFees(rate, 86400, 0)).toBe(0);
  });

  it("keeps an orchestrator's fee cut out of its fee yield", () => {
    // A 100 LPT self-bond: 0.001 ETH a round on its own stake, plus a 0.05
    // ETH fee cut from every job its pool did. Counted against its own bond,
    // the cut alone would read as 18,250% at 200 LPT per ETH.
    const series = Array.from({ length: 31 }, (_, i) => ({
      round: i,
      ts: i,
      stake: 100,
      rewards: 0,
      commission: 0,
      fees: i === 0 ? 0 : 0.001 + 0.05,
      feeCommission: i === 0 ? 0 : 0.05,
      share: null,
    }));
    const rate = trailingFeeRate(series);
    expect(rate).toBeCloseTo(0.00001, 12);
    expect(annualizeFees(rate, 86400, 200)).toBeCloseTo(73, 6);
  });
});

describe("averageStakeSince", () => {
  const point = (ts: number, stake: number) => ({
    round: ts,
    ts,
    stake,
    rewards: 0,
    commission: 0,
    fees: 0,
    feeCommission: 0,
    share: 0,
  });

  it("averages the stake across the period's rounds", () => {
    const series = [point(1, 100), point(2, 100), point(3, 400)];
    expect(averageStakeSince(series, 0)).toBe(200);
  });

  it("counts a deposit from when it arrived, not from the start", () => {
    // 20 LPT, then 25,000 added: the start stake would make 1,864 earned
    // look like 9,000%.
    const series = [
      point(1, 20),
      point(2, 25_000),
      point(3, 25_000),
      point(4, 25_000),
    ];
    const avg = averageStakeSince(series, 0);
    expect(avg).toBe(18_755);
    expect((1_864 / avg) * 100).toBeCloseTo(9.94, 2);
  });

  it("skips rounds before the period and rounds with no stake", () => {
    const series = [point(1, 999), point(5, 0), point(6, 300), point(7, 500)];
    expect(averageStakeSince(series, 5)).toBe(400);
  });

  it("is 0 when nothing was staked", () => {
    expect(averageStakeSince([point(1, 0)], 0)).toBe(0);
    expect(averageStakeSince([], 0)).toBe(0);
  });
});
