/** @jest-environment jsdom */

import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { useTransactionsQuery } from "apollo";
import type { TransactionsQuery } from "apollo/subgraph";
import { NextRouter, useRouter } from "next/router";
import { ComponentProps, useSyncExternalStore } from "react";
import { catIpfsJson } from "utils/ipfs";

import HistoryView from ".";
import type HistoryFilter from "./HistoryFilter";

jest.mock("apollo", () => ({
  ...jest.requireActual("../../apollo/subgraph"),
  useTransactionsQuery: jest.fn(),
}));
jest.mock("next/router", () => ({
  useRouter: jest.fn(),
}));
jest.mock("lib/chains", () => ({
  DEFAULT_CHAIN_ID: 42161,
  CHAIN_INFO: { 42161: { explorer: "https://arbiscan.io/" } },
}));
jest.mock("hooks", () =>
  jest.requireActual("../../hooks/filter/useHistoryFilter")
);
jest.mock("@lib/api/polls", () => ({
  parsePollIpfs: () => ({ title: "Test poll" }),
}));
jest.mock("@lib/api/treasury", () => ({
  parseProposalText: () => ({ attributes: { title: "Test proposal" } }),
}));
jest.mock("utils/ipfs", () => ({ catIpfsJson: jest.fn() }));
jest.mock("@components/TransactionBadge", () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock("@components/Spinner", () => ({
  __esModule: true,
  default: () => <div role="status">Loading</div>,
}));
jest.mock("@components/HistoryView/HistoryFilter", () => ({
  __esModule: true,
  default: ({
    allEventTypes,
    eventTypeLabels,
    onToggleEventType,
    onClearFilters,
    selectedEventTypes,
  }: ComponentProps<typeof HistoryFilter>) => (
    <div>
      {allEventTypes.map((eventType) => (
        <button
          key={eventType}
          aria-pressed={selectedEventTypes.includes(eventType)}
          onClick={() => onToggleEventType(eventType)}
        >
          {eventTypeLabels[eventType]}
        </button>
      ))}
      <button onClick={onClearFilters}>Clear</button>
    </div>
  ),
}));

const clickFilter = async (name: string) => {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name }));
  });
};

const emptyPage = (): TransactionsQuery => ({
  __typename: "Query",
  transactions: [],
  winningTicketRedeemedEvents: [],
  transferBondEvents: [],
  rewardEvents: [],
});
const roundTransaction = (
  id: number
): TransactionsQuery["transactions"][number] => ({
  __typename: "Transaction",
  events: [
    {
      __typename: "NewRoundEvent",
      round: { __typename: "Round", id: String(id) },
      transaction: {
        __typename: "Transaction",
        id: `tx-${id}`,
        timestamp: 1000 - id,
      },
    },
  ],
});

const incomingTransfer = (
  id: number,
  timestamp: number
): TransactionsQuery["transferBondEvents"][number] => ({
  __typename: "TransferBondEvent",
  id: `transfer-${id}`,
  amount: "10",
  oldDelegator: { __typename: "Delegator", id: "0xsender" },
  newDelegator: { __typename: "Delegator", id: "0xaccount" },
  round: { __typename: "Round", id: "1" },
  transaction: {
    __typename: "Transaction",
    id: `transfer-tx-${id}`,
    timestamp,
  },
});

const pollVote = (id: string) => ({
  __typename: "VoteEvent" as const,
  id,
  voter: "0xaccount",
  choiceID: "0",
  timestamp: 1000,
  poll: {
    __typename: "Poll" as const,
    id: `poll-${id}`,
    proposal: `ipfs-${id}`,
    endBlock: "1",
    quorum: "1",
    quota: "1",
  },
  transaction: {
    __typename: "Transaction" as const,
    id: `tx-${id}`,
    timestamp: 1000,
  },
  round: { __typename: "Round" as const, id: "1" },
});

