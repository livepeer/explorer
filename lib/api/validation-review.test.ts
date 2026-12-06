/** @jest-environment node */

import { getEnsForAddress } from "@lib/api/ens";
import {
  GenerateProofInputSchema,
  GithubHandleSchema,
  RegionsSchema,
  TwitterHandleSchema,
} from "@lib/api/schemas";
import { l1PublicClient } from "@lib/chains";
import { fetchWithRetry } from "@lib/fetchWithRetry";
import { NextApiRequest, NextApiResponse } from "next";

import ensDataHandler from "../../pages/api/ens-data";
import generateProofHandler from "../../pages/api/generateProof";
import pipelinesHandler from "../../pages/api/pipelines";
import allScoresHandler from "../../pages/api/score";
import scoreHandler from "../../pages/api/score/[address]";
import proposalStateHandler from "../../pages/api/treasury/proposal/[proposalId]/state";
import uploadIpfsHandler from "../../pages/api/upload-ipfs";

jest.mock("@lib/api", () => jest.requireActual("@lib/api/api"));
jest.mock("@lib/chains", () => ({
  CHAIN_INFO: { 42161: { pricingUrl: "https://pricing.example" } },
  DEFAULT_CHAIN_ID: 42161,
  NETWORK_RPC_URLS: { 42161: ["https://rpc.example"] },
  l1PublicClient: { getEnsName: jest.fn(), getEnsText: jest.fn() },
}));
jest.mock("@lib/fetchWithRetry");

const address = "0x1111111111111111111111111111111111111111";
const otherAddress = "0x2222222222222222222222222222222222222222";
const score = {
  value: 0.9,
  region: "FRA",
  model: "model",
  pipeline: "pipeline",
  orchestrator: address,
};
const prices = [{ Address: address, PricePerPixel: 12 }];
let metrics: Record<string, unknown>;
const fetchMock = jest.mocked(fetchWithRetry);
const request = (query: NextApiRequest["query"]) =>
  ({ method: "GET", query } as NextApiRequest);
const response = () => {
  const res = {
    setHeader: jest.fn(),
    status: jest.fn().mockReturnThis(),
    json: jest.fn(),
  };
  return res as typeof res & NextApiResponse;
};

beforeEach(() => {
  jest.resetAllMocks();
  jest.spyOn(console, "error").mockImplementation(() => {});
  // Enforce output contracts in these handler regressions as well.
  jest.replaceProperty(process, "env", {
    ...process.env,
    NODE_ENV: "development",
    NEXT_PUBLIC_AI_METRICS_SERVER_URL: "https://ai.example",
    NEXT_PUBLIC_METRICS_SERVER_URL: "https://metrics.example",
    PINATA_JWT: "TEST_PINATA_JWT",
  });
  metrics = {};
  fetchMock.mockImplementation(async (url) => {
    const requestUrl = String(url);
    const body = requestUrl.includes("/api/aggregated_stats")
      ? metrics
      : requestUrl.includes("/api/top_ai_score")
      ? score
      : requestUrl.includes("/api/pipelines")
      ? { pipelines: [] }
      : prices;
    return new Response(JSON.stringify(body));
  });
  jest.mocked(l1PublicClient.getEnsName).mockResolvedValue("alice.eth");
});
afterEach(() => jest.restoreAllMocks());

describe("ENS website records", () => {
  it.each([
    ["example.com/path", "https://example.com/path"],
    ["//example.com/path", "https://example.com/path"],
    ["https://example.com/path", "https://example.com/path"],
    ["http://example.com/path", "http://example.com/path"],
    ["javascript:alert(1)", null],
    ["/relative/path", null],
    [null, null],
  ])(
    "normalizes or rejects %p without losing the identity",
    async (raw, url) => {
      (l1PublicClient.getEnsText as jest.Mock).mockImplementation(({ key }) =>
        Promise.resolve(key === "url" ? raw : null)
      );
      expect(await getEnsForAddress(address)).toEqual(
        expect.objectContaining({ name: "alice.eth", url })
      );
    }
  );
});

