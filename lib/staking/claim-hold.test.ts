import {
  claimHeld,
  claimHeldMessage,
  isClaimHeldError,
  missesFeesMessage,
  missesRewardsMessage,
  settlesEarly,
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

describe("missesRewardsMessage", () => {
  it("names the orchestrator and when to act instead", () => {
    expect(missesRewardsMessage("o.eth")).toMatch(
      /^o\.eth hasn't called reward.*later fees\. Wait until it has to keep the rewards\.$/
    );
  });
});

describe("missesFeesMessage", () => {
  it("says who misses them, in one line", () => {
    expect(missesFeesMessage({ you: true, left: "5h 2m" })).toBe(
      "You'll miss your share of fees earned in the rest of this round (about 5h 2m left)."
    );
    expect(missesFeesMessage({ you: true, receiver: "Cold wallet" })).toBe(
      "You and Cold wallet will each miss your share of fees earned in the rest of this round."
    );
    expect(missesFeesMessage({ you: false, receiver: "Cold wallet" })).toBe(
      "Cold wallet will miss its share of fees earned in the rest of this round."
    );
  });

  it("is nothing when nobody does", () => {
    expect(missesFeesMessage({ you: false })).toBeNull();
  });
});