let data: TransactionsQuery;
let onIntersect: IntersectionObserverCallback;
const fetchMore = jest.fn();
const push = jest.fn();
let router: NextRouter;
let navigate: (query: NextRouter["query"]) => void;

beforeEach(() => {
  const listeners = new Set<() => void>();
  navigate = (query) => {
    router = { ...router, query };
    listeners.forEach((listener) => listener());
  };
  router = {
    query: { account: "0xaccount" },
    pathname: "/accounts/[account]/history",
    asPath: "/accounts/0xaccount/history#history",
    isReady: true,
    push,
  } as unknown as NextRouter;
  push.mockImplementation(({ query }) => {
    navigate(query);
    return Promise.resolve(true);
  });
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };
  jest
    .mocked(useRouter)
    .mockImplementation(() => useSyncExternalStore(subscribe, () => router));
  data = emptyPage();
  jest
    .mocked(useTransactionsQuery)
    .mockImplementation(
      () =>
        ({ data, loading: false, fetchMore } as unknown as ReturnType<
          typeof useTransactionsQuery
        >)
    );
  globalThis.IntersectionObserver = jest.fn((callback) => {
    onIntersect = callback;
    return { observe: jest.fn(), disconnect: jest.fn() };
  }) as unknown as typeof IntersectionObserver;
});

it("continues pagination when the loaded page has no matching events", async () => {
  data.transactions = Array.from({ length: 25 }, (_, i) => roundTransaction(i));
  const { rerender } = render(<HistoryView />);
  await clickFilter("Reward Caller Set");
  expect(screen.queryAllByText("Initialized round")).toHaveLength(0);
  expect(screen.getByText("No events match the selected filters")).toBeTruthy();

  await act(async () => {
    onIntersect(
      [{ isIntersecting: true } as IntersectionObserverEntry],
      {} as IntersectionObserver
    );
  });
  expect(fetchMore).toHaveBeenCalledWith(
    expect.objectContaining({ variables: { skip: 25 } })
  );

  const nextPage = emptyPage();
  nextPage.transactions = [
    {
      __typename: "Transaction",
      events: [
        {
          __typename: "RewardCallerSetEvent",
          rewardCaller: "0x0000000000000000000000000000000000000000",
          round: { __typename: "Round", id: "1" },
          transaction: {
            __typename: "Transaction",
            id: "caller-tx",
            timestamp: 900,
          },
        },
      ],
    },
  ];
  const { updateQuery } = fetchMore.mock.calls[0][0];
  act(() => {
    data = updateQuery(data, { fetchMoreResult: nextPage });
  });
  await act(async () => rerender(<HistoryView />));
  expect(screen.getByText("Removed reward caller")).toBeTruthy();
  expect(screen.queryByText("No events match the selected filters")).toBeNull();
  expect(screen.queryByRole("status")).toBeNull();

  await clickFilter("Clear");
  expect(screen.getAllByText("Initialized round")).toHaveLength(25);
});

it("shows an orchestrator cut update as reward cut and fee cut percentages", async () => {
  data.transactions = [
    {
      __typename: "Transaction",
      events: [
        {
          __typename: "TranscoderUpdateEvent",
          // On-chain values use a 1,000,000 scale; feeShare is the delegators' share.
          rewardCut: "300000",
          feeShare: "700000",
          round: { __typename: "Round", id: "4421" },
          transaction: {
            __typename: "Transaction",
            id: "update-tx",
            timestamp: 900,
          },
        },
      ],
    },
  ];
  await act(async () => {
    render(<HistoryView />);
  });
  const card = screen.getByText("Updated orchestrator cut").closest("a");
  expect(card?.textContent).toContain("30% R");
  expect(card?.textContent).toContain("30% F");
  expect(card?.textContent).not.toContain("3000%");
  expect(card?.textContent).not.toContain("-6900%");
});

