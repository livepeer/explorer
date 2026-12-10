import { paidFeeShare, rewardStats, selfPaid } from "@/lib/subgraph/network";

import {
  countedFeeShare,
  feeApr,
  feeShareRaised,
  MIN_HISTORY,
  rankByYield,
} from "./ranking";

const ROUND_SECONDS = 86400;
const CUR = 1000;
const GROSS = 0.0004; // reward per LPT per round, before the cut

/** A window of pools where `cutAt(round)` is the cut (%) in force. */
function pools(cutAt: (round: number) => number, rounds = 30) {
  let crf = 10n ** 27n;
  const out: Parameters<typeof rewardStats>[0] = [];
  for (let r = CUR - rounds; r < CUR; r++) {
    const cut = cutAt(r);
    const perRound = GROSS * (1 - cut / 100);
    crf += (crf * BigInt(Math.round(perRound * 1e12))) / 10n ** 12n;
    out.push({
      round: { id: String(r) },
      rewardTokens: "1",
      rewardCut: String(cut * 1e4),
      cumulativeRewardFactor: crf.toString(),
    });
  }
  return out;
}

const stats = (cutAt: (r: number) => number, cutNow: number, rounds = 30) =>
  rewardStats(pools(cutAt, rounds), CUR, ROUND_SECONDS, cutNow);

describe("rewardStats", () => {
  it("expects what it realised when the cut held steady", () => {
    const s = stats(() => 10, 10);
    expect(s.forwardApr).toBeCloseTo(s.realizedApr!, 6);
    expect(s.cutRaisedFrom).toBeNull();
    expect(s.historyRounds).toBe(30);
  });

  it("expects less than it realised after a cut raise", () => {
    const s = stats((r) => (r < CUR - 5 ? 5 : 50), 50);
    expect(s.cutRaisedFrom).toBe(5);
    expect(s.forwardApr!).toBeLessThan(s.realizedApr! * 0.6);
    // Close to what a steady 50% cut would have paid.
    expect(s.forwardApr!).toBeCloseTo(stats(() => 50, 50).realizedApr!, 0);
  });

  it("doesn't credit a lowered cut before it has paid out", () => {
    const s = stats((r) => (r < CUR - 5 ? 50 : 5), 5);
    expect(s.forwardApr).toBeCloseTo(s.realizedApr!, 6);
    expect(s.cutRaisedFrom).toBeNull();
  });

  it("expects nothing from a 100% cut", () => {
    const s = stats(() => 100, 100);
    expect(s.realizedApr).toBe(0);
    expect(s.forwardApr).toBe(0);
  });

  it("counts the rounds it has been active", () => {
    expect(stats(() => 10, 10, 8).historyRounds).toBe(8);
  });
});

describe("rankByYield", () => {
  const o = (
    id: string,
    forwardApr: number | null,
    totalStake: number,
    historyRounds = 30
  ) => ({
    id,
    forwardApr,
    totalStake,
    historyRounds,
  });

  it("sets orchestrators aside from the ranking, largest first", () => {
    const { ranked, fresh, aside } = rankByYield(
      [o("a", 10, 1), o("b", 12, 5), o("c", 11, 1), o("d", null, 9, 0)],
      (x) => x.id === "b" || x.id === "d"
    );
    expect(ranked.map((x) => x.id)).toEqual(["c", "a"]);
    expect(fresh).toEqual([]);
    expect(aside.map((x) => x.id)).toEqual(["d", "b"]);
  });

  it("sets nothing aside unless asked", () => {
    expect(rankByYield([o("a", 10, 1)]).aside).toEqual([]);
  });

  it("puts the best expected yield first", () => {
    const { ranked } = rankByYield([
      o("a", 10, 1),
      o("b", 12, 1),
      o("c", 11, 1),
    ]);
    expect(ranked.map((x) => x.id)).toEqual(["b", "c", "a"]);
  });

  it("breaks near-ties toward the smaller orchestrator", () => {
    const { ranked } = rankByYield([
      o("big", 12.02, 900_000),
      o("small", 12.0, 40_000),
      o("lower", 11.5, 10_000),
    ]);
    expect(ranked.map((x) => x.id)).toEqual(["small", "big", "lower"]);
  });

  it("keeps orchestrators without enough history apart", () => {
    const { ranked, fresh } = rankByYield([
      o("old", 10, 1),
      o("new", 30, 5, MIN_HISTORY - 1),
      o("unknown", null, 9),
    ]);
    expect(ranked.map((x) => x.id)).toEqual(["old"]);
    expect(fresh.map((x) => x.id)).toEqual(["unknown", "new"]);
  });
});

