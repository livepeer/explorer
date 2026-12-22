import {
  concat,
  encodeFunctionData,
  encodePacked,
  type Hex,
  maxUint256,
  pad,
  size,
  slice,
  toHex,
} from "viem";

import { bondingManager } from "@/lib/abis/BondingManager";
import { livepeerGovernor } from "@/lib/abis/LivepeerGovernor";
import { livepeerToken } from "@/lib/abis/LivepeerToken";

import {
  describeProposal as describeFrom,
  type LivepeerContracts,
  namedActions,
  onlyKnownPolls,
  unpackMultiSend,
} from "./proposals";

const BM = "0x35bcf3c30594191d53231e4ff333e8a770453e40";
const LPT = "0x289ba1701c2f088cf0faf8b3705246331cb8a839";
const GOV = "0xcfe4e2879b786c3aa075813f0e364bb5accb6aa0";
const MULTI_SEND = "0x40a2accbd92bca938b02010e17a5b8929b49130d";
const ORCH = "0xb29178bd5e0da702ab69129048af7b9fcf222026";
const ZERO = "0x0000000000000000000000000000000000000000";
const SAFE = "0x1111111111111111111111111111111111111111";
const contracts = { bondingManager: BM, token: LPT, governor: GOV };

const describeProposal = (
  call: { to: string; data: Hex; operation: 0 | 1; value?: bigint },
  known: LivepeerContracts
) => describeFrom({ value: 0n, ...call }, known, SAFE);

const bond = (amount: bigint) =>
  encodeFunctionData({
    abi: bondingManager,
    functionName: "bondWithHint",
    args: [amount, ORCH, ZERO, ZERO, ZERO, ZERO],
  });
const approve = (amount: bigint) =>
  encodeFunctionData({
    abi: livepeerToken,
    functionName: "approve",
    args: [BM, amount],
  });

const MULTI_SEND_ABI = [
  {
    type: "function",
    name: "multiSend",
    stateMutability: "payable",
    inputs: [{ name: "transactions", type: "bytes" }],
    outputs: [],
  },
] as const;

/** Pack calls the way Safe's MultiSend contract expects. */
function multiSend(
  calls: { to: string; data: Hex; operation?: 0 | 1; value?: bigint }[]
) {
  const packed = concat(
    calls.map((c) =>
      encodePacked(
        ["uint8", "address", "uint256", "uint256", "bytes"],
        [
          c.operation ?? 0,
          c.to as Hex,
          c.value ?? 0n,
          BigInt(size(c.data)),
          c.data,
        ]
      )
    )
  );
  return encodeFunctionData({
    abi: MULTI_SEND_ABI,
    functionName: "multiSend",
    args: [packed],
  });
}

const LPT_5K = 5000n * 10n ** 18n;