it("keeps loading when rewards have more pages than account transactions", async () => {
  data.transactions = [roundTransaction(0)];
  data.rewardEvents = Array.from({ length: 25 }, (_, i) => ({
    __typename: "RewardEvent",
    id: `reward-${i}`,
    rewardTokens: "1000000000000000000",
    round: { __typename: "Round", id: String(i) },
    transaction: {
      __typename: "Transaction",
      id: `reward-tx-${i}`,
      timestamp: 1100 - i,
    },
    delegate: { __typename: "Transcoder", id: "0xorchestrator" },
  }));
  render(<HistoryView />);
  await clickFilter("Reward");
  await act(async () => {
    onIntersect(
      [{ isIntersecting: true } as IntersectionObserverEntry],
      {} as IntersectionObserver
    );
  });
  expect(fetchMore).toHaveBeenCalledWith(
    expect.objectContaining({ variables: { skip: 25 } })
  );
  const nextPage = emptyPage();
  nextPage.rewardEvents = data.rewardEvents;
  const { updateQuery } = fetchMore.mock.calls[0][0];
  act(() => {
    updateQuery(data, { fetchMoreResult: nextPage });
  });
  expect(screen.getByRole("status")).toBeTruthy();
});

it("retains incoming stake after the recipient submits their first transaction", async () => {
  data.transferBondEvents = [incomingTransfer(0, 900)];
  const { rerender } = render(<HistoryView />);
  expect(screen.getByText(/Received stake from/)).toBeTruthy();

  data = {
    ...data,
    transactions: [
      {
        __typename: "Transaction",
        events: [
          {
            __typename: "UnbondEvent",
            amount: "1",
            delegate: { __typename: "Transcoder", id: "0xdelegate" },
            round: { __typename: "Round", id: "2" },
            transaction: {
              __typename: "Transaction",
              id: "first-unbond",
              timestamp: 1000,
            },
          },
        ],
      },
    ],
  };
  await act(async () => rerender(<HistoryView />));
  expect(screen.getByText(/Undelegated from/)).toBeTruthy();
  expect(screen.getByText(/Received stake from/)).toBeTruthy();
  expect(screen.getByText("+10 LPT")).toBeTruthy();
  expect(fetchMore).not.toHaveBeenCalled();
});

it("includes incoming transfers at the oldest loaded transaction timestamp", async () => {
  data.transactions = Array.from({ length: 25 }, (_, i) => roundTransaction(i));
  data.transferBondEvents = [incomingTransfer(0, 976)];
  await act(async () => {
    render(<HistoryView />);
  });
  expect(screen.getByText(/Received stake from/)).toBeTruthy();
});

it("releases older incoming transfers when transactions end at a full page", async () => {
  data.transactions = Array.from({ length: 25 }, (_, i) => roundTransaction(i));
  data.transferBondEvents = Array.from({ length: 25 }, (_, i) =>
    incomingTransfer(i, 900 - i)
  );
  const { rerender } = render(<HistoryView />);
  expect(screen.queryByText(/Received stake from/)).toBeNull();

  await act(async () => {
    onIntersect(
      [{ isIntersecting: true } as IntersectionObserverEntry],
      {} as IntersectionObserver
    );
  });
  expect(fetchMore).toHaveBeenCalledWith(
    expect.objectContaining({ variables: { skip: 25 } })
  );
  const nextPage = emptyPage();
  nextPage.transferBondEvents = Array.from({ length: 25 }, (_, i) =>
    incomingTransfer(25 + i, 875 - i)
  );
  const { updateQuery } = fetchMore.mock.calls[0][0];
  act(() => {
    data = updateQuery(data, { fetchMoreResult: nextPage });
  });
  await act(async () => rerender(<HistoryView />));
  expect(screen.getAllByText(/Received stake from/)).toHaveLength(50);
  expect(screen.getAllByText("Initialized round")).toHaveLength(25);
  expect(screen.getByRole("status")).toBeTruthy();

  // Exhausting this account's transactions must not release another account's window.
  data = {
    ...emptyPage(),
    transactions: Array.from({ length: 25 }, (_, i) => roundTransaction(i)),
    transferBondEvents: [
      {
        ...incomingTransfer(100, 800),
        newDelegator: { __typename: "Delegator", id: "0xother" },
      },
    ],
  };
  await act(async () => {
    navigate({ account: "0xother" });
    rerender(<HistoryView />);
  });
  expect(screen.queryByText(/Received stake from/)).toBeNull();
});

