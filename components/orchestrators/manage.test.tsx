/** @jest-environment jsdom */
import { render, waitFor } from "@testing-library/react";

import type { SafeProposal } from "@/lib/safe/queue";
import type { OrchestratorDetail } from "@/lib/subgraph/network";

import { ManageOrchestrator } from "./manage";

const ID = "0x525419ff5707190389bfb5c87c375d710f5fcb0e";
const CALLER = "0xd42228ef52a418eb1444c106dd3b253700d4c53b";

const mockRefetch = jest.fn();
const mockRefresh = jest.fn();
let mockProposals: SafeProposal[] = [];
let mockRates: bigint[] | undefined;
const mockReads: Record<string, object> = {};

// viem needs TextEncoder, which jsdom doesn't have.
jest.mock("viem", () => {
  const { TextEncoder, TextDecoder } = jest.requireActual("util");
  Object.assign(globalThis, { TextEncoder, TextDecoder });
  return jest.requireActual("viem");
});
jest.mock("wagmi", () => ({
  useConfig: () => ({}),
  useReadContract: (read: { functionName: string; query: object }) => {
    mockReads[read.functionName] = read.query;
    return read.functionName === "getTranscoder"
      ? { data: mockRates, refetch: jest.fn() }
      : {
          data: "0x2f59000000000000000000000000000000000001",
          isError: false,
          refetch: mockRefetch,
        };
  },
}));
jest.mock("wagmi/actions", () => ({
  getBlockNumber: () => Promise.resolve(5n),
}));
jest.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({}) }));
jest.mock("@/components/identity", () => ({
  Identity: ({ address }: { address: string }) => address,
  useIdentity: () => ({}),
}));
jest.mock("@/components/staking/staking", () => ({
  useStaking: () => ({ open: jest.fn() }),
}));
jest.mock("@/lib/hooks/safe", () => ({
  useSafeProposals: () => mockProposals,
}));
jest.mock("@/lib/hooks/watchlist", () => ({
  usePortfolioAccounts: () => ({ accounts: [], inPortfolio: () => true }),
}));
jest.mock("@/lib/staking/contracts", () => ({
  useProtocolContract: () => "0x35Bcf3c30594191d53231E4FF333E8A770453e40",
}));
jest.mock("@/lib/subgraph/sync", () => ({
  refreshWhenIndexed: (...args: unknown[]) => mockRefresh(...args),
}));

const proposal = (
  id: string,
  action: SafeProposal["actions"][number]
): SafeProposal =>
  ({
    id,
    safe: ID,
    nonce: 1,
    confirmations: 1,
    required: 2,
    actions: [action],
  } as SafeProposal);
const setCaller = proposal("a", { kind: "setRewardCaller", caller: CALLER });
const setRates = proposal("b", {
  kind: "setRates",
  rewardCut: 400_000,
  feeShare: 250_000,
});

const page = () => (
  <ManageOrchestrator
    orchestrator={{ id: ID, rewardCut: 10, feeShare: 50 } as OrchestratorDetail}
  />
);

describe("ManageOrchestrator", () => {
  it("shows the rates on-chain, or the page's until they load", () => {
    mockProposals = [];
    mockRates = undefined;
    const { container, rerender } = render(page());
    expect(container.textContent).toContain("10.0% · 50.0%");
    mockRates = [0n, 125_000n, 400_000n];
    rerender(page());
    expect(container.textContent).toContain("12.5% · 40.0%");
    mockRates = undefined;
  });

  it("keeps reading both, for a change confirmed once its dialog closed", () => {
    render(page());
    for (const read of ["transcoderToRewardCaller", "getTranscoder"]) {
      expect(mockReads[read]).toMatchObject({ refetchInterval: 15_000 });
    }
  });
});

describe("ManageOrchestrator, with changes queued in its Safe", () => {
  beforeEach(() => jest.clearAllMocks());

  it("names each queued change under the setting it changes", () => {
    mockProposals = [setCaller, setRates];
    const { container } = render(page());
    expect(container.textContent).toMatch(
      /Change to 0xd422.*is waiting in its Safe · 1 of 2 signatures/
    );
    expect(container.textContent).toContain("Change to 40% · 25%");
  });

  it("says when a change is batched with something else", () => {
    mockProposals = [
      {
        ...setRates,
        actions: [...setRates.actions, { kind: "undelegate", amount: 1n }],
      },
    ];
    const { container } = render(page());
    expect(container.textContent).toContain(
      "Change to 40% · 25%, with 1 other action, is waiting in its Safe"
    );
  });

  it("reads its settings again once a queued change is gone", async () => {
    mockProposals = [setCaller, setRates];
    const { rerender } = render(page());
    mockProposals = [setRates];
    rerender(page());
    expect(mockRefetch).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(mockRefresh).toHaveBeenCalledWith({}, 5n, [
        ["orchestrator"],
        ["orchestrators"],
      ])
    );
  });

  it("doesn't when one is queued, or nothing has changed", () => {
    mockProposals = [];
    const { rerender } = render(page());
    mockProposals = [setCaller];
    rerender(page());
    mockProposals = [{ ...setCaller, confirmations: 2 }];
    rerender(page());
    expect(mockRefetch).not.toHaveBeenCalled();
  });
});
