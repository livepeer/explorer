/** @jest-environment jsdom */

import { render, screen } from "@testing-library/react";

import StakeTransactions from ".";

// A fixed registry: editing the live list must not need a test edit.
jest.mock("@lib/compromisedOrchestrators", () => {
  const actual = jest.requireActual("@lib/compromisedOrchestrators");
  return {
    ...actual,
    ...actual.createRegistry(
      actual.resolveEntries(
        [
          {
            address: "0xbc144f1a34f5b858900413d35bfb7cb6b3b0d65b",
            newAddress: null,
          },
          {
            address: "0x5263e0ce3a97b634d8828ce4337ad0f70b30b077",
            newAddress: "0x1C685f6016b3C2aE66c63a779626025B2BA1193b",
          },
        ],
        true
      )
    ),
  };
});
jest.mock("hooks", () => ({ useDelegationReview: () => null }));
jest.mock("../../lib/utils", () => ({
  getHint: () => ({ newPosPrev: "", newPosNext: "" }),
  simulateNewActiveSetOrder: () => [],
}));
jest.mock("../DelegationReview", () => () => null);
jest.mock("../LptValue", () => () => null);
jest.mock(
  "../Redelegate",
  () =>
    function Redelegate() {
      return <button>Redelegate</button>;
    }
);
jest.mock(
  "../RedelegateFromUndelegated",
  () =>
    function Redelegate() {
      return <button>Redelegate</button>;
    }
);
jest.mock(
  "../WithdrawStake",
  () =>
    function WithdrawStake() {
      return <button>Withdraw</button>;
    }
);

const COMPROMISED = "0x5263e0ce3a97b634d8828ce4337ad0f70b30b077";
const NO_REPLACEMENT = "0xbc144f1a34f5b858900413d35bfb7cb6b3b0d65b";
const HEALTHY = "0x1111111111111111111111111111111111111111";

const renderLocks = (delegate: string | null, lockDelegate: string) =>
  render(
    <StakeTransactions
      isMyAccount
      transcoders={[]}
      currentRound={{ id: "10" }}
      delegator={{
        delegate: delegate ? { id: delegate } : null,
        unbondingLocks: [
          {
            id: "lock-0",
            unbondingLockId: 0,
            amount: "1",
            withdrawRound: "5",
            delegate: { id: lockDelegate },
          },
        ],
      }}
    />
  );

describe("StakeTransactions", () => {
  it("offers redelegating to a healthy orchestrator", () => {
    renderLocks(null, HEALTHY);
    expect(screen.getByRole("button", { name: "Redelegate" })).toBeTruthy();
  });

  it("tells a fully undelegated wallet where the new orchestrator is", () => {
    const { container } = renderLocks(null, COMPROMISED);
    expect(screen.queryByRole("button", { name: "Redelegate" })).toBeNull();
    expect(container.textContent).toContain(
      "no longer offers redelegating to 0x5263…b077: its keys were compromised. Withdraw this stake once it is available, then delegate to the operator's new orchestrator, 0x1c68…193b."
    );
    expect(
      screen.getByRole("link", { name: "0x1c68…193b" }).getAttribute("href")
    ).toBe(
      "/accounts/0x1c685f6016b3c2ae66c63a779626025b2ba1193b/orchestrating"
    );
    expect(screen.getByRole("button", { name: "Withdraw" })).toBeTruthy();
  });

  it("names the current delegate, not the lock's, for a bonded wallet", () => {
    const { container } = renderLocks(NO_REPLACEMENT, HEALTHY);
    expect(container.textContent).toContain(
      "redelegating to 0xbc14…d65b, your current orchestrator: its keys were compromised. Move your delegated stake to another orchestrator first."
    );
    expect(
      screen
        .getByRole("link", { name: "another orchestrator" })
        .getAttribute("href")
    ).toBe("/orchestrators");
  });
});