it("waits for poll metadata before showing an empty filtered history", async () => {
  let resolveIpfs: (value: null) => void = () => {};
  jest.mocked(catIpfsJson).mockReturnValue(
    new Promise((resolve) => {
      resolveIpfs = resolve;
    })
  );
  data.transactions = [
    {
      __typename: "Transaction",
      events: [pollVote("vote")],
    },
  ];
  render(<HistoryView />);
  await clickFilter("Poll Vote");
  expect(screen.getByRole("status")).toBeTruthy();
  expect(screen.queryByText("No events match the selected filters")).toBeNull();
  await act(async () => resolveIpfs(null));
  await waitFor(() =>
    expect(screen.getByText('Voted on poll "Test poll"')).toBeTruthy()
  );
  expect(screen.queryByRole("status")).toBeNull();
});

it.each([new Error("Network failure"), new SyntaxError("Invalid JSON")])(
  "retains failed and successful poll votes after an IPFS error: %s",
  async (error) => {
    const errorLog = jest.spyOn(console, "error").mockImplementation(() => {});
    // Transaction events render in reverse order: failed is fetched first.
    data.transactions = [
      {
        __typename: "Transaction",
        events: [pollVote("successful"), pollVote("failed")],
      },
    ];
    jest
      .mocked(catIpfsJson)
      .mockRejectedValueOnce(error)
      .mockResolvedValueOnce(null);

    try {
      const { rerender } = render(<HistoryView />);
      await clickFilter("Poll Vote");
      await waitFor(() => {
        expect(screen.getByText("Voted on poll")).toBeTruthy();
        expect(screen.getByText('Voted on poll "Test poll"')).toBeTruthy();
      });
      expect(
        screen.getByText("Voted on poll").closest("a")?.getAttribute("href")
      ).toBe("/voting/poll-failed");
      expect(screen.queryByRole("status")).toBeNull();
      expect(
        screen.queryByText("No events match the selected filters")
      ).toBeNull();

      data = {
        ...data,
        transactions: [...data.transactions, roundTransaction(1)],
      };
      await act(async () => rerender(<HistoryView />));
      expect(catIpfsJson).toHaveBeenCalledTimes(2);
      expect(screen.getByText("Voted on poll")).toBeTruthy();
    } finally {
      errorLog.mockRestore();
    }
  }
);

it("uses the empty state when Reserve Funded only matches hidden rows", async () => {
  const reserveEvent = (amount: string) => ({
    __typename: "ReserveFundedEvent" as const,
    amount,
    reserveHolder: { __typename: "Broadcaster" as const, id: "0xaccount" },
    round: { __typename: "Round" as const, id: "1" },
    transaction: {
      __typename: "Transaction" as const,
      id: `reserve-${amount}`,
      timestamp: 1000,
    },
  });
  data.transactions = [
    { __typename: "Transaction", events: [reserveEvent("0")] },
  ];
  const { rerender } = render(<HistoryView />);
  await act(async () => {});
  expect(screen.getByText("No history")).toBeTruthy();

  await clickFilter("Reserve Funded");
  expect(screen.getByText("No events match the selected filters")).toBeTruthy();
  expect(screen.queryByText("Reserve funded")).toBeNull();

  data = {
    ...data,
    transactions: [
      ...data.transactions,
      {
        __typename: "Transaction",
        events: [reserveEvent("1000000000000000000")],
      },
    ],
  };
  await act(async () => rerender(<HistoryView />));
  expect(screen.getByText("Reserve funded")).toBeTruthy();
  expect(screen.queryByText("No events match the selected filters")).toBeNull();
});

