import {
  claimHeld,
  claimHeldMessage,
  isClaimHeldError,
  missesFeesMessage,
  missesRewardsMessage,
  receiverMissesFeesMessage,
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

const transfer = { doing: "Transferring", verb: "transfer" };

describe("missesRewardsMessage", () => {
  it("says why, what it costs and when to act instead", () => {
    expect(missesRewardsMessage(transfer, "o.eth")).toBe(
      "Transferring collects your earnings, which happens once per round, and o.eth hasn't called reward yet. You'd miss this round's rewards and later fees. Wait until it has to keep the rewards."
    );
  });
});

describe("missesFeesMessage", () => {
  it("says why, what it costs and when to act instead", () => {
    expect(
      missesFeesMessage(transfer, {
        you: true,
        receiver: "Cold wallet",
        left: "15h",
        advise: true,
      })
    ).toBe(
      "Transferring collects both wallets' earnings, which happens once per round. Fees that come in before the next round (in about 15h) won't count, so transfer closer to then to miss less."
    );
  });

  it("names whose earnings are collected", () => {
    expect(missesFeesMessage(transfer, { you: true })).toBe(
      "Transferring collects your earnings, which happens once per round. Fees that come in before the next round won't count."
    );
    expect(
      missesFeesMessage(transfer, { you: false, receiver: "Cold wallet" })
    ).toMatch(/^Transferring collects Cold wallet's earnings/);
  });

  it("is nothing when nobody's are", () => {
    expect(missesFeesMessage(transfer, { you: false })).toBeNull();
  });
});

describe("receiverMissesFeesMessage", () => {
  it("adds the receiver to a warning", () => {
    expect(receiverMissesFeesMessage("Cold wallet", "15h")).toBe(
      "It also collects Cold wallet's earnings, so fees that come in before the next round (in about 15h) won't count for it."
    );
  });
});