describe("empty regional metrics", () => {
  it("returns zero averages alongside healthy orchestrators in the batch", async () => {
    metrics = {
      [address]: {},
      [otherAddress]: {
        FRA: { success_rate: 0.8, round_trip_score: 0.6, score: 0.7 },
      },
    };
    const res = response();
    await allScoresHandler(request({}), res);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith({
      [address]: {
        pricePerPixel: 12,
        successRates: { FRA: 0, GLOBAL: 0 },
        roundTripScores: { FRA: 0, GLOBAL: 0 },
        scores: { FRA: 0, GLOBAL: 0 },
      },
      [otherAddress]: {
        pricePerPixel: 0,
        successRates: { FRA: 80, GLOBAL: 80 },
        roundTripScores: { FRA: 60, GLOBAL: 60 },
        scores: { FRA: 70, GLOBAL: 70 },
      },
    });
  });

  it("matches prices to checksummed metrics addresses", async () => {
    const checksummed = "0x52908400098527886E0F7030069857D2E4169EE7";
    metrics = {
      [checksummed]: {
        FRA: { success_rate: 0.8, round_trip_score: 0.6, score: 0.7 },
      },
    };
    fetchMock.mockImplementation(async (url) =>
      String(url).includes("/api/aggregated_stats")
        ? new Response(JSON.stringify(metrics))
        : new Response(
            JSON.stringify([
              { Address: checksummed.toLowerCase(), PricePerPixel: 7 },
            ])
          )
    );
    const res = response();
    await allScoresHandler(request({}), res);
    expect(res.json).toHaveBeenCalledWith({
      [checksummed]: expect.objectContaining({ pricePerPixel: 7 }),
    });
  });

  it("retains price and AI score when an orchestrator has no regional metrics", async () => {
    metrics = { [address]: {} };
    const res = response();
    await scoreHandler(request({ address }), res);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith({
      pricePerPixel: 12,
      topAIScore: score,
      successRates: { GLOBAL: 0 },
      roundTripScores: { GLOBAL: 0 },
      scores: { GLOBAL: 0 },
    });
  });
});

describe("upstream query parameters", () => {
  it.each(["NYC", "NYC&model=other", "NYC#suffix", "region+variant"])(
    "forwards region %p as one complete value",
    async (region) => {
      const res = response();
      await pipelinesHandler(request({ region }), res);
      expect(res.status).toHaveBeenCalledWith(200);
      const url = new URL(String(fetchMock.mock.calls[0][0]));
      expect(url.origin).toBe("https://ai.example");
      expect([...url.searchParams]).toEqual([["region", region]]);
      expect(url.hash).toBe("");
    }
  );

  it("forwards pipeline and model values without adding query syntax", async () => {
    const pipeline = "foo&model=bar#fragment";
    const model = "org/model+variant&extra=value";
    const res = response();
    await allScoresHandler(request({ pipeline, model }), res);
    expect(res.status).toHaveBeenCalledWith(200);
    const url = new URL(String(fetchMock.mock.calls[0][0]));
    expect(url.origin).toBe("https://ai.example");
    expect([...url.searchParams]).toEqual([
      ["pipeline", pipeline],
      ["model", model],
    ]);
    expect(url.hash).toBe("");
  });

  it.each([
    [{}, "https://metrics.example/api/aggregated_stats"],
    [
      { pipeline: "llm" },
      "https://ai.example/api/aggregated_stats?pipeline=llm",
    ],
  ])("keeps the upstream selection for %p", async (query, expectedUrl) => {
    const res = response();
    await allScoresHandler(request(query), res);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(fetchMock.mock.calls[0][0]).toBe(expectedUrl);
  });
});

