/**
 * Orchestrators whose keys are known to be compromised, and the address each
 * operator has moved to. Delegators are warned and pointed at the new address.
 *
 * Only add a `newAddress` the operator has confirmed through a channel the
 * attacker cannot control: whoever holds the old keys may also hold the old
 * ENS name and social accounts.
 */
export type CompromisedOrchestrator = {
  /** The compromised address, lowercase. */
  address: string;
  /** The operator's new address, lowercase, or null if not announced yet. */
  newAddress: string | null;
};

const COMPROMISED_ORCHESTRATORS: CompromisedOrchestrator[] = [
  {
    address: "0xbc144f1a34f5b858900413d35bfb7cb6b3b0d65b",
    newAddress: null,
  },
  {
    address: "0xd00354656922168815fcd1e51cbddb9e359e3c7f",
    newAddress: "0x6235893e330DF8b16bCFbC64475283BBE28D8948",
  },
  {
    address: "0x5263e0ce3a97b634d8828ce4337ad0f70b30b077",
    newAddress: "0x1C685f6016b3C2aE66c63a779626025B2BA1193b",
  },
  {
    address: "0x4a43b1d7e6227c8b0512e413f406555647ff7bdb",
    newAddress: "0xde293a6fc5a2b4be75f62f1fc5b8f0a631eb5361",
  },
  {
    address: "0x58887c5fe7d021ec63b72ac4021980027e6fafe1",
    newAddress: null,
  },
  {
    address: "0x3bbe84023c11c4874f493d70b370d26390e3c580",
    newAddress: null,
  },
  {
    address: "0x4f4758f7167b18e1f5b3c1a7575e3eb584894dbc",
    newAddress: "0xf7d936dc5a76e23570226b414333196775d346f5",
  },
  {
    // Shares its new address with 0x5263…b077: both moved to one orchestrator.
    address: "0xb1c579757622d8ca7bd42542cb0325de1c8e1f8d",
    newAddress: "0x1c685f6016b3c2ae66c63a779626025b2ba1193b",
  },
];

/** Placeholder addresses stand in until the real one is confirmed. */
export const isPlaceholderAddress = (address: string) =>
  /^0x0{30}/i.test(address);

/**
 * Drops placeholder new addresses in production builds, so a placeholder can
 * never be offered to a delegator as somewhere to move real stake.
 */
export const resolveEntries = (
  entries: CompromisedOrchestrator[],
  isProduction: boolean
): CompromisedOrchestrator[] =>
  entries.map((entry) => ({
    ...entry,
    address: entry.address.toLowerCase(),
    newAddress:
      !entry.newAddress ||
      (isProduction && isPlaceholderAddress(entry.newAddress))
        ? null
        : entry.newAddress.toLowerCase(),
  }));

/**
 * The lookups over a list of entries. The Explorer uses the ones below, over
 * the list above; tests build their own, so editing the list never breaks them.
 */
export const createRegistry = (entries: CompromisedOrchestrator[]) => ({
  getCompromisedOrchestrator: (
    address: string | null | undefined
  ): CompromisedOrchestrator | undefined => {
    if (!address) return undefined;
    const id = address.toLowerCase();
    return entries.find((entry) => entry.address === id);
  },

  /**
   * The compromised orchestrators that `address` replaces. Several can share
   * one new address.
   */
  getReplacedOrchestrators: (
    address: string | null | undefined
  ): CompromisedOrchestrator[] => {
    if (!address) return [];
    const id = address.toLowerCase();
    return entries.filter((entry) => entry.newAddress === id);
  },
});

export const { getCompromisedOrchestrator, getReplacedOrchestrators } =
  createRegistry(
    resolveEntries(
      COMPROMISED_ORCHESTRATORS,
      process.env.NODE_ENV === "production"
    )
  );
