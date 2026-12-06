import { PollExtended } from "@lib/api/polls";
import { checkAddressEquality, fromWei } from "@utils/web3";
import { AccountQuery, PollChoice } from "apollo";

export type VotingResponse = {
  poll: PollExtended;
  delegateVote:
    | {
        __typename: "Vote";
        choiceID?: PollChoice;
        voteStake: string;
        nonVoteStake: string;
      }
    | undefined
    | null;
  vote:
    | {
        __typename: "Vote";
        choiceID?: PollChoice;
        voteStake: string;
        nonVoteStake: string;
      }
    | undefined
    | null;
  myAccount: AccountQuery;
};

export function getVotingPower(
  accountAddress: string,
  myAccount: VotingResponse["myAccount"],
  vote: VotingResponse["vote"],
  pendingStake?: string
) {
  const delegate = myAccount?.delegator?.delegate;

  // if account is a delegate its voting power is its total stake minus its delegators' vote stake (nonVoteStake)
  // The wallet address is checksummed and the subgraph id is lowercase, so the
  // two are compared case-insensitively.
  if (delegate && checkAddressEquality(accountAddress, delegate.id)) {
    if (vote?.voteStake) {
      return +vote.voteStake - +vote?.nonVoteStake;
    }
    return (
      +delegate.totalStake - (vote?.nonVoteStake ? +vote?.nonVoteStake : 0)
    );
  }

  return fromWei(pendingStake ? pendingStake : "0");
}