describe("IPFS proposal commit hashes", () => {
  it.each(["g".repeat(40), "a".repeat(39), "a".repeat(41)])(
    "rejects malformed hash %p before contacting Pinata",
    async (gitCommitHash) => {
      const pinataFetch = jest
        .spyOn(globalThis, "fetch")
        .mockRejectedValue(new Error("Unexpected Pinata request"));
      const res = response();
      await uploadIpfsHandler(
        {
          method: "POST",
          body: { gitCommitHash, text: "proposal" },
        } as NextApiRequest,
        res
      );
      expect(res.status).toHaveBeenCalledWith(400);
      expect(pinataFetch).not.toHaveBeenCalled();
    }
  );

  it.each(["abcdef0123".repeat(4), "ABCDEF0123".repeat(4)])(
    "pins a proposal with a valid hexadecimal hash %p",
    async (gitCommitHash) => {
      const pinataFetch = jest
        .spyOn(globalThis, "fetch")
        .mockResolvedValue(new Response(JSON.stringify({ IpfsHash: "cid" })));
      const body = { gitCommitHash, text: "proposal" };
      const res = response();
      await uploadIpfsHandler({ method: "POST", body } as NextApiRequest, res);
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith({ hash: "cid" });
      expect(pinataFetch).toHaveBeenCalledWith(
        "https://api.pinata.cloud/pinning/pinJSONToIPFS",
        expect.objectContaining({ body: JSON.stringify(body) })
      );
    }
  );
});

describe("treasury proposal IDs", () => {
  it.each(["abc", "-1", (2n ** 256n).toString()])(
    "rejects %p before any contract call",
    async (proposalId) => {
      const res = response();
      await proposalStateHandler(request({ proposalId }), res);
      expect(res.status).toHaveBeenCalledWith(400);
    }
  );
});

describe("claim proof amounts", () => {
  const proofRequest = (amount: string) =>
    ({
      method: "POST",
      body: {
        account: address,
        delegate: otherAddress,
        stake: amount,
        fees: amount,
      },
    } as NextApiRequest);

  it("rejects amounts that do not fit in a uint256", async () => {
    const res = response();
    await generateProofHandler(proofRequest((2n ** 256n).toString()), res);
    expect(res.status).toHaveBeenCalledWith(400);
  });

  it("accepts the largest uint256", () => {
    expect(
      GenerateProofInputSchema.safeParse(
        proofRequest((2n ** 256n - 1n).toString()).body
      ).success
    ).toBe(true);
  });
});

describe("ENS subgraph accounts", () => {
  const subgraphReturns = (data: unknown) =>
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ data })));

  it.each([{}, { livepeerAccounts: null }])(
    "returns 502 for a malformed subgraph response %p",
    async (data) => {
      subgraphReturns(data);
      const res = response();
      await ensDataHandler(request({}), res);
      expect(res.status).toHaveBeenCalledWith(502);
    }
  );

  it("returns an empty list when the subgraph has no accounts", async () => {
    subgraphReturns({ livepeerAccounts: [] });
    const res = response();
    await ensDataHandler(request({}), res);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith([]);
  });
});

describe("IPFS proposal text", () => {
  it("limits the proposal text by UTF-8 bytes, not characters", async () => {
    const pinataFetch = jest
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new Error("Unexpected Pinata request"));
    const res = response();
    await uploadIpfsHandler(
      {
        method: "POST",
        // 200,000 emoji are 400,000 UTF-16 code units but 800,000 bytes.
        body: { gitCommitHash: "a".repeat(40), text: "😀".repeat(200_000) },
      } as NextApiRequest,
      res
    );
    expect(res.status).toHaveBeenCalledWith(400);
    expect(pinataFetch).not.toHaveBeenCalled();
  });
});

describe("metrics server regions", () => {
  it("drops invalid regions without discarding valid ones", () => {
    jest.spyOn(console, "warn").mockImplementation(() => {});
    const valid = { id: "FRA", name: "Frankfurt", type: "transcoding" };
    const result = RegionsSchema.safeParse({
      regions: [valid, { id: "NYC", name: "New York", type: "invalid" }, null],
    });
    expect(result.success && result.data.regions).toEqual([valid]);
    expect(console.warn).toHaveBeenCalledTimes(2);
  });
});

