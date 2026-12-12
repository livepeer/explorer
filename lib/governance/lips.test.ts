import { IPFS_GATEWAYS } from "@/lib/ipfs";

import { getPollableLips } from "./lips";

const POLLED = "QmQTkG3vip3L3psbi4CwowBnY6WzaNersY6vrubBdvoq6c";
const lip = (n: number) => `---\nlip: ${n}\ntitle: T\nstatus: Proposed\n---\n`;
const document = () => new Response(JSON.stringify({ text: lip(1) }));

/** A response whose connection drops partway through the body. */
const cutOff = () =>
  new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"text":"---'));
        controller.error(new TypeError("terminated"));
      },
    })
  );

describe("getPollableLips", () => {
  const originalFetch = global.fetch;
  afterEach(() => {
    global.fetch = originalFetch;
  });

  /** LIP-1 and LIP-2 are proposed, and LIP-1 has a poll on chain. */
  function mockFetch(gateways: (() => Response)[]) {
    global.fetch = (async (input: string) => {
      const gateway = IPFS_GATEWAYS.findIndex((g) => input.startsWith(g.url));
      if (gateway >= 0) return gateways[gateway]();
      if (input.includes("/commits/")) return Response.json({ sha: "abc" });
      if (input.includes("/git/trees/"))
        return Response.json({
          tree: [{ path: "LIPs/LIP-1.md" }, { path: "LIPs/LIP-2.md" }],
        });
      if (input.includes("raw.githubusercontent.com"))
        return new Response(lip(input.endsWith("LIP-1.md") ? 1 : 2));
      return Response.json({ data: { polls: [{ proposal: POLLED }] } });
    }) as typeof fetch;
  }
  const pollable = async () => (await getPollableLips()).lips.map((l) => l.lip);

  it("leaves out a LIP that already has a poll", async () => {
    mockFetch([document, document]);
    await expect(pollable()).resolves.toEqual(["2"]);
  });

  it("uses the next gateway when a document is cut off", async () => {
    mockFetch([cutOff, document]);
    await expect(pollable()).resolves.toEqual(["2"]);
  });

  it("throws rather than guess when no gateway serves a document", async () => {
    mockFetch([cutOff, () => new Response("busy", { status: 429 })]);
    await expect(pollable()).rejects.toThrow("429");
  });

  it("skips a document too large to be a LIP", async () => {
    const huge = () => new Response("x".repeat(300 * 1024));
    mockFetch([huge, huge]);
    await expect(pollable()).resolves.toEqual(["2", "1"]);
  });
});
