import path from "path";
import { createPublicClient, custom } from "viem";
import type { Config } from "wagmi";
import { getPublicClient } from "wagmi/actions";

import { trackTransaction } from "./analytics";

jest.mock("@vercel/analytics", () => ({ track: jest.fn() }));
jest.mock("wagmi/actions", () => ({ getPublicClient: jest.fn() }));

// viem's shared watchers, by observer id. Internal, so not exported: read
// from the same file viem itself loads here.
const { listenersCache } = jest.requireActual<{
  listenersCache: Map<string, unknown[]>;
}>(
  path.join(
    path.dirname(require.resolve("viem/package.json")),
    "_cjs/utils/observe.js"
  )
);

const HASH = `0x${"ab".repeat(32)}` as const;
const RECEIPT = {
  blockHash: `0x${"cd".repeat(32)}`,
  blockNumber: "0x10",
  contractAddress: null,
  cumulativeGasUsed: "0x5208",
  effectiveGasPrice: "0x1",
  from: `0x${"11".repeat(20)}`,
  gasUsed: "0x5208",
  logs: [],
  logsBloom: `0x${"00".repeat(256)}`,
  status: "0x1",
  to: `0x${"22".repeat(20)}`,
  transactionHash: HASH,
  transactionIndex: "0x0",
  type: "0x2",
};

/** The app's client, as wagmi's hooks see it: one node that has the receipt. */
const appClient = () =>
  createPublicClient({
    transport: custom({
      request: async ({ method }: { method: string }) => {
        if (method === "eth_getTransactionReceipt") return RECEIPT;
        if (method === "eth_blockNumber") return "0x10";
        if (method === "eth_chainId") return "0xa4b1";
        throw new Error(`unexpected ${method}`);
      },
    }),
  });

/** Settles with the receipt, or "hung" if it hasn't after a moment. */
const within = (p: Promise<unknown>, ms = 500) =>
  Promise.race([
    p.then(() => "settled"),
    new Promise((r) => setTimeout(() => r("hung"), ms)),
  ]);

describe("trackTransaction's receipt wait", () => {
  // viem shares one watcher per client and hash, and the first waiter only
  // ever unsubscribes itself. Sharing it with the app's own wait left the
  // app's listener behind, and every later wait for the hash then hung.
  it("never leaves the app's own wait for the same hash stuck", async () => {
    const app = appClient();
    jest
      .mocked(getPublicClient)
      .mockReturnValue(app as unknown as ReturnType<typeof getPublicClient>);

    trackTransaction({} as Config, {
      action: "delegate",
      hash: HASH,
      chainId: 42161,
    });
    expect(
      await within(app.waitForTransactionReceipt({ hash: HASH, timeout: 0 }))
    ).toBe("settled");
    // A retry of the app's wait, as TanStack Query makes after a revert.
    expect(
      await within(app.waitForTransactionReceipt({ hash: HASH, timeout: 0 }))
    ).toBe("settled");
    // Nothing left waiting on the app's client.
    expect(
      [...listenersCache.keys()].filter((id) => id.includes(app.uid))
    ).toEqual([]);
  });
});
