import {
  isUnauthorizedBonder,
  unauthorizedBonderMessage,
} from "./authorization";

describe("isUnauthorizedBonder", () => {
  it("finds the revert reason on a later line of viem's message", () => {
    const e = new Error(
      'The contract function "transferBond" reverted with the following reason:\nUNAUTHORIZED_BONDER\n\nContract Call:\n  address: 0x35Bc'
    );
    expect(isUnauthorizedBonder(e)).toBe(true);
  });

  it("leaves other reverts alone", () => {
    expect(isUnauthorizedBonder(new Error("ILLEGAL_CLAIM_EARNINGS"))).toBe(
      false
    );
    expect(isUnauthorizedBonder("caller must be bonded")).toBe(false);
    expect(isUnauthorizedBonder(undefined)).toBe(false);
  });
});

describe("unauthorizedBonderMessage", () => {
  it("says who has to act and how", () => {
    expect(unauthorizedBonderMessage("Cold wallet")).toBe(
      "Cold wallet hasn't authorized this wallet to transfer stake into it. Connect Cold wallet, authorize this wallet, then try again."
    );
  });
});
