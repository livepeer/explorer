/** @jest-environment jsdom */
import { track } from "@vercel/analytics";
import { createPublicClient } from "viem";
import type { Config } from "wagmi";
import { getPublicClient } from "wagmi/actions";

import { notSwitched } from "@/lib/tx";

import {
  DELEGATION_EVENTS,
  redactUrl,
  routePattern,
  trackBridgeBlocked,
  trackBridgeOpened,
  trackDepositSettled,
  trackErrorShown,
  trackEventOnce,
  trackSafeProposal,
  trackStakingDialogOpened,
  trackTransaction,
  trackTransactionFailed,
  trackWalletConnected,
  trackWalletConnectOpened,
  UNBONDING_EVENTS,
  walletKind,
} from "./analytics";

jest.mock("@vercel/analytics", () => ({ track: jest.fn() }));
jest.mock("wagmi/actions", () => ({ getPublicClient: jest.fn() }));
// viem needs TextEncoder, which jsdom doesn't have. The receipt wait's own
// client is tested for real in analytics.receipt.test.ts.
jest.mock("viem", () => ({ createPublicClient: jest.fn(), custom: jest.fn() }));

describe("redactUrl", () => {
  const url = (u: string) =>
    (redactUrl({ type: "pageview", url: u }) as { url: string }).url;

  it("removes addresses from paths and queries", () => {
    expect(
      url(
        "https://beta.explorer.livepeer.org/accounts/0xB29178bd5e0da702ab69129048af7b9fcf222026"
      )
    ).toBe("https://beta.explorer.livepeer.org/accounts/[address]");
    expect(
      url(
        "https://beta.explorer.livepeer.org/activity?q=0xb29178bd5e0da702ab69129048af7b9fcf222026"
      )
    ).toBe("https://beta.explorer.livepeer.org/activity?q=[query]");
  });

  it("drops search text whatever it is, and leaves other params", () => {
    expect(
      url("https://beta.explorer.livepeer.org/activity?q=alice.xyz&filter=fees")
    ).toBe("https://beta.explorer.livepeer.org/activity?q=[query]&filter=fees");
    expect(
      url(
        "https://beta.explorer.livepeer.org/activity?filter=fees&q=titan-node.eth"
      )
    ).toBe("https://beta.explorer.livepeer.org/activity?filter=fees&q=[query]");
  });

  it("removes ENS names but leaves the host alone", () => {
    expect(
      url("https://beta.explorer.livepeer.org/accounts/titan-node.eth")
    ).toBe("https://beta.explorer.livepeer.org/accounts/[name]");
    expect(url("https://beta.explorer.livepeer.org/orchestrators")).toBe(
      "https://beta.explorer.livepeer.org/orchestrators"
    );
  });
});

describe("trackWalletConnected", () => {
  it("tags the page a wallet was connected from", () => {
    trackWalletConnected("/");
    trackWalletConnected("/orchestrators");
    trackWalletConnected(
      "/orchestrators/0xb29178bd5e0da702ab69129048af7b9fcf222026"
    );
    trackWalletConnected(
      "/accounts/0xb29178bd5e0da702ab69129048af7b9fcf222026"
    );
    trackWalletConnected("/network");
    expect(jest.mocked(track).mock.calls.map(([, p]) => p?.surface)).toEqual([
      "home",
      "orchestrators_list",
      "orchestrator_detail",
      "account",
      "other",
    ]);
  });

  it("skips governance, which needs a wallet for its own reasons", () => {
    trackWalletConnected("/governance/polls/new");
    expect(track).not.toHaveBeenCalled();
  });
});

describe("trackEventOnce", () => {
  it("tracks each key once, ignoring case", () => {
    trackEventOnce("orchestrator_detail_viewed", "0xAbC");
    trackEventOnce("orchestrator_detail_viewed", "0xabc");
    trackEventOnce("orchestrator_detail_viewed", "0xdef");
    expect(track).toHaveBeenCalledTimes(2);
  });
});

