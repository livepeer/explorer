import {
  fetchThirdPartyBonders,
  noteAuthorizationChange,
  withAuthorization,
} from "./authorizations";

const WALLET = "0xAbC0000000000000000000000000000000000001";
const reply = (body: unknown) =>
  jest.fn().mockResolvedValue({ ok: true, json: async () => body });

describe("fetchThirdPartyBonders", () => {
  it("lists by the granting wallet's address, newest first", async () => {
    const fetch = reply({
      data: {
        thirdPartyBonderAuthorizations: [
          { id: "a", bonder: "0xA", authorizedTimestamp: 1 },
          { id: "b", bonder: "0xB", authorizedTimestamp: 2 },
        ],
      },
    });
    global.fetch = fetch;
    expect(await fetchThirdPartyBonders(WALLET)).toEqual([
      { bonder: "0xb", authorizedAt: 2 },
      { bonder: "0xa", authorizedAt: 1 },
    ]);
    const { variables } = JSON.parse(fetch.mock.calls[0][1].body);
    expect(variables.delegator).toBe(WALLET.toLowerCase());
  });

  it("reads as none on a subgraph from before these were indexed", async () => {
    global.fetch = reply({
      errors: [
        {
          message: "Type `Query` has no field `thirdPartyBonderAuthorizations`",
        },
      ],
    });
    expect(await fetchThirdPartyBonders(WALLET)).toEqual([]);
  });

  it("doesn't hide other errors as an empty list", async () => {
    global.fetch = reply({
      errors: [
        {
          message: "Type `ThirdPartyBonderAuthorization` has no field `bonder`",
        },
      ],
    });
    await expect(fetchThirdPartyBonders(WALLET)).rejects.toThrow("no field");
  });
});

describe("after a known change", () => {
  const OTHER = "0xAbC0000000000000000000000000000000000002";
  const none = { data: { thirdPartyBonderAuthorizations: [] } };

  it("reads the list as of the change's block or later", async () => {
    noteAuthorizationChange(OTHER, 120n);
    // An older block never moves it back.
    noteAuthorizationChange(OTHER, 100);
    const fetch = reply(none);
    global.fetch = fetch;
    await fetchThirdPartyBonders(OTHER);
    const { query, variables } = JSON.parse(fetch.mock.calls[0][1].body);
    expect(query).toContain("block: { number_gte: $minBlock }");
    expect(variables.minBlock).toBe(120);
  });

  it("uses a newer block another tab stored", async () => {
    const stored: Record<string, string> = {};
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (k: string) => stored[k] ?? null,
        setItem: (k: string, v: string) => (stored[k] = v),
      },
    });
    try {
      noteAuthorizationChange(OTHER, 130);
      stored["authorizations-changed"] = JSON.stringify({
        [OTHER.toLowerCase()]: 200,
      });
      const fetch = reply(none);
      global.fetch = fetch;
      await fetchThirdPartyBonders(OTHER);
      expect(JSON.parse(fetch.mock.calls[0][1].body).variables.minBlock).toBe(
        200
      );
    } finally {
      Reflect.deleteProperty(globalThis, "localStorage");
    }
  });

  it("doesn't pin a wallet with no known change", async () => {
    const fetch = reply(none);
    global.fetch = fetch;
    await fetchThirdPartyBonders(WALLET);
    const { query, variables } = JSON.parse(fetch.mock.calls[0][1].body);
    expect(query).not.toContain("number_gte");
    expect(variables).not.toHaveProperty("minBlock");
  });

  it("is an error, not an empty list, when no indexer is there yet", async () => {
    global.fetch = reply({
      errors: [{ message: "missing block: 120, latest: 110" }],
    });
    await expect(fetchThirdPartyBonders(OTHER)).rejects.toThrow("missing");
  });
});

describe("withAuthorization", () => {
  const a = { bonder: "0xa", authorizedAt: 1 };
  it("adds a wallet first, once", () => {
    expect(withAuthorization([a], "0xB", true, 5)).toEqual([
      { bonder: "0xb", authorizedAt: 5 },
      a,
    ]);
    expect(withAuthorization([a], "0xA", true, 5)).toEqual([a]);
  });
  it("leaves a list that hasn't been read unread", () => {
    expect(withAuthorization(undefined, "0xB", true, 5)).toBeUndefined();
    expect(withAuthorization(undefined, "0xB", false)).toBeUndefined();
  });
  it("removes a wallet", () => {
    expect(withAuthorization([a], "0xA", false)).toEqual([]);
  });
});

describe("near the chain's latest block", () => {
  const FRESH = "0xAbC0000000000000000000000000000000000003";
  const CHANGED = "0xAbC0000000000000000000000000000000000004";
  const row = { id: "a", bonder: "0xA", authorizedTimestamp: 1 };
  const list = {
    ok: true,
    json: async () => ({ data: { thirdPartyBonderAuthorizations: [row] } }),
  };
  const error = (message: string) => ({
    ok: true,
    json: async () => ({ errors: [{ message }] }),
  });
  const minBlocks = (fetch: jest.Mock) =>
    fetch.mock.calls.map(([, o]) => JSON.parse(o.body).variables.minBlock);

  it("asks an indexer that's near it, with no known change", async () => {
    const fetch = jest.fn().mockResolvedValue(list);
    global.fetch = fetch;
    expect(await fetchThirdPartyBonders(FRESH, 10_000n)).toHaveLength(1);
    expect(minBlocks(fetch)).toEqual([9_760]);
  });

  it.each([
    "bad indexers: {0x1: Unavailable(missing block: 9760, latest: 5), 0x2: Unavailable(too far behind)}",
    "Failed to decode `block.number_gte` value: `subgraph Qm has only indexed up to block number 5 and data for block number 9760 is therefore not yet available`",
  ])("falls back when none is: %s", async (message) => {
    const fetch = jest
      .fn()
      .mockResolvedValueOnce(error(message))
      .mockResolvedValue(list);
    global.fetch = fetch;
    expect(await fetchThirdPartyBonders(FRESH, 10_000n)).toHaveLength(1);
    expect(minBlocks(fetch)).toEqual([9_760, undefined]);
  });

  it("falls back no further than the last known change", async () => {
    noteAuthorizationChange(CHANGED, 9_000);
    const fetch = jest
      .fn()
      .mockResolvedValue(error("missing block: 9000, latest: 5"));
    global.fetch = fetch;
    await expect(fetchThirdPartyBonders(CHANGED, 10_000n)).rejects.toThrow();
    expect(minBlocks(fetch)).toEqual([9_760, 9_000]);
  });

  it("asks from a change newer than that", async () => {
    noteAuthorizationChange(CHANGED, 9_990);
    const fetch = jest.fn().mockResolvedValue(list);
    global.fetch = fetch;
    await fetchThirdPartyBonders(CHANGED, 10_000n);
    expect(minBlocks(fetch)).toEqual([9_990]);
  });

  it("doesn't ask twice on another error", async () => {
    const fetch = jest.fn().mockResolvedValue(error("boom"));
    global.fetch = fetch;
    await expect(fetchThirdPartyBonders(FRESH, 10_000n)).rejects.toThrow(
      "boom"
    );
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
