import { CurrentRoundInfo } from "@lib/api/types/get-current-round";
import { AVERAGE_L1_BLOCK_TIME } from "@lib/chains";
import { TranscoderStatus } from "apollo";

import {
  DelegationAction,
  getDelegationNote,
  getEarningsAtRisk,
  getRoundSecondsLeft,
} from "./useDelegationReview";

type Params = Parameters<typeof getEarningsAtRisk>[0];
type Delegator = NonNullable<Params["delegator"]>;

const currentRound = { __typename: "Round" as const, id: "101" };
const currentDelegate: NonNullable<Delegator["delegate"]> = {
  __typename: "Transcoder",
  id: "0x1111111111111111111111111111111111111111",
  active: true,
  status: TranscoderStatus.Registered,
  totalStake: "100",
  feeShare: "500000",
  rewardCut: "100000",
  ninetyDayVolumeETH: "1",
  lastRewardRound: { __typename: "Round", id: "100" },
};

const makeDelegator = (overrides: Partial<Delegator> = {}): Delegator => ({
  __typename: "Delegator",
  id: "0x2222222222222222222222222222222222222222",
  bondedAmount: "10",
  principal: "10",
  unbonded: "0",
  withdrawnFees: "0",
  startRound: "90",
  lastClaimRound: { __typename: "Round", id: "100" },
  delegate: currentDelegate,
  ...overrides,
});

const atRisk = (overrides: Partial<Params> = {}) =>
  getEarningsAtRisk({
    delegator: makeDelegator(),
    currentRound,
    ...overrides,
  });

describe("getEarningsAtRisk", () => {
  it("puts this round's rewards at risk before the orchestrator calls reward", () => {
    expect(atRisk()).toBe("rewards");
  });

  it("puts only later fees at risk once the orchestrator has called reward", () => {
    expect(
      atRisk({
        delegator: makeDelegator({
          delegate: { ...currentDelegate, lastRewardRound: currentRound },
        }),
      })
    ).toBe("fees");
  });

  it("treats a missing lastRewardRound as not yet rewarded", () => {
    expect(
      atRisk({
        delegator: makeDelegator({
          delegate: { ...currentDelegate, lastRewardRound: null },
        }),
      })
    ).toBe("rewards");
  });

  it("handles a delegator with no prior earnings claim", () => {
    expect(atRisk({ delegator: makeDelegator({ lastClaimRound: null }) })).toBe(
      "rewards"
    );
  });

  it("is null for fully unbonded stake", () => {
    expect(
      atRisk({
        delegator: makeDelegator({
          bondedAmount: "0",
          startRound: "0",
          delegate: null,
        }),
      })
    ).toBeNull();
  });

  it("is null once earnings have been collected this round", () => {
    expect(
      atRisk({ delegator: makeDelegator({ lastClaimRound: currentRound }) })
    ).toBeNull();
  });

  it("is null for pending stake that starts earning next round", () => {
    // Bonding in round 101 collects through 101 and starts earning in 102.
    expect(
      atRisk({
        delegator: makeDelegator({
          startRound: "102",
          lastClaimRound: currentRound,
        }),
      })
    ).toBeNull();
  });

  it("applies once pending stake starts earning in the current round", () => {
    expect(atRisk({ delegator: makeDelegator({ startRound: "101" }) })).toBe(
      "rewards"
    );
  });

  it("is null for an inactive orchestrator, which can't earn", () => {
    expect(
      atRisk({
        delegator: makeDelegator({
          delegate: { ...currentDelegate, active: false },
        }),
      })
    ).toBeNull();
  });

  it("is null before delegator data has loaded", () => {
    expect(atRisk({ delegator: null })).toBeNull();
  });

  it("is null before the current round has loaded", () => {
    expect(atRisk({ currentRound: null })).toBeNull();
  });
});

describe("getDelegationNote", () => {
  it("warns about rewards, naming the orchestrator", () => {
    expect(
      getDelegationNote({
        atRisk: "rewards",
        action: "redelegate",
        orchestrator: "novignis.eth",
        secondsLeft: 11 * 3600,
      })
    ).toEqual({
      tone: "warning",
      message:
        "Redelegating collects your earnings, which happens once per round, and novignis.eth hasn't called reward yet. You'd miss this round's rewards and later fees. Wait until it has to keep the rewards.",
    });
  });

  it("notes later fees with the time left and when to act instead", () => {
    expect(
      getDelegationNote({
        atRisk: "fees",
        action: "redelegate",
        orchestrator: "novignis.eth",
        secondsLeft: 11 * 3600 + 600,
      })
    ).toEqual({
      tone: "neutral",
      message:
        "Redelegating collects your earnings, which happens once per round. Fees that come in before the next round (in about 11h) won't count, so redelegate closer to then to miss less.",
    });
  });

  it("drops the advice with less than an hour left", () => {
    expect(
      getDelegationNote({
        atRisk: "fees",
        action: "withdrawFees",
        orchestrator: "novignis.eth",
        secondsLeft: 25 * 60,
      })?.message
    ).toBe(
      "Withdrawing collects your earnings, which happens once per round. Fees that come in before the next round (in about 25m) won't count."
    );
  });

  it.each([null, 30])(
    "drops the time when it's unknown or under a minute (%s)",
    (secondsLeft) => {
      expect(
        getDelegationNote({
          atRisk: "fees",
          action: "undelegate",
          orchestrator: "novignis.eth",
          secondsLeft,
        })?.message
      ).toBe(
        "Undelegating collects your earnings, which happens once per round. Fees that come in before the next round won't count."
      );
    }
  );

  it.each<[DelegationAction, string, string]>([
    ["delegate", "Delegating", "delegate"],
    ["moveStake", "Switching", "switch"],
    ["undelegate", "Undelegating", "undelegate"],
    ["redelegate", "Redelegating", "redelegate"],
    ["withdrawFees", "Withdrawing", "withdraw"],
  ])("names the %s action", (action, doing, verb) => {
    const message = getDelegationNote({
      atRisk: "fees",
      action,
      orchestrator: "novignis.eth",
      secondsLeft: 2 * 3600,
    })?.message;

    expect(message).toMatch(new RegExp(`^${doing} collects your earnings`));
    expect(message).toContain(`so ${verb} closer to then`);
  });

  it("is null when nothing is at risk", () => {
    expect(
      getDelegationNote({
        atRisk: null,
        action: "delegate",
        orchestrator: "novignis.eth",
      })
    ).toBeNull();
  });
});

describe("getRoundSecondsLeft", () => {
  const round: CurrentRoundInfo = {
    id: 101,
    startBlock: 1000,
    initialized: true,
    locked: false,
    roundLength: 100,
    currentL1Block: 1040,
    currentL2Block: 5000,
  };

  it("estimates the time left from the blocks remaining", () => {
    expect(getRoundSecondsLeft(round)).toBe(60 * AVERAGE_L1_BLOCK_TIME);
  });

  it("is zero once the round runs past its length", () => {
    expect(getRoundSecondsLeft({ ...round, currentL1Block: 1200 })).toBe(0);
  });

  it("is null before the round data loads or is initialized", () => {
    expect(getRoundSecondsLeft(null)).toBeNull();
    expect(getRoundSecondsLeft({ ...round, initialized: false })).toBeNull();
  });
});
