import {
  imitatedWallet,
  imitationMessage,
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

describe("imitatedWallet", () => {
  const MINE = {
    address: "0x22b544d19ffe43c6083327271d9f39020da30c65",
    label: "Main wallet",
  };
  const FAKE = "0x22B5000000000000000000000000000000000C65";

  it("finds the wallet with the same first and last 4 characters", () => {
    expect(imitatedWallet(FAKE, [MINE])).toBe(MINE);
    expect(imitationMessage(MINE)).toContain("Main wallet (0x22b5…0c65)");
  });

  it("isn't the wallet itself, in any case", () => {
    expect(
      imitatedWallet(MINE.address.toUpperCase().replace("0X", "0x"), [MINE])
    ).toBeUndefined();
  });

  it("needs both ends to match", () => {
    expect(
      imitatedWallet("0x22b5000000000000000000000000000000000c66", [MINE])
    ).toBeUndefined();
    expect(
      imitatedWallet("0x22b6000000000000000000000000000000000c65", [MINE])
    ).toBeUndefined();
  });
});