it("restores URL filters on load and keeps other query parameters and the hash", async () => {
  navigate({
    account: "0xaccount",
    eventTypes: "NewRoundEvent",
    source: "votes",
  });
  data.transactions = [roundTransaction(0)];
  await act(async () => {
    render(<HistoryView />);
  });
  expect(
    screen
      .getByRole("button", { name: "Initialize Round" })
      .getAttribute("aria-pressed")
  ).toBe("true");
  expect(screen.getByText("Initialized round")).toBeTruthy();

  await clickFilter("Treasury Vote");
  expect(push).toHaveBeenCalledWith(
    {
      pathname: "/accounts/[account]/history",
      query: {
        account: "0xaccount",
        eventTypes: "NewRoundEvent,TreasuryVoteEvent",
        source: "votes",
      },
      hash: "history",
    },
    undefined,
    { shallow: true, scroll: false }
  );
  expect(
    screen
      .getByRole("button", { name: "Treasury Vote" })
      .getAttribute("aria-pressed")
  ).toBe("true");
});

it("accepts comma-separated and repeated filters while ignoring invalid and duplicate values", async () => {
  navigate({
    account: "0xaccount",
    eventTypes: [
      "NewRoundEvent,UnknownEvent",
      " NewRoundEvent ,VoteEvent,toString",
    ],
  });
  data.transactions = [roundTransaction(0)];
  await act(async () => {
    render(<HistoryView />);
  });
  expect(
    screen
      .getAllByRole("button", { pressed: true })
      .map((button) => button.textContent)
  ).toEqual(["Initialize Round", "Poll Vote"]);

  await clickFilter("Initialize Round");
  expect(router.query.eventTypes).toBe("VoteEvent");
  expect(screen.getByText("No events match the selected filters")).toBeTruthy();
});

it("shows all events when the URL contains only invalid filters", async () => {
  navigate({ account: "0xaccount", eventTypes: "UnknownEvent,,toString" });
  data.transactions = [roundTransaction(0)];
  await act(async () => {
    render(<HistoryView />);
  });
  expect(screen.queryAllByRole("button", { pressed: true })).toHaveLength(0);
  expect(screen.getByText("Initialized round")).toBeTruthy();
});

it("removes the URL parameter when clearing filters or deselecting the last type", async () => {
  navigate({ account: "0xaccount", eventTypes: "VoteEvent", source: "votes" });
  data.transactions = [roundTransaction(0)];
  await act(async () => {
    render(<HistoryView />);
  });
  await clickFilter("Clear");
  expect(router.query).toEqual({ account: "0xaccount", source: "votes" });
  expect(screen.getByText("Initialized round")).toBeTruthy();

  await clickFilter("Poll Vote");
  await clickFilter("Poll Vote");
  expect(router.query).toEqual({ account: "0xaccount", source: "votes" });
  expect(screen.getByText("Initialized round")).toBeTruthy();
});

it("updates selections and visible rows when browser navigation changes the URL", async () => {
  data.transactions = [roundTransaction(0)];
  await act(async () => {
    render(<HistoryView />);
  });
  await clickFilter("Poll Vote");
  expect(screen.getByText("No events match the selected filters")).toBeTruthy();
  act(() => navigate({ account: "0xaccount" }));
  expect(screen.getByText("Initialized round")).toBeTruthy();
  expect(
    screen
      .getByRole("button", { name: "Poll Vote" })
      .getAttribute("aria-pressed")
  ).toBe("false");
  act(() => navigate({ account: "0xaccount", eventTypes: "VoteEvent" }));
  expect(screen.getByText("No events match the selected filters")).toBeTruthy();
  expect(
    screen
      .getByRole("button", { name: "Poll Vote" })
      .getAttribute("aria-pressed")
  ).toBe("true");
  expect(push).toHaveBeenCalledTimes(1);
});
