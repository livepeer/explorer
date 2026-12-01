import { getVotingPower, VotingResponse } from "./voting";

const ORCHESTRATOR = "0x5aeda56215b167893e80b4fe645ba6d5bab767de";
const ORCHESTRATOR_CHECKSUMMED = "0x5AEDA56215b167893e80B4fE645BA6d5Bab767DE";
const DELEGATOR_CHECKSUMMED = "0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359";

const accountDelegatedTo = (delegateId: string, totalStake: string) =>
  ({
    delegator: { delegate: { id: delegateId, totalStake } },
  } as unknown as VotingResponse["myAccount"]);

const vote = (voteStake: string, nonVoteStake: string) =>
  ({ voteStake, nonVoteStake } as VotingResponse["vote"]);

describe("getVotingPower", () => {
  it("uses an orchestrator's total stake when the wallet address is checksummed", () => {
    const myAccount = accountDelegatedTo(ORCHESTRATOR, "12000");

    expect(
      getVotingPower(
        ORCHESTRATOR_CHECKSUMMED,
        myAccount,
        null,
        "69000000000000000000"
      )
    ).toBe(12000);
  });

  it("subtracts stake that the orchestrator's delegators voted with themselves", () => {
    const myAccount = accountDelegatedTo(ORCHESTRATOR, "12000");

    expect(
      getVotingPower(ORCHESTRATOR_CHECKSUMMED, myAccount, vote("", "2000"))
    ).toBe(10000);
    expect(
      getVotingPower(ORCHESTRATOR_CHECKSUMMED, myAccount, vote("11500", "2000"))
    ).toBe(9500);
  });

  it("uses a delegator's own pending stake", () => {
    const myAccount = accountDelegatedTo(ORCHESTRATOR, "12000");

    expect(
      getVotingPower(
        DELEGATOR_CHECKSUMMED,
        myAccount,
        null,
        "69000000000000000000"
      )
    ).toBe("69");
  });

  it("returns zero when there is no wallet or account", () => {
    expect(getVotingPower("", undefined as never, null)).toBe("0");
    expect(
      getVotingPower("", accountDelegatedTo(ORCHESTRATOR, "12000"), null)
    ).toBe("0");
  });
});
