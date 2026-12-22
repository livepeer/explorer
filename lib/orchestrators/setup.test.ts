import {
  activeSetEntry,
  hasRates,
  type SetupState,
  type SetupStep,
  setupSteps,
} from "./setup";

const fresh: SetupState = {
  registered: false,
  amount: 100n,
  allowance: 0n,
  rates: { cut: 100_000, share: 50_000 },
  ratesNow: { cut: 0, share: 0 },
  caller: true,
  done: new Set(),
};
const left = (s: Partial<SetupState>) =>
  setupSteps({ ...fresh, ...s })
    .filter((x) => !x.done)
    .map((x) => x.step);
const all = (s: Partial<SetupState>) =>
  setupSteps({ ...fresh, ...s }).map((x) => x.step);
const done = (...steps: SetupStep[]) => new Set(steps);

describe("setupSteps", () => {
  it("stakes before setting rates, which need stake", () => {
    expect(left({})).toEqual(["approve", "stake", "rates", "caller"]);
  });

  it("skips an approval that's already enough", () => {
    expect(left({ allowance: 100n })).toEqual(["stake", "rates", "caller"]);
    expect(left({ allowance: 99n })[0]).toBe("approve");
  });

  it("needs no approval to move stake that's already delegated", () => {
    expect(left({ amount: 0n })).toEqual(["stake", "rates", "caller"]);
  });

  it("leaves out the reward caller when none is entered", () => {
    expect(left({ caller: false })).toEqual(["approve", "stake", "rates"]);
  });

  it("picks up after staking, when opened again", () => {
    expect(all({ registered: true })).toEqual(["rates", "caller"]);
  });

  it("keeps the steps signed here, once the chain shows them", () => {
    const s = { registered: true, done: done("approve", "stake") };
    expect(all(s)).toEqual(["approve", "stake", "rates", "caller"]);
    expect(left(s)).toEqual(["rates", "caller"]);
  });

  it("doesn't ask for an approval again once the stake has spent it", () => {
    expect(left({ allowance: 0n, done: done("approve", "stake") })).toEqual([
      "rates",
      "caller",
    ]);
  });

  it("leaves rates alone when a returning orchestrator keeps them", () => {
    expect(left({ ratesNow: { cut: 100_000, share: 50_000 } })).toEqual([
      "approve",
      "stake",
      "caller",
    ]);
  });

  it("counts rates not chosen yet as still to set", () => {
    expect(left({ rates: { cut: null, share: null } })).toContain("rates");
  });

  it("has nothing left when everything is signed", () => {
    expect(left({ done: done("approve", "stake", "rates", "caller") })).toEqual(
      []
    );
  });
});

describe("hasRates", () => {
  it("tells rates that were set from ones that never were", () => {
    expect(hasRates({ cut: 0, share: 0 })).toBe(false);
    expect(hasRates({ cut: 0, share: 50_000 })).toBe(true);
    expect(hasRates({ cut: 100_000, share: 0 })).toBe(true);
  });
});

describe("activeSetEntry", () => {
  it("lets anyone with stake in while there's room", () => {
    expect(activeSetEntry({ stakes: [50, 40], size: 3, total: 1 })).toEqual({
      enters: true,
      threshold: 0,
    });
  });

  it("takes more than the smallest member once full", () => {
    const set = { stakes: [50, 10, 40], size: 3 };
    expect(activeSetEntry({ ...set, total: 10 }).enters).toBe(false);
    expect(activeSetEntry({ ...set, total: 10.1 }).enters).toBe(true);
    expect(activeSetEntry({ ...set, total: 10 }).threshold).toBe(10);
  });

  it("measures against the last place, if more are listed than fit", () => {
    expect(
      activeSetEntry({ stakes: [50, 10, 40, 5], size: 3, total: 7 })
    ).toEqual({ enters: false, threshold: 10 });
  });
});
