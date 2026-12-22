import {
  activeSetEntry,
  hasRates,
  queuedSetup,
  type SetupState,
  type SetupStep,
  setupSteps,
  setupTerms,
} from "./setup";

const fresh: SetupState = {
  registered: false,
  amount: 100n,
  allowance: 0n,
  rates: { cut: 100_000, share: 50_000 },
  ratesNow: { cut: 0, share: 0 },
  ratesSet: false,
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
    expect(
      left({ ratesSet: true, ratesNow: { cut: 100_000, share: 50_000 } })
    ).toEqual(["approve", "stake", "caller"]);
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

describe("setupSteps, with rates of zero", () => {
  const zeros = {
    registered: true,
    caller: false,
    rates: { cut: 0, share: 0 },
  };

  it("sets them the first time, so the setup counts as finished", () => {
    expect(left(zeros)).toEqual(["rates"]);
    expect(left({ ...zeros, done: done("rates") })).toEqual([]);
  });

  it("leaves them alone once they've been set", () => {
    expect(left({ ...zeros, ratesSet: true })).toEqual([]);
  });
});

describe("activeSetEntry", () => {
  const set = (...stakes: number[]) =>
    stakes.map((stake, i) => ({ id: `o${i}`, stake }));

  it("lets anyone with stake in while there's room", () => {
    expect(activeSetEntry({ others: set(50, 40), size: 3, total: 1 })).toEqual({
      enters: true,
      threshold: 0,
    });
  });

  it("takes more than the smallest member once full", () => {
    const full = { others: set(50, 10, 40), size: 3 };
    expect(activeSetEntry({ ...full, total: 10 }).enters).toBe(false);
    expect(activeSetEntry({ ...full, total: 10.1 }).enters).toBe(true);
    expect(activeSetEntry({ ...full, total: 10 }).threshold).toBe(10);
  });

  it("measures against the last place, if more are listed than fit", () => {
    expect(
      activeSetEntry({ others: set(50, 10, 40, 5), size: 3, total: 7 })
    ).toEqual({ enters: false, threshold: 10 });
  });

  it("takes moving stake off the orchestrator it leaves", () => {
    const full = { others: set(5000, 1000), size: 2, total: 600 };
    expect(activeSetEntry(full).enters).toBe(false);
    expect(
      activeSetEntry({ ...full, moving: { from: "o1", amount: 600 } })
    ).toEqual({ enters: true, threshold: 400 });
  });
});

describe("queuedSetup", () => {
  const ME = "0x1111111111111111111111111111111111111111";
  const OTHER = "0xb29178bd5e0da702ab69129048af7b9fcf222026";
  const LPT = 10n ** 18n;
  const approve = { kind: "approve", amount: LPT } as const;
  const stake = { kind: "delegate", to: ME, amount: LPT } as const;
  const rates = {
    kind: "setRates",
    rewardCut: 100_000,
    feeShare: 500_000,
  } as const;
  const caller = { kind: "setRewardCaller", caller: OTHER } as const;

  it("reads a setup and what it would set", () => {
    const setup = queuedSetup([approve, stake, rates, caller], ME)!;
    expect(setup).toEqual({
      amount: LPT,
      rates: { cut: 100_000, share: 500_000 },
      caller: OTHER,
    });
    expect(setupTerms(setup, (a) => a)).toMatch(
      new RegExp(
        `^staking 1\\S* LPT from the wallet and any existing stake, 10% reward cut, 50% fee share, reward caller ${OTHER}$`
      )
    );
    // Signed a step at a time, the stake is queued on its own.
    expect(queuedSetup([approve, stake], ME)).toEqual({ amount: LPT });
  });

  it("says when only existing stake moves", () => {
    const setup = queuedSetup([{ ...stake, amount: 0n }, rates], ME)!;
    expect(setupTerms(setup, (a) => a)).toBe(
      "staking all of its existing stake, 10% reward cut, 50% fee share"
    );
  });

  it("isn't one if it does anything else", () => {
    const withdraw = { kind: "withdrawFees", amount: 5n } as const;
    const moved = { kind: "delegate", to: OTHER, amount: 0n } as const;
    expect(queuedSetup([stake, rates, withdraw], ME)).toBeNull();
    expect(queuedSetup([stake, rates, moved], ME)).toBeNull();
    expect(
      queuedSetup([stake, rates, { ...rates, rewardCut: 1_000_000 }], ME)
    ).toBeNull();
    expect(queuedSetup([moved, rates], ME)).toBeNull();
    expect(queuedSetup([rates, caller], ME)).toBeNull();
    // More approved than staked would be left over.
    expect(
      queuedSetup([{ ...approve, amount: LPT + 1n }, stake, rates], ME)
    ).toBeNull();
  });
});