describe("trackTransaction", () => {
  const config = {} as Config;
  const hash = `0x${"ab".repeat(32)}` as const;
  const calls = () => jest.mocked(track).mock.calls;
  // How the receipt arrives: a status, or replaced in the wallet first.
  const receipt = (status: "success" | "reverted", replaced?: string) => {
    jest
      .mocked(getPublicClient)
      .mockReturnValue({} as ReturnType<typeof getPublicClient>);
    jest.mocked(createPublicClient).mockReturnValue({
      waitForTransactionReceipt: async ({
        onReplaced,
      }: {
        onReplaced: (r: { reason: string }) => void;
      }) => {
        if (replaced) onReplaced({ reason: replaced });
        return { status };
      },
    } as unknown as ReturnType<typeof createPublicClient>);
  };
  const settle = () => new Promise((r) => setTimeout(r, 0));

  it("tracks a delegation from sent to confirmed, with the funnel", async () => {
    receipt("success");
    trackTransaction(config, {
      action: "delegate",
      hash,
      chainId: 42161,
      connector: "metaMask",
      funnel: DELEGATION_EVENTS,
    });
    await settle();
    expect(calls()).toEqual([
      ["transaction_submitted", { action: "delegate", wallet: "browser" }],
      ["delegation_transaction_submitted", undefined],
      ["transaction_confirmed", { action: "delegate" }],
      ["delegation_transaction_confirmed", undefined],
    ]);
  });

  it("tracks a mined revert as failed, in the funnel too", async () => {
    receipt("reverted");
    trackTransaction(config, {
      action: "delegate",
      hash,
      chainId: 42161,
      connector: "walletConnect",
      funnel: DELEGATION_EVENTS,
    });
    await settle();
    expect(calls().slice(2)).toEqual([
      ["transaction_failed", { action: "delegate", reason: "reverted" }],
      ["delegation_transaction_failed", undefined],
    ]);
  });

  it("counts a cancelled transaction as replaced, and the funnel as neither", async () => {
    receipt("success", "cancelled");
    trackTransaction(config, {
      action: "delegate",
      hash,
      chainId: 42161,
      funnel: DELEGATION_EVENTS,
    });
    await settle();
    expect(calls().slice(2)).toEqual([
      ["transaction_failed", { action: "delegate", reason: "replaced" }],
    ]);
  });

  it("counts a sped-up transaction as the same one", async () => {
    receipt("success", "repriced");
    trackTransaction(config, { action: "bridge_deposit", hash, chainId: 1 });
    await settle();
    expect(calls().at(-1)).toEqual([
      "transaction_confirmed",
      { action: "bridge_deposit" },
    ]);
  });

  it("only sends the funnel events an action has", async () => {
    receipt("success");
    trackTransaction(config, {
      action: "undelegate",
      hash,
      chainId: 42161,
      funnel: UNBONDING_EVENTS,
    });
    await settle();
    expect(calls().map(([e]) => e)).toEqual([
      "transaction_submitted",
      "unbonding_or_exit_started",
      "transaction_confirmed",
    ]);
  });

  it("never sends the hash", async () => {
    receipt("success");
    trackTransaction(config, { action: "migrate", hash, chainId: 1 });
    await settle();
    expect(JSON.stringify(calls())).not.toContain("abab");
  });
});

describe("trackSafeProposal", () => {
  it("counts the proposal and nothing in the funnel", () => {
    trackSafeProposal("delegate");
    expect(jest.mocked(track).mock.calls).toEqual([
      ["safe_proposal_created", { action: "delegate" }],
    ]);
  });
});