describe("describeProposal", () => {
  it("reads a delegation", () => {
    expect(
      describeProposal({ to: BM, data: bond(LPT_5K), operation: 0 }, contracts)
    ).toEqual([{ kind: "delegate", to: ORCH, amount: LPT_5K }]);
  });

  it("reads an orchestrator's settings", () => {
    const settings = (data: Hex) =>
      describeProposal({ to: BM, data, operation: 0 }, contracts);
    const caller = (address: Hex) =>
      encodeFunctionData({
        abi: bondingManager,
        functionName: "setRewardCaller",
        args: [address],
      });
    expect(settings(caller(ORCH))).toEqual([
      { kind: "setRewardCaller", caller: ORCH },
    ]);
    expect(settings(caller(ZERO))).toEqual([{ kind: "setRewardCaller" }]);
    expect(
      settings(
        encodeFunctionData({
          abi: bondingManager,
          functionName: "transcoder",
          args: [100_000n, 50_000n],
        })
      )
    ).toEqual([{ kind: "setRates", rewardCut: 100_000, feeShare: 50_000 }]);
  });

  it("unpacks an approve-and-delegate batch", () => {
    const data = multiSend([
      { to: LPT, data: approve(LPT_5K) },
      { to: BM, data: bond(LPT_5K) },
    ]);
    expect(unpackMultiSend(data)).toHaveLength(2);
    expect(
      describeProposal({ to: MULTI_SEND, data, operation: 1 }, contracts)
    ).toEqual([
      { kind: "approve", amount: LPT_5K },
      { kind: "delegate", to: ORCH, amount: LPT_5K },
    ]);
  });

  it("reads a treasury vote", () => {
    const data = encodeFunctionData({
      abi: livepeerGovernor,
      functionName: "castVote",
      args: [42n, 1],
    });
    expect(
      describeProposal({ to: GOV, data, operation: 0 }, contracts)
    ).toEqual([{ kind: "treasuryVote", proposal: 42n, support: 1 }]);
  });

  it("ignores approvals for anyone but the BondingManager", () => {
    const data = encodeFunctionData({
      abi: livepeerToken,
      functionName: "approve",
      args: [ORCH, maxUint256],
    });
    expect(
      describeProposal({ to: LPT, data, operation: 0 }, contracts)
    ).toEqual([]);
  });

  it("ignores calls to a lookalike contract", () => {
    expect(
      describeProposal({ to: ORCH, data: bond(1n), operation: 0 }, contracts)
    ).toEqual([]);
  });

  it("says nothing about a batch with unknown calls in it", () => {
    const data = multiSend([
      { to: BM, data: bond(LPT_5K) },
      { to: ORCH, data: "0xdeadbeef" },
    ]);
    expect(
      describeProposal({ to: MULTI_SEND, data, operation: 1 }, contracts)
    ).toEqual([]);
  });

  it("only reads a batch encoded the standard way", () => {
    const read = (data: Hex) =>
      describeProposal({ to: MULTI_SEND, data, operation: 1 }, contracts);
    const word = (n: number) => pad(toHex(n), { size: 32 });
    const shown = multiSend([{ to: BM, data: bond(LPT_5K) }]);
    const run = multiSend([{ to: ORCH, data: "0xdeadbeef" }]);
    expect(read(shown)).toHaveLength(1);
    // Two batches, with the offset pointing at the second: that's the one
    // the contract runs.
    const body = slice(shown, 36);
    expect(
      read(concat(["0x8d80ff0a", word(32 + size(body)), body, slice(run, 36)]))
    ).toEqual([]);
    // Data after the batch.
    expect(read(concat([shown, word(0)]))).toEqual([]);
  });

  it("says nothing about a batch cut short", () => {
    // A call that claims more data than the batch holds.
    const packed = encodePacked(
      ["uint8", "address", "uint256", "uint256", "bytes"],
      [0, BM, 0n, BigInt(size(bond(1n)) + 1), bond(1n)]
    );
    const data = encodeFunctionData({
      abi: MULTI_SEND_ABI,
      functionName: "multiSend",
      args: [packed],
    });
    expect(unpackMultiSend(data)).toBeNull();
  });

  it("says nothing about a call that sends ETH", () => {
    const call = { to: BM, data: bond(LPT_5K), value: 1n };
    expect(describeProposal({ ...call, operation: 0 }, contracts)).toEqual([]);
    expect(
      describeProposal(
        { to: MULTI_SEND, data: multiSend([call]), operation: 1 },
        contracts
      )
    ).toEqual([]);
  });

  it("only reads a fee withdrawal to the Safe itself", () => {
    const withdraw = (to: Hex) =>
      describeProposal(
        {
          to: BM,
          data: encodeFunctionData({
            abi: bondingManager,
            functionName: "withdrawFees",
            args: [to, 5n],
          }),
          operation: 0,
        },
        contracts
      );
    expect(withdraw(SAFE)).toEqual([{ kind: "withdrawFees", amount: 5n }]);
    expect(withdraw(ORCH)).toEqual([]);
  });

  it("ignores a direct delegatecall, whatever its calldata", () => {
    expect(
      describeProposal({ to: BM, data: bond(LPT_5K), operation: 1 }, contracts)
    ).toEqual([]);
  });

  it("only reads a batch delegatecalled to a real MultiSend", () => {
    const data = multiSend([{ to: BM, data: bond(LPT_5K) }]);
    expect(
      describeProposal({ to: ORCH, data, operation: 1 }, contracts)
    ).toEqual([]);
    expect(
      describeProposal({ to: MULTI_SEND, data, operation: 0 }, contracts)
    ).toEqual([]);
  });

  it("says nothing about a batch with a delegatecall in it", () => {
    const data = multiSend([{ to: BM, data: bond(LPT_5K), operation: 1 }]);
    expect(
      describeProposal({ to: MULTI_SEND, data, operation: 1 }, contracts)
    ).toEqual([]);
  });

  it("matches nothing while a known contract is unresolved", () => {
    const data = encodeFunctionData({
      abi: livepeerGovernor,
      functionName: "castVote",
      args: [42n, 1],
    });
    expect(
      describeProposal(
        { to: GOV, data, operation: 0 },
        { bondingManager: BM, token: LPT }
      )
    ).toEqual([]);
  });
});

describe("onlyKnownPolls", () => {
  const vote = { actions: [{ kind: "pollVote", poll: ORCH, choice: 0n }] };
  const stake = { actions: [{ kind: "undelegate", amount: 1n }] };
  const proposals = [vote, stake] as Parameters<typeof onlyKnownPolls>[0];

  it("drops votes in anything that isn't a poll, or can't be checked", () => {
    expect(onlyKnownPolls(proposals, [{ id: ORCH }])).toEqual(proposals);
    expect(onlyKnownPolls(proposals, [{ id: BM }])).toEqual([stake]);
    expect(onlyKnownPolls(proposals, undefined)).toEqual([stake]);
  });
});

describe("namedActions", () => {
  const approval = { kind: "approve", amount: 1n } as const;
  const delegation = { kind: "delegate", to: ORCH, amount: 1n } as const;

  it("leaves out only an approval that comes with a delegation", () => {
    const undelegation = { kind: "undelegate", amount: 1n } as const;
    expect(namedActions([approval, delegation, undelegation])).toEqual([
      delegation,
      undelegation,
    ]);
    expect(namedActions([approval])).toEqual([approval]);
    const none = { kind: "approve", amount: 0n } as const;
    expect(namedActions([none])).toEqual([none]);
  });

  it("names an approval for more than is delegated", () => {
    const unlimited = { kind: "approve", amount: maxUint256 } as const;
    expect(namedActions([unlimited, delegation])).toEqual([
      unlimited,
      delegation,
    ]);
  });
});
