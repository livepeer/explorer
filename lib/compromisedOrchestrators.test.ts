import {
  createRegistry,
  isPlaceholderAddress,
  resolveEntries,
} from "./compromisedOrchestrators";

// Fixtures, not the live list: updating the registry must not need a test edit.
const UNANNOUNCED = "0xaaa0000000000000000000000000000000000001";
const MOVED = "0xaaa0000000000000000000000000000000000002";
const MOVED_NEW = "0xbbb0000000000000000000000000000000000002";
const SHARED_A = "0xaaa0000000000000000000000000000000000003";
const SHARED_B = "0xaaa0000000000000000000000000000000000004";
const SHARED_NEW = "0xbbb0000000000000000000000000000000000003";

const { getCompromisedOrchestrator, getReplacedOrchestrators } = createRegistry(
  resolveEntries(
    [
      { address: UNANNOUNCED, newAddress: null },
      // Mixed case, as a checksummed address would be entered.
      {
        address: MOVED.toUpperCase().replace("0X", "0x"),
        newAddress: MOVED_NEW.toUpperCase().replace("0X", "0x"),
      },
      { address: SHARED_A, newAddress: SHARED_NEW },
      { address: SHARED_B, newAddress: SHARED_NEW },
    ],
    true
  )
);

describe("compromisedOrchestrators", () => {
  it("finds a compromised orchestrator regardless of address casing", () => {
    expect(getCompromisedOrchestrator(MOVED)?.address).toBe(MOVED);
    expect(getCompromisedOrchestrator(MOVED.toUpperCase())?.address).toBe(
      MOVED
    );
  });

  it("returns nothing for other or missing addresses", () => {
    expect(
      getCompromisedOrchestrator("0x0000000000000000000000000000000000000001")
    ).toBeUndefined();
    expect(getCompromisedOrchestrator(MOVED_NEW)).toBeUndefined();
    expect(getCompromisedOrchestrator(undefined)).toBeUndefined();
    expect(getReplacedOrchestrators(null)).toEqual([]);
    expect(getReplacedOrchestrators(MOVED)).toEqual([]);
  });

  it("maps a new address back to the orchestrator it replaces", () => {
    expect(getCompromisedOrchestrator(MOVED)?.newAddress).toBe(MOVED_NEW);
    expect(getReplacedOrchestrators(MOVED_NEW).map((e) => e.address)).toEqual([
      MOVED,
    ]);
    expect(
      getReplacedOrchestrators(MOVED_NEW.toUpperCase()).map((e) => e.address)
    ).toEqual([MOVED]);
  });

  it("maps a shared new address back to every orchestrator it replaces", () => {
    expect(getReplacedOrchestrators(SHARED_NEW).map((e) => e.address)).toEqual([
      SHARED_A,
      SHARED_B,
    ]);
  });

  it("has no new address until the operator announces one", () => {
    expect(getCompromisedOrchestrator(UNANNOUNCED)?.newAddress).toBeNull();
  });

  it("never offers a placeholder new address in production", () => {
    const entries = [
      {
        address: "0xAAA0000000000000000000000000000000000001",
        newAddress: "0x00000000000000000000000000000000000000a1",
      },
      {
        address: "0xaaa0000000000000000000000000000000000002",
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
    expect(isPlaceholderAddress(UNANNOUNCED)).toBe(false);
  });
});