describe("trackTransactionFailed", () => {
  it("sends the kind of failure, never its text", () => {
    const declined = Object.assign(new Error("User rejected the request."), {
      name: "UserRejectedRequestError",
    });
    trackTransactionFailed("vote_poll", declined);
    trackTransactionFailed("bridge_claim", notSwitched(declined));
    trackTransactionFailed("withdraw_fees", new Error("something odd"));
    expect(jest.mocked(track).mock.calls).toEqual([
      ["transaction_failed", { action: "vote_poll", reason: "rejected" }],
      [
        "transaction_failed",
        { action: "bridge_claim", reason: "wrong_network" },
      ],
      ["transaction_failed", { action: "withdraw_fees", reason: "unknown" }],
    ]);
  });
});

describe("walletKind", () => {
  it("names how the wallet is connected, from a short list", () => {
    expect(
      ["injected", "metaMask", "walletConnect", "baseAccount", "safe", "x"].map(
        walletKind
      )
    ).toEqual([
      "browser",
      "browser",
      "walletconnect",
      "coinbase",
      "safe",
      "other",
    ]);
    expect(walletKind(undefined)).toBe("other");
  });
});

describe("trackWalletConnectOpened", () => {
  it("tags the page, and skips governance as connects do", () => {
    trackWalletConnectOpened("/orchestrators");
    trackWalletConnectOpened("/governance/proposals/new");
    expect(jest.mocked(track).mock.calls).toEqual([
      ["wallet_connect_opened", { surface: "orchestrators_list" }],
    ]);
  });
});

describe("trackStakingDialogOpened", () => {
  it("tags the page it was opened on", () => {
    window.history.pushState(
      {},
      "",
      "/orchestrators/0xb29178bd5e0da702ab69129048af7b9fcf222026"
    );
    trackStakingDialogOpened("delegate");
    expect(jest.mocked(track).mock.calls).toEqual([
      [
        "staking_dialog_opened",
        { action: "delegate", surface: "orchestrator_detail" },
      ],
    ]);
  });
});

describe("routePattern", () => {
  it("names the route, never the address, name or id in it", () => {
    expect(
      [
        "/",
        "/orchestrators",
        "/orchestrators/0xb29178bd5e0da702ab69129048af7b9fcf222026",
        "/accounts/titan-node.eth",
        "/gateways/0xb29178bd5e0da702ab69129048af7b9fcf222026",
        "/governance",
        "/governance/polls/0xb29178bd5e0da702ab69129048af7b9fcf222026",
        "/governance/proposals/1234567890",
        "/governance/proposals/new",
        "/activity?q=alice.xyz",
      ].map(routePattern)
    ).toEqual([
      "/",
      "/orchestrators",
      "/orchestrators/[address]",
      "/accounts/[address]",
      "/gateways/[address]",
      "/governance",
      "/governance/polls/[id]",
      "/governance/proposals/[id]",
      "/governance/proposals/new",
      "/activity",
    ]);
  });

  it("calls anything else other, so nothing typed gets through", () => {
    expect(
      ["/titan-node.eth", "/accounts/alice.eth/extra", "/governance/x/y"].map(
        routePattern
      )
    ).toEqual(["other", "other", "other"]);
  });

  it("is what the error page sends", () => {
    trackErrorShown("/accounts/titan-node.eth");
    expect(jest.mocked(track).mock.calls).toEqual([
      ["error_boundary_shown", { route: "/accounts/[address]" }],
    ]);
  });
});

describe("bridge events", () => {
  it("name the direction and nothing about the wallet", () => {
    window.history.pushState({}, "", "/accounts/titan-node.eth");
    trackBridgeOpened("toArbitrum");
    trackBridgeBlocked("toEthereum", "bridge_changed");
    trackDepositSettled("retry", "15m_to_1h");
    expect(jest.mocked(track).mock.calls).toEqual([
      ["bridge_opened", { direction: "to_arbitrum", surface: "account" }],
      [
        "bridge_blocked",
        { direction: "to_ethereum", reason: "bridge_changed" },
      ],
      ["bridge_deposit_settled", { status: "retry", wait: "15m_to_1h" }],
    ]);
  });
});
