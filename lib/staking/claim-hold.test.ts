import { claimHeld, claimHeldMessage, isClaimHeldError } from "./claim-hold";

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
