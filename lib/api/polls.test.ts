import { catIpfsJson } from "utils/ipfs";

import { getPollExtended, getPollTitle } from "./polls";

jest.mock("@lib/chains", () => ({
  AVERAGE_L1_BLOCK_TIME: 12,
  CHAIN_INFO: {},
  l2Provider: {},
}));
jest.mock("apollo", () => ({
  getApollo: () => ({
    query: async () => ({ data: { protocol: { totalActiveStake: "100" } } }),
  }),
}));
jest.mock("utils/ipfs", () => ({ catIpfsJson: jest.fn() }));

const poll = {
  id: "0x0f7e33a3601a3e94a3d5bd245587fa6cf210071a",
  proposal: "QmQTkG3vip3L3psbi4CwowBnY6WzaNersY6vrubBdvoq6c",
  endBlock: "200",
  quorum: "333300",
  quota: "500000",
  tally: { yes: "30", no: "10" },
  votes: [],
} as unknown as Parameters<typeof getPollExtended>[0];

describe("getPollExtended", () => {
  it("includes the proposal text", async () => {
    jest.mocked(catIpfsJson).mockResolvedValue({
      gitCommitHash: "abc",
      text: "---\nlip: 123\ntitle: Restart\n---\nBody",
    });

    const result = await getPollExtended(poll, 100);

    expect(getPollTitle(result)).toBe("Restart (LIP-123)");
    expect(result.attributes?.text).toBe("Body");
  });

  it("still returns the votes when the text can't be loaded", async () => {
    jest.mocked(catIpfsJson).mockRejectedValue(new TypeError("Failed"));

    const result = await getPollExtended(poll, 100);

    expect(result.attributes).toBeNull();
    expect(result.percent.yes).toBe(0.75);
    expect(result.status).toBe("active");
    expect(getPollTitle(result)).toBe("Poll 0x0f7e33…");
  });
});
