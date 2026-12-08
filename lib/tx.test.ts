import {
  BaseError,
  ChainMismatchError,
  ContractFunctionExecutionError,
  ContractFunctionRevertedError,
  HttpRequestError,
  InsufficientFundsError,
  SwitchChainError,
  TimeoutError,
  TransactionExecutionError,
  UserRejectedRequestError,
} from "viem";
import { arbitrum } from "viem/chains";

import {
  APPROVAL_REMOVED,
  describeTxError,
  NOT_ENOUGH_LPT,
  REJECTED,
  TxBlocked,
  txErrorMessage,
} from "./tx";

const abi = [
  {
    type: "function",
    name: "bond",
    stateMutability: "nonpayable",
    inputs: [],
    outputs: [],
  },
] as const;

/** A call that reverted with `reason`, as viem reports it from a simulation. */
const reverted = (reason: string) =>
  new ContractFunctionExecutionError(
    new ContractFunctionRevertedError({
      abi,
      functionName: "bond",
      message: reason,
    }),
    { abi, functionName: "bond" }
  );

/** What a wallet's own failure comes back wrapped in. */
const sending = (cause: BaseError) =>
  new TransactionExecutionError(cause, {
    account: undefined as never,
    chain: arbitrum,
  });

describe("describeTxError", () => {
  it("reads a declined request, however the wallet words it", () => {
    const declined = { reason: "rejected", message: REJECTED };
    expect(
      describeTxError(
        sending(
          new UserRejectedRequestError(
            new Error("User denied transaction signature.")
          )
        )
      )
    ).toEqual(declined);
    expect(describeTxError(new Error("User rejected the request."))).toEqual(
      declined
    );
    // No wording to go on: EIP-1193's code alone.
    expect(
      describeTxError(Object.assign(new Error("Cancelled"), { code: 4001 }))
    ).toEqual(declined);
  });

  it("names the reverts it knows, from the reason on a later line", () => {
    expect(
      describeTxError(reverted("ERC20: transfer amount exceeds allowance"))
    ).toEqual({ reason: "allowance_removed", message: APPROVAL_REMOVED });
    expect(
      describeTxError(reverted("ERC20: transfer amount exceeds balance"))
    ).toEqual({ reason: "insufficient_lpt", message: NOT_ENOUGH_LPT });
    expect(describeTxError(reverted("ILLEGAL_CLAIM_EARNINGS")).reason).toBe(
      "reward_hold"
    );
    expect(describeTxError(reverted("ALREADY_SPENT"))).toEqual({
      reason: "already_claimed",
      message: "This withdrawal was already claimed.",
    });
  });

  it("tells a fee the wallet can't pay from LPT it doesn't have", () => {
    const e = sending(
      new InsufficientFundsError({
        cause: new BaseError("insufficient funds for gas * price + value"),
      })
    );
    expect(describeTxError(e)).toEqual({
      reason: "insufficient_gas",
      message: "Not enough ETH on this network for the transaction's fee.",
    });
  });

  it("keeps an unknown revert's reason with the line that introduces it", () => {
    const { reason, message } = describeTxError(
      reverted("caller must be bonded")
    );
    expect(reason).toBe("would_revert");
    expect(message).toBe(
      'The contract function "bond" reverted with the following reason: caller must be bonded'
    );
  });

  it("recognizes the wrong network and an unreachable node", () => {
    expect(
      describeTxError(
        new ChainMismatchError({ chain: arbitrum, currentChainId: 1 })
      ).reason
    ).toBe("wrong_network");
    expect(
      describeTxError(new SwitchChainError(new Error("Unrecognized chain")))
        .reason
    ).toBe("wrong_network");
    expect(
      describeTxError(new HttpRequestError({ url: "https://rpc", status: 502 }))
        .reason
    ).toBe("rpc_error");
    expect(
      describeTxError(new TimeoutError({ body: {}, url: "https://rpc" })).reason
    ).toBe("rpc_error");
  });

  it("passes this app's own stops through as they are", () => {
    expect(describeTxError(new TxBlocked("Fees look too high."))).toEqual({
      reason: "blocked",
      message: "Fees look too high.",
    });
    expect(
      describeTxError(new TxBlocked("Switch accounts first", "wrong_account"))
        .reason
    ).toBe("wrong_account");
  });

  it("shows the first line of anything else, and calls it unknown", () => {
    expect(describeTxError(new Error("Something odd\n\nVersion: x"))).toEqual({
      reason: "unknown",
      message: "Something odd",
    });
    expect(describeTxError("plain text")).toEqual({
      reason: "unknown",
      message: "plain text",
    });
    expect(txErrorMessage(new Error("Something odd"))).toBe("Something odd");
  });
});