describe("malformed metrics regions", () => {
  beforeEach(() => {
    jest.spyOn(console, "warn").mockImplementation(() => {});
  });

  it("drops a malformed region without failing the whole batch", async () => {
    metrics = {
      [address]: {
        FRA: { success_rate: 0.8, round_trip_score: 0.6, score: 0.7 },
        NYC: { success_rate: null, round_trip_score: 0.5, score: 0.5 },
      },
      [otherAddress]: {
        FRA: null,
        NYC: { success_rate: 0.5, round_trip_score: 0.25, score: 0.75 },
      },
    };
    const res = response();
    await allScoresHandler(request({}), res);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith({
      [address]: {
        pricePerPixel: 12,
        successRates: { FRA: 80, NYC: 0, GLOBAL: 80 },
        roundTripScores: { FRA: 60, NYC: 0, GLOBAL: 60 },
        scores: { FRA: 70, NYC: 0, GLOBAL: 70 },
      },
      [otherAddress]: {
        pricePerPixel: 0,
        successRates: { FRA: 0, NYC: 50, GLOBAL: 50 },
        roundTripScores: { FRA: 0, NYC: 25, GLOBAL: 25 },
        scores: { FRA: 0, NYC: 75, GLOBAL: 75 },
      },
    });
  });

  it("keeps an orchestrator's valid regions when one is malformed", async () => {
    metrics = {
      [address]: {
        FRA: { success_rate: 0.8, round_trip_score: 0.6, score: 0.7 },
        NYC: null,
      },
    };
    const res = response();
    await scoreHandler(request({ address }), res);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({
        successRates: { FRA: 80, GLOBAL: 80 },
        roundTripScores: { FRA: 60, GLOBAL: 60 },
        scores: { FRA: 70, GLOBAL: 70 },
      })
    );
  });
});

describe("pricing rows", () => {
  it("keeps the price when a field the routes do not read is null", async () => {
    jest.spyOn(console, "warn").mockImplementation(() => {});
    const defaultFetch = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (url, ...rest) =>
      String(url).includes("pricing.example")
        ? new Response(
            JSON.stringify([
              {
                Address: address,
                PricePerPixel: 12,
                ServiceURI: null,
                Active: null,
              },
            ])
          )
        : defaultFetch(url, ...rest)
    );
    const res = response();
    await scoreHandler(request({ address }), res);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ pricePerPixel: 12 })
    );
  });
});

describe("ENS social handles", () => {
  it.each([
    ["alice_1", "alice_1"],
    ["@alice_1", "alice_1"],
    [" alice_1 ", "alice_1"],
    ["https://x.com/alice_1", "alice_1"],
    ["https://twitter.com/alice_1/", "alice_1"],
    ["https://mobile.twitter.com/alice_1", "alice_1"],
    ["http://www.x.com/@alice_1?s=21", "alice_1"],
    ["x.com/alice_1", "alice_1"],
    ["https://x.com/alice_1/status/1", null],
    ["https://example.com/alice_1", null],
    ["https://github.com/alice_1", null],
    ["javascript:alert(1)", null],
    ["not a handle", null],
  ])("reduces the Twitter record %p to %p", (raw, handle) => {
    const result = TwitterHandleSchema.safeParse(raw);
    expect(result.success ? result.data : null).toBe(handle);
  });

  it.each([
    ["stronk-dev", "stronk-dev"],
    ["@stronk-dev", "stronk-dev"],
    ["https://github.com/stronk-dev", "stronk-dev"],
    ["github.com/stronk-dev/", "stronk-dev"],
    ["https://www.github.com/stronk-dev#readme", "stronk-dev"],
    ["https://github.com/livepeer/go-livepeer", null],
    ["https://x.com/stronk-dev", null],
    ["-invalid", null],
  ])("reduces the GitHub record %p to %p", (raw, handle) => {
    const result = GithubHandleSchema.safeParse(raw);
    expect(result.success ? result.data : null).toBe(handle);
  });
});
