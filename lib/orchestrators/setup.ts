/**
 * Becoming an orchestrator: staking to yourself, setting what you keep, and
 * choosing who calls reward. What's left to sign is worked out from the
 * chain, so closing the dialog partway and opening it again carries on.
 */

export type SetupStep = "approve" | "stake" | "rates" | "caller";

export type SetupState = {
  /** Has stake of its own delegated to itself already. */
  registered: boolean;
  /** LPT to stake from the wallet, and what it may spend, in wei. */
  amount: bigint;
  allowance: bigint;
  /** The rates chosen, null until they're valid, and the ones on-chain. */
  rates: { cut: number | null; share: number | null };
  ratesNow: { cut: number; share: number };
  /** A reward caller has been entered. */
  caller: boolean;
  /** Signed and confirmed since the dialog opened. */
  done: ReadonlySet<SetupStep>;
};

/**
 * The transactions a setup takes, in the order the protocol accepts them:
 * it refuses rates from a wallet without stake of its own. A step already
 * settled on-chain is left out, unless it was signed here.
 */
export function setupSteps(
  s: SetupState
): { step: SetupStep; done: boolean }[] {
  const steps: { step: SetupStep; done: boolean }[] = [];
  const add = (step: SetupStep, needed: boolean) => {
    const done = s.done.has(step);
    if (needed || done) steps.push({ step, done });
  };
  const staked = s.registered || s.done.has("stake");
  add("approve", !staked && s.amount > 0n && s.allowance < s.amount);
  add("stake", !staked);
  add(
    "rates",
    s.rates.cut !== s.ratesNow.cut || s.rates.share !== s.ratesNow.share
  );
  add("caller", s.caller);
  return steps;
}

/** Rates of zero are what a wallet that never set any has. */
export const hasRates = (r: SetupState["ratesNow"]) => r.cut > 0 || r.share > 0;

/**
 * Whether a total stake gets into the active set next round. When the set is
 * full it takes more than its smallest member has, which moves as stake does.
 */
export function activeSetEntry({
  stakes,
  size,
  total,
}: {
  /** Total stake of each active orchestrator, without this one. */
  stakes: number[];
  /** How many the active set holds. */
  size: number;
  /** This orchestrator's total stake, its delegators' included. */
  total: number;
}): { enters: boolean; threshold: number } {
  const threshold =
    stakes.length < size
      ? 0
      : // The smallest of the ones that would keep a place.
        [...stakes].sort((a, b) => b - a)[size - 1];
  return { enters: total > threshold, threshold };
}
