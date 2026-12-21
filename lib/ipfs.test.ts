import { IPFS_GATEWAYS, readIpfs } from "./ipfs";

const HASH = "QmQTkG3vip3L3psbi4CwowBnY6WzaNersY6vrubBdvoq6c";

describe("readIpfs", () => {
  it("stops at the first gateway that answers", async () => {
    const read = jest.fn().mockResolvedValue("doc");

    await expect(readIpfs(HASH, read)).resolves.toBe("doc");
    expect(read.mock.calls.map(([url]) => url)).toEqual([
      IPFS_GATEWAYS[0].url + HASH,
    ]);
  });

  it("falls back when a gateway fails", async () => {
    const read = jest
      .fn()
      .mockRejectedValueOnce(new Error("down"))
      .mockResolvedValueOnce("doc");

    await expect(readIpfs(HASH, read)).resolves.toBe("doc");
    expect(read.mock.calls.map(([url]) => url)).toEqual(
      IPFS_GATEWAYS.map((g) => g.url + HASH)
    );
  });

  it("keeps a null result instead of trying elsewhere", async () => {
    const read = jest.fn().mockResolvedValue(null);

    await expect(readIpfs(HASH, read)).resolves.toBeNull();
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("throws when every gateway fails", async () => {
    const read = jest.fn().mockRejectedValue(new Error("down"));

    await expect(readIpfs(HASH, read)).rejects.toThrow("down");
    expect(read).toHaveBeenCalledTimes(IPFS_GATEWAYS.length);
  });
});
