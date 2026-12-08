/** @jest-environment jsdom */

import { render, screen } from "@testing-library/react";
import { formatAddress } from "@utils/web3";
import { useAccountInactiveQuery } from "apollo";
import { useAccountAddress } from "hooks";

import { CompromisedDelegateWarning, CompromisedOrchestratorNotice } from ".";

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
            address: "0xd00354656922168815fcd1e51cbddb9e359e3c7f",
            newAddress: "0x6235893e330DF8b16bCFbC64475283BBE28D8948",
          },
        ],
        true
      )
    ),
  };
});
jest.mock("apollo", () => ({ useAccountInactiveQuery: jest.fn() }));
jest.mock("hooks", () => ({
  useAccountAddress: jest.fn(),
  useEnsData: () => ({ name: null }),
}));

const PEPENODE = "0xbc144f1a34f5b858900413d35bfb7cb6b3b0d65b";
const XODEAPP = "0xd00354656922168815fcd1e51cbddb9e359e3c7f";
const DELEGATOR = "0x1111111111111111111111111111111111111111";
const HEALTHY = "0x2222222222222222222222222222222222222222";

const mockDelegation = (account: string, delegate: string) => {
  jest.mocked(useAccountAddress).mockReturnValue(account as `0x${string}`);
  jest.mocked(useAccountInactiveQuery).mockReturnValue({
    data: { delegator: { id: account, delegate: { id: delegate } } },
  } as unknown as ReturnType<typeof useAccountInactiveQuery>);
};

describe("CompromisedDelegateWarning", () => {
  it("alerts a delegator of a compromised orchestrator and links to the new address", () => {
    mockDelegation(DELEGATOR, XODEAPP);
    render(<CompromisedDelegateWarning />);

    expect(screen.getByRole("alert").textContent).toContain(
      "Your orchestrator has been compromised"
    );
    expect(screen.getByRole("alert").textContent).toContain(
      formatAddress(XODEAPP)
    );
    expect(
      screen
        .getByRole("link", { name: "View new orchestrator" })
        .getAttribute("href")
    ).toBe(
      "/accounts/0x6235893e330df8b16bcfbc64475283bbe28d8948/orchestrating"
    );
  });

  it("sends the delegator to the orchestrator list when no new address is known", () => {
    mockDelegation(DELEGATOR, PEPENODE);
    render(<CompromisedDelegateWarning />);

    expect(screen.getByRole("alert").textContent).toContain(
      formatAddress(PEPENODE)
    );
    expect(
      screen.queryByRole("link", { name: "View new orchestrator" })
    ).toBeNull();
    expect(
      screen
        .getByRole("link", { name: "Choose another orchestrator" })
        .getAttribute("href")
    ).toBe("/orchestrators");
  });

  it("stays hidden for a delegator of a healthy orchestrator", () => {
    mockDelegation(DELEGATOR, HEALTHY);
    const { container } = render(<CompromisedDelegateWarning />);
    expect(container.firstChild).toBeNull();
  });

  it("stays hidden for the compromised orchestrator's own account", () => {
    mockDelegation(PEPENODE, PEPENODE);
    const { container } = render(<CompromisedDelegateWarning />);
    expect(container.firstChild).toBeNull();
  });
});

describe("CompromisedOrchestratorNotice", () => {
  it("renders only for a compromised orchestrator", () => {
    const { container, rerender } = render(
      <CompromisedOrchestratorNotice address={HEALTHY} />
    );
    expect(container.firstChild).toBeNull();

    rerender(
      <CompromisedOrchestratorNotice address={PEPENODE.toUpperCase()} />
    );
    expect(screen.getByRole("alert").textContent).toContain(
      "This orchestrator has been compromised"
    );
  });
});
