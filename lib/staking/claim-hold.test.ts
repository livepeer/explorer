import {
  claimHeld,
  claimHeldMessage,
  isClaimHeldError,
  receiverSettlesMessage,
  settlesEarly,
  settlesEarlyMessage,
} from "./claim-hold";

const held = {
  bonded: 10n,
  lastClaimRound: 99,
  currentRound: 100,
  orchestratorActive: true,
  lastRewardRound: 99,
};

describe("claimHeld", () => {
  it("holds a bonded wallet whose active orchestrator hasn't called reward", () => {
    expect(claimHeld(held)).toBe(true);
  });

  it("never holds an unbonded wallet", () => {
    expect(claimHeld({ ...held, bonded: 0n })).toBe(false);
  });

  it("never holds when the orchestrator isn't active", () => {
    expect(claimHeld({ ...held, orchestratorActive: false })).toBe(false);
  });

  it("lets it through once the orchestrator has called reward", () => {
    expect(claimHeld({ ...held, lastRewardRound: 100 })).toBe(false);
  });

  it("lets it through when the wallet has already claimed this round", () => {
    expect(claimHeld({ ...held, lastClaimRound: 100 })).toBe(false);
  });
});

describe("isClaimHeldError", () => {
  it("finds the revert reason in viem's message", () => {
    expect(
      isClaimHeldError(
        new Error("reverted with the following reason:\nILLEGAL_CLAIM_EARNINGS")
      )
    ).toBe(true);
    expect(isClaimHeldError(new Error("UNAUTHORIZED_BONDER"))).toBe(false);
  });
});

describe("claimHeldMessage", () => {
  it("names the orchestrator", () => {
    expect(claimHeldMessage("vires-in-numeris.eth")).toMatch(
      /^vires-in-numeris\.eth hasn't called reward yet this round\./
    );
  });
});

describe("settlesEarly", () => {
  it("gives up the rewards before the orchestrator calls reward", () => {
    expect(settlesEarly(held)).toBe("rewards");
  });

  it("gives up later fees once it has", () => {
    expect(settlesEarly({ ...held, lastRewardRound: 100 })).toBe("fees");
  });

  it("gives up later fees with an orchestrator that can't call it", () => {
    expect(settlesEarly({ ...held, orchestratorActive: false })).toBe("fees");
  });

  it("gives up nothing without stake, or settled this round already", () => {
    expect(settlesEarly({ ...held, bonded: 0n })).toBeNull();
    expect(settlesEarly({ ...held, lastClaimRound: 100 })).toBeNull();
  });
});

describe("settlesEarlyMessage", () => {
  it("names the orchestrator and what waiting avoids", () => {
    expect(settlesEarlyMessage("rewards", "o.eth")).toMatch(
      /^o\.eth hasn't called reward this round\..*avoids missing the rewards\.$/
    );
  });

  it("doesn't mention rewards when they're safe", () => {
    expect(settlesEarlyMessage("fees", "o.eth")).not.toMatch(/reward/);
    expect(receiverSettlesMessage("Cold wallet")).toContain("Cold wallet's");
  });
});
