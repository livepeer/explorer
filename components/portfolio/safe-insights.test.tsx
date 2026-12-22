/** @jest-environment jsdom */
import { render } from "@testing-library/react";

import type { SafeProposal } from "@/lib/safe/queue";

import { safeInsights } from "./safe-insights";

const SAFE = "0x1111111111111111111111111111111111111111";
const ORCH = "0xb29178bd5e0da702ab69129048af7b9fcf222026";
const LPT = 10n ** 18n;

// viem needs TextEncoder, which jsdom doesn't have.
jest.mock("viem", () => {
  const { TextEncoder, TextDecoder } = jest.requireActual("util");
  Object.assign(globalThis, { TextEncoder, TextDecoder });
  return jest.requireActual("viem");
});
jest.mock("@/components/governance/model", () => ({}));
jest.mock("@/components/identity", () => ({ useIdentity: () => ({}) }));
jest.mock("@/lib/hooks/queries", () => ({ useGovernance: () => ({}) }));
jest.mock("./side-panels", () => ({
  insightOrchestrator: (address: string) => address,
}));

const title = (actions: SafeProposal["actions"]) => {
  const [insight] = safeInsights(
    [{ id: "a", safe: SAFE, nonce: 1, confirmations: 1, required: 2, actions }],
    []
  );
  return render(<>{insight.title}</>).container.textContent;
};

describe("safeInsights", () => {
  it("leaves an approval out of a delegation", () => {
    expect(
      title([
        { kind: "approve", amount: LPT },
        { kind: "delegate", to: ORCH, amount: LPT },
      ])
    ).toMatch(/^Delegate 1\S* LPT to 0xb291\S+ is waiting in /);
  });

  it("calls a batch a setup only when it's nothing more", () => {
    const setup: SafeProposal["actions"] = [
      { kind: "delegate", to: SAFE, amount: LPT },
      { kind: "setRates", rewardCut: 100_000, feeShare: 500_000 },
    ];
    expect(title(setup)).toMatch(
      /^Set up as an orchestrator \(staking 1\S* LPT from the wallet and any existing stake, 10% reward cut, 50% fee share\) is waiting in /
    );
    expect(
      title([...setup, { kind: "undelegate", amount: LPT }])
    ).not.toContain("Set up");
  });

  it("says when it's existing stake that moves", () => {
    // As the first of a setup signed one step at a time, too.
    expect(title([{ kind: "delegate", to: SAFE, amount: 0n }])).toMatch(
      /^Move all existing stake to 0x1111\S+ is waiting in /
    );
    expect(title([{ kind: "delegate", to: ORCH, amount: 0n }])).toMatch(
      /^Move all existing stake to 0xb291\S+ is waiting in /
    );
  });

  it("says when an approval is for more than is delegated", () => {
    expect(
      title([
        { kind: "approve", amount: 2n ** 256n - 1n },
        { kind: "delegate", to: ORCH, amount: LPT },
      ])
    ).toMatch(/^Approve unlimited LPT for delegating \+ Delegate 1\S* LPT to /);
  });

  it("names everything else a batch does", () => {
    const text = title([
      { kind: "delegate", to: SAFE, amount: LPT },
      { kind: "setRates", rewardCut: 100_000, feeShare: 500_000 },
      { kind: "withdrawFees", amount: LPT },
    ]);
    expect(text).toMatch(
      /^Delegate .+ \+ Set reward cut to 10% and fee share to 50% \+ Withdraw .+ in fees are waiting in /
    );
  });
});
