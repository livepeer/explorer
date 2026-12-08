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
  /**
   * Name shown when the address has no ENS name. Kept here because an
   * operator who points their ENS name at the new address leaves the old one
   * unnamed, and delegators know the orchestrator by its name.
   */
  name: string;
  /** The operator's new address, lowercase, or null if not announced yet. */
  newAddress: string | null;
};

const COMPROMISED_ORCHESTRATORS: CompromisedOrchestrator[] = [
  {
    address: "0xbc144f1a34f5b858900413d35bfb7cb6b3b0d65b",
    name: "pepenode.eth",
    newAddress: null,
  },
  {
    address: "0xd00354656922168815fcd1e51cbddb9e359e3c7f",
    name: "xodeapp.xyz",
    newAddress: "0x6235893e330DF8b16bCFbC64475283BBE28D8948",
  },
  {
    address: "0x5263e0ce3a97b634d8828ce4337ad0f70b30b077",
    name: "open-pool.eth",
    newAddress: "0x1C685f6016b3C2aE66c63a779626025B2BA1193b",
  },
  {
    address: "0x4a43b1d7e6227c8b0512e413f406555647ff7bdb",
    name: "ftkstaking.eth",
    newAddress: "0xde293a6fc5a2b4be75f62f1fc5b8f0a631eb5361",
  },
  {
    // Moved to the same new orchestrator as open-pool.eth.
    address: "0xb1c579757622d8ca7bd42542cb0325de1c8e1f8d",
    name: "video-miner.eth",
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

const entries = resolveEntries(
  COMPROMISED_ORCHESTRATORS,
  process.env.NODE_ENV === "production"
);

export const getCompromisedOrchestrator = (
  address: string | null | undefined
): CompromisedOrchestrator | undefined => {
  if (!address) return undefined;
  const id = address.toLowerCase();
  return entries.find((entry) => entry.address === id);
};

/**
 * The compromised orchestrators that `address` replaces. Several can share
 * one new address.
 */
export const getReplacedOrchestrators = (
  address: string | null | undefined
): CompromisedOrchestrator[] => {
  if (!address) return [];
  const id = address.toLowerCase();
  return entries.filter((entry) => entry.newAddress === id);
};
