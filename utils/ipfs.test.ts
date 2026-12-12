import { catIpfsJson, IPFS_GATEWAYS } from "./ipfs";

const HASH = "QmQTkG3vip3L3psbi4CwowBnY6WzaNersY6vrubBdvoq6c";
const DOCUMENT = { gitCommitHash: "abc", text: "---\nlip: 1\n---" };

const ok = () => new Response(JSON.stringify(DOCUMENT));

describe("catIpfsJson", () => {
  const fetchMock = jest.fn<Promise<Response>, [string]>();
  const originalFetch = global.fetch;

  beforeEach(() => {
    fetchMock.mockReset();
    global.fetch = fetchMock as unknown as typeof fetch;
  });
  afterAll(() => {
    global.fetch = originalFetch;
  });

  it("stops at the first gateway that answers", async () => {
    fetchMock.mockResolvedValueOnce(ok());

    await expect(catIpfsJson(HASH)).resolves.toEqual(DOCUMENT);
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      IPFS_GATEWAYS[0].url + HASH,
    ]);
  });

  it.each([
    ["is unreachable", () => Promise.reject(new TypeError("Failed to fetch"))],
    [
      "returns an error",
      () => Promise.resolve(new Response("{}", { status: 429 })),
    ],
    ["returns a web page", () => Promise.resolve(new Response("<html>"))],
  ])("falls back when a gateway %s", async (_, respond) => {
    fetchMock.mockImplementationOnce(respond).mockResolvedValueOnce(ok());

    await expect(catIpfsJson(HASH)).resolves.toEqual(DOCUMENT);
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(
      IPFS_GATEWAYS.map(({ url }) => url + HASH)
    );
  });

  it("throws when every gateway fails", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));

    await expect(catIpfsJson(HASH)).rejects.toThrow("Failed to fetch");
    expect(fetchMock).toHaveBeenCalledTimes(IPFS_GATEWAYS.length);
  });

  it("returns null without a hash", async () => {
    await expect(catIpfsJson(null)).resolves.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
