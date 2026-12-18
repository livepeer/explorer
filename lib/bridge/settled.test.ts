/** @jest-environment jsdom */
import {
  settle,
  takeSettledDeposits,
  waitFor,
  watchDeposit,
  type Watched,
} from "./settled";
import type { DepositStatus, TrackedDeposit } from "./types";

const TX = `0x${"ab".repeat(32)}` as const;
const SENT = 1_700_000_000;

const deposit = (status: DepositStatus, l1Tx = TX): TrackedDeposit => ({
  l1Tx,
  from: "0x1",
  to: "0x2",
  amount: "1",
  sentAt: SENT,
  status,
});
const watching = (seen: Watched["seen"] = []): Watched[] => [
  { tx: TX, sentAt: SENT, seen },
];

describe("waitFor", () => {
  it("rounds the wait to a short list", () => {
    expect([0, 899, 900, 3599, 3600, 86_400].map(waitFor)).toEqual([
      "under_15m",
      "under_15m",
      "15m_to_1h",
      "15m_to_1h",
      "over_1h",
      "over_1h",
    ]);
  });
});

describe("settle", () => {
  it("counts an arrival once, then forgets the deposit", () => {
    const r = settle(watching(), [deposit("arrived")], SENT + 600);
    expect(r.settled).toEqual([{ status: "arrived", wait: "under_15m" }]);
    expect(r.watched).toEqual([]);
  });

  it("keeps watching a deposit that needs a retry, and counts that once", () => {
    const first = settle(watching(), [deposit("retry")], SENT + 1200);
    expect(first.settled).toEqual([{ status: "retry", wait: "15m_to_1h" }]);
    const again = settle(first.watched, [deposit("retry")], SENT + 1300);
    expect(again.settled).toEqual([]);
    const after = settle(again.watched, [deposit("arrived")], SENT + 7200);
    expect(after.settled).toEqual([{ status: "arrived", wait: "over_1h" }]);
    expect(after.watched).toEqual([]);
  });

  it("ends on failed or lapsed too", () => {
    for (const status of ["failed", "lapsed"] as const) {
      const r = settle(watching(["retry"]), [deposit(status)], SENT + 9000);
      expect(r.settled).toEqual([{ status, wait: "over_1h" }]);
      expect(r.watched).toEqual([]);
    }
  });

  it("waits while it's processing or not reported yet", () => {
    const r = settle(watching(), [deposit("processing")], SENT + 60);
    expect(r).toEqual({ watched: watching(), settled: [] });
    expect(settle(watching(), [], SENT + 60).watched).toEqual(watching());
  });

  it("only counts deposits sent from here", () => {
    const other = deposit("arrived", `0x${"cd".repeat(32)}`);
    expect(settle([], [other], SENT + 60).settled).toEqual([]);
  });

  it("gives up on one never reported", () => {
    expect(settle(watching(), [], SENT + 15 * 86_400).watched).toEqual([]);
  });
});

describe("takeSettledDeposits", () => {
  beforeEach(() => localStorage.clear());

  it("remembers across reads, matching the transaction in any case", () => {
    watchDeposit(TX.toUpperCase().replace("0X", "0x"), SENT);
    expect(takeSettledDeposits([deposit("processing")], SENT + 60)).toEqual([]);
    expect(takeSettledDeposits([deposit("arrived")], SENT + 60)).toEqual([
      { status: "arrived", wait: "under_15m" },
    ]);
    expect(takeSettledDeposits([deposit("arrived")], SENT + 90)).toEqual([]);
  });

  it("drops malformed entries instead of throwing", () => {
    localStorage.setItem(
      "livepeer-explorer.bridge-deposits-sent",
      JSON.stringify([
        null,
        { sentAt: SENT },
        { tx: TX, sentAt: SENT },
        { tx: TX, sentAt: SENT, seen: ["nope"] },
        { tx: TX, sentAt: SENT, seen: [] },
      ])
    );
    expect(takeSettledDeposits([deposit("arrived")], SENT + 60)).toEqual([
      { status: "arrived", wait: "under_15m" },
    ]);
    expect(() => watchDeposit(TX, SENT)).not.toThrow();
  });

  it("counts nothing it couldn't record, so it isn't counted again", () => {
    watchDeposit(TX, SENT);
    const full = jest
      .spyOn(Storage.prototype, "setItem")
      .mockImplementation(() => {
        throw new Error("QuotaExceededError");
      });
    expect(takeSettledDeposits([deposit("arrived")], SENT + 60)).toEqual([]);
    full.mockRestore();
    expect(takeSettledDeposits([deposit("arrived")], SENT + 60)).toEqual([
      { status: "arrived", wait: "under_15m" },
    ]);
  });

  it("does nothing when storage can't be read", () => {
    localStorage.setItem("livepeer-explorer.bridge-deposits-sent", "{oops");
    expect(takeSettledDeposits([deposit("arrived")], SENT)).toEqual([]);
  });
});
