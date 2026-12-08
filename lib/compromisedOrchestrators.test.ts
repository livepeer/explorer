import {
  getCompromisedOrchestrator,
  getReplacedOrchestrator,
  isPlaceholderAddress,
  resolveEntries,
} from "./compromisedOrchestrators";

const PEPENODE = "0xbc144f1a34f5b858900413d35bfb7cb6b3b0d65b";
const XODEAPP = "0xd00354656922168815fcd1e51cbddb9e359e3c7f";
const XODEAPP_NEW = "0x6235893e330df8b16bcfbc64475283bbe28d8948";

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
    expect(getReplacedOrchestrator(null)).toBeUndefined();
  });

  it("maps a new address back to the orchestrator it replaces", () => {
    const entry = getCompromisedOrchestrator(XODEAPP);
    expect(entry?.newAddress).toBe(XODEAPP_NEW);
    expect(getReplacedOrchestrator(XODEAPP_NEW)?.address).toBe(XODEAPP);
    expect(getReplacedOrchestrator(XODEAPP_NEW.toUpperCase())?.name).toBe(
      "xodeapp.xyz"
    );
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
