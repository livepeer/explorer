import { formatRate, parseRate, ratesBlocker, type RatesState } from "./manage";

describe("parseRate", () => {
  it.each([
    ["0", 0],
    ["10", 100_000],
    ["12.5", 125_000],
    ["12.", 120_000],
    [".5", 5_000],
    ["0.0001", 1],
    // 0.29 * 10000 is 2899.9999… as a float.
    ["0.29", 2_900],
    ["100", 1_000_000],
  ])("reads %s%%", (typed, rate) => {
    expect(parseRate(typed)).toBe(rate);
  });

  it.each(["", ".", "100.0001", "101", "-1", "1e1", "0.00001", "ten"])(
    "refuses %p",
    (typed) => {
      expect(parseRate(typed)).toBeNull();
    }
  );

  it("round-trips what's on-chain", () => {
    for (const rate of [0, 1, 2_900, 125_000, 333_333, 999_999, 1_000_000]) {
      expect(parseRate(formatRate(rate))).toBe(rate);
    }
  });
});

describe("ratesBlocker", () => {
  const ready: RatesState = {
    registered: true,
    active: true,
    lastRewardRound: 4000,
    currentRound: 4000,
    roundInitialized: true,
    roundLocked: false,
  };

  it("allows a change once reward is called", () => {
    expect(ratesBlocker(ready)).toBeNull();
  });

  it("holds an active orchestrator until it calls reward", () => {
    expect(ratesBlocker({ ...ready, lastRewardRound: 3999 })).toBe(
      "reward_not_called"
    );
  });

  it("doesn't ask an inactive one to call reward", () => {
    expect(
      ratesBlocker({ ...ready, active: false, lastRewardRound: 12 })
    ).toBeNull();
  });

  it("names the round being locked before the reward call", () => {
    expect(
      ratesBlocker({ ...ready, roundLocked: true, lastRewardRound: 3999 })
    ).toBe("round_locked");
  });

  it("waits for the round to be started", () => {
    expect(ratesBlocker({ ...ready, roundInitialized: false })).toBe(
      "round_not_started"
    );
  });

  it("needs the orchestrator's own stake", () => {
    expect(ratesBlocker({ ...ready, registered: false })).toBe("unregistered");
  });
});