describe("feeApr", () => {
  const base = {
    ninetyDayVolumeETH: 9,
    selfPaidFees90: 0,
    feeShare: 50,
    paidFeeShare: 50,
    totalStake: 100_000,
  };

  it("annualises delegators' share of 90 days of fees, in LPT", () => {
    // 9 ETH × 50% × 500 LPT/ETH = 2,250 LPT in 90 days on 100k stake.
    expect(feeApr(base, 500)).toBeCloseTo(2.25 * (365 / 90), 6);
  });

  it("leaves out fees it paid itself", () => {
    expect(feeApr({ ...base, selfPaidFees90: 6 }, 500)).toBeCloseTo(
      feeApr({ ...base, ninetyDayVolumeETH: 3 }, 500),
      9
    );
  });

  it("doesn't credit a raised fee share before it has paid out", () => {
    // Fees were paid out at 1%; the share went to 50% today.
    const raised = { ...base, paidFeeShare: 1 };
    expect(countedFeeShare(raised)).toBe(1);
    expect(feeShareRaised(raised)).toBe(true);
    expect(feeApr(raised, 500)).toBeCloseTo(
      feeApr({ ...base, feeShare: 1, paidFeeShare: 1 }, 500),
      9
    );
  });

  it("counts a lowered fee share at once", () => {
    const lowered = { ...base, feeShare: 10, paidFeeShare: 50 };
    expect(countedFeeShare(lowered)).toBe(10);
    expect(feeShareRaised(lowered)).toBe(false);
    expect(feeApr(lowered, 500)).toBeCloseTo(feeApr(base, 500) / 5, 9);
  });

  it("falls back to today's share when payouts weren't read", () => {
    const unread = { ...base, paidFeeShare: null };
    expect(feeApr(unread, 500)).toBeCloseTo(feeApr(base, 500), 9);
    expect(feeShareRaised(unread)).toBe(false);
  });

  it("lets fees separate orchestrators tied on rewards", () => {
    const { ranked } = rankByYield([
      {
        id: "idle",
        forwardApr: 30,
        feeApr: 0,
        totalStake: 1,
        historyRounds: 30,
      },
      {
        id: "busy",
        forwardApr: 30,
        feeApr: 1.2,
        totalStake: 9,
        historyRounds: 30,
      },
    ]);
    expect(ranked.map((x) => x.id)).toEqual(["busy", "idle"]);
  });
});

describe("paidFeeShare", () => {
  let n = 0;
  const pool = (fees: string, sharePct: number, round = String(++n)) => ({
    round: { id: round },
    fees,
    feeShare: String(sharePct * 1e4),
  });

  it("weights each round's share by that round's fees", () => {
    // 9 ETH at 1%, then 1 ETH at 50%: 0.59 ETH of 10 reached delegators.
    expect(paidFeeShare([pool("9", 1), pool("1", 50)])).toBeCloseTo(5.9, 9);
  });

  it("is the share itself when it never changed", () => {
    expect(paidFeeShare([pool("2", 25), pool("0.5", 25)])).toBeCloseTo(25, 9);
  });

  it("leaves out fees it paid itself, round by round", () => {
    // 9 ETH from gateways at 1%, then 1 ETH it paid itself at 50%: only
    // the 9 ETH reached delegators' pools, all at 1%.
    const pools = [pool("9", 1, "10"), pool("1", 50, "11")];
    expect(paidFeeShare(pools, new Map([["11", 1]]))).toBeCloseTo(1, 9);
    // Its fee yield counts those 9 ETH at 1%, not at the 5.9% average.
    const o = {
      ninetyDayVolumeETH: 10,
      selfPaidFees90: 1,
      feeShare: 50,
      paidFeeShare: paidFeeShare(pools, new Map([["11", 1]])),
      totalStake: 100_000,
    };
    expect(feeApr(o, 500)).toBeCloseTo(
      ((9 * 0.01 * 500) / 100_000) * (365 / 90) * 100,
      9
    );
  });

  it("is unknown when every fee was self-paid", () => {
    expect(paidFeeShare([pool("1", 50, "7")], new Map([["7", 1]]))).toBeNull();
  });

  it("is unknown without fees", () => {
    expect(paidFeeShare([])).toBeNull();
    expect(paidFeeShare([pool("0", 50)])).toBeNull();
  });
});

describe("selfPaid", () => {
  const t = (
    id: string,
    from: string,
    to: string,
    eth: string,
    round = "100",
    timestamp = 2_000
  ) => ({
    id,
    faceValue: eth,
    timestamp,
    round: { id: round },
    sender: { id: from },
    recipient: { id: to },
  });

  it("totals only tickets an address sent to itself, by round", () => {
    const out = selfPaid(
      [
        t("1", "0xa", "0xa", "1.5"),
        t("2", "0xa", "0xb", "4"),
        t("3", "0xa", "0xa", "0.5"),
        t("4", "0xa", "0xa", "2", "101"),
      ],
      1_000
    );
    expect(out.get("0xa")?.byRound.get("100")).toBe(2);
    expect(out.get("0xa")?.byRound.get("101")).toBe(2);
    expect(out.get("0xa")?.total).toBe(4);
    expect(out.has("0xb")).toBe(false);
  });

  it("keeps the cutoff's round whole, but totals only after the cutoff", () => {
    // Round 100 straddles the cutoff at 1,000: its pool holds both tickets,
    // the fee volume only the later one.
    const out = selfPaid(
      [
        t("1", "0xa", "0xa", "1", "100", 900),
        t("2", "0xa", "0xa", "3", "100", 1_100),
      ],
      1_000
    );
    expect(out.get("0xa")?.byRound.get("100")).toBe(4);
    expect(out.get("0xa")?.total).toBe(3);
  });
});
