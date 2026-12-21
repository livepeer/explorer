import { toEventOrder } from "./portfolio";

describe("toEventOrder", () => {
  it("reads the block and the log index from a subgraph event", () => {
    expect(
      toEventOrder({
        id: "0x5d6c1f0e-12",
        transaction: { blockNumber: "528877331" },
      })
    ).toEqual({ block: 528877331, logIndex: 12 });
  });
});
