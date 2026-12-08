import {
  getCompromisedOrchestrator,
  getReplacedOrchestrators,
  isPlaceholderAddress,
  resolveEntries,
} from "./compromisedOrchestrators";

const PEPENODE = "0xbc144f1a34f5b858900413d35bfb7cb6b3b0d65b";
const XODEAPP = "0xd00354656922168815fcd1e51cbddb9e359e3c7f";
const XODEAPP_NEW = "0x6235893e330df8b16bcfbc64475283bbe28d8948";
const OPEN_POOL = "0x5263e0ce3a97b634d8828ce4337ad0f70b30b077";
const VIDEO_MINER = "0xb1c579757622d8ca7bd42542cb0325de1c8e1f8d";
const OPEN_POOL_NEW = "0x1c685f6016b3c2ae66c63a779626025b2ba1193b";

describe("compromisedOrchestrators", () => {
  it("finds a compromised orchestrator regardless of address casing", () => {
    expect(getCompromisedOrchestrator(PEPENODE)?.name).toBe("pepenode.eth");
    expect(getCompromisedOrchestrator(PEPENODE.toUpperCase())?.name).toBe(
      "pepenode.eth"
    );
  });

  it("returns nothing for other or missing addresses", () => {
    expect(
      getCompromisedOrchestrator("0x0000000000000000000000000000000000000001")
    ).toBeUndefined();
    expect(getCompromisedOrchestrator(undefined)).toBeUndefined();
    expect(getReplacedOrchestrators(null)).toEqual([]);
  });

  it("maps a new address back to the orchestrator it replaces", () => {
    const entry = getCompromisedOrchestrator(XODEAPP);
    expect(entry?.newAddress).toBe(XODEAPP_NEW);
    expect(getReplacedOrchestrators(XODEAPP_NEW).map((e) => e.address)).toEqual(
      [XODEAPP]
    );
    expect(
      getReplacedOrchestrators(XODEAPP_NEW.toUpperCase()).map((e) => e.name)
    ).toEqual(["xodeapp.xyz"]);
  });

  it("maps a shared new address back to every orchestrator it replaces", () => {
    expect(getCompromisedOrchestrator(VIDEO_MINER)?.newAddress).toBe(
      OPEN_POOL_NEW
    );
    expect(
      getReplacedOrchestrators(OPEN_POOL_NEW).map((e) => e.address)
    ).toEqual([OPEN_POOL, VIDEO_MINER]);
  });

  it("has no new address until the operator announces one", () => {
    expect(getCompromisedOrchestrator(PEPENODE)?.newAddress).toBeNull();
  });

  it("never offers a placeholder new address in production", () => {
    const entries = [
      {
        address: "0xAAA0000000000000000000000000000000000001",
        name: "placeholder",
        newAddress: "0x00000000000000000000000000000000000000a1",
      },
      {
        address: "0xaaa0000000000000000000000000000000000002",
        name: "real",
        newAddress: "0xBBB0000000000000000000000000000000000002",
      },
    ];

    const production = resolveEntries(entries, true);
    expect(production[0].newAddress).toBeNull();
    expect(production[1].newAddress).toBe(
      "0xbbb0000000000000000000000000000000000002"
    );
    expect(production[0].address).toBe(
      "0xaaa0000000000000000000000000000000000001"
    );

    expect(resolveEntries(entries, false)[0].newAddress).toBe(
      "0x00000000000000000000000000000000000000a1"
    );
  });

  it("recognises placeholder addresses", () => {
    expect(
      isPlaceholderAddress("0x00000000000000000000000000000000000000a1")
    ).toBe(true);
    expect(isPlaceholderAddress(PEPENODE)).toBe(false);
  });
});
