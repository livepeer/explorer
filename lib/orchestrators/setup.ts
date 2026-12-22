import { formatLPT, fromWei } from "@/lib/format";
import { formatRate } from "@/lib/orchestrators/manage";
import type { ProposalAction } from "@/lib/safe/proposals";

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
  /** It has set rates before, even to zero. */
  ratesSet: boolean;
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
    // Zeros too, the first time: it's what shows they were chosen.
    !s.ratesSet ||
      s.rates.cut !== s.ratesNow.cut ||
      s.rates.share !== s.ratesNow.share
  );
  add("caller", s.caller);
  return steps;
}

/**
 * Rates of zero are what a wallet that never set any has, but some choose
 * them: `useHasSetRates` tells which.
 */
export const hasRates = (r: SetupState["ratesNow"]) => r.cut > 0 || r.share > 0;

/**
 * Whether a total stake gets into the active set next round. When the set is
 * full it takes more than its smallest member has, which moves as stake does.
 */
export function activeSetEntry({
  others,
  size,
  total,
  moving,
}: {
  /** Everyone with a place next round, without this one. */
  others: { id: string; stake: number }[];
  /** How many the active set holds. */
  size: number;
  /** This orchestrator's total stake, its delegators' included. */
  total: number;
  /** Stake that leaves another orchestrator to come here. */
  moving?: { from: string; amount: number };
}): { enters: boolean; threshold: number } {
  const stakes = others.map((o) =>
    o.id === moving?.from ? o.stake - moving.amount : o.stake
  );
  const threshold =
    stakes.length < size
      ? 0
      : // The smallest of the ones that would keep a place.
        stakes.sort((a, b) => b - a)[size - 1];
  return { enters: total > threshold, threshold };
}

export type QueuedSetup = {
  /** LPT added from the wallet, in wei. Stake it already has moves too. */
  amount: bigint;
  rates?: { cut: number; share: number };
  caller?: string;
};

/**
 * The setup a queued Safe transaction carries out for `account`: staking to
 * itself, with its rates and reward caller if they're in the same batch.
 * Null if it does anything besides, any of it twice, or approves more than it
 * stakes, so that a batch called a setup is only that.
 */
export function queuedSetup(
  actions: ProposalAction[],
  account: string
): QueuedSetup | null {
  let stake: bigint | undefined;
  let approved = 0n;
  const setup: Omit<QueuedSetup, "amount"> = {};
  const seen = new Set<string>();
  for (const a of actions) {
    if (seen.has(a.kind)) return null;
    seen.add(a.kind);
    if (a.kind === "delegate" && a.to === account.toLowerCase()) {
      stake = a.amount;
    } else if (a.kind === "setRates") {
      setup.rates = { cut: a.rewardCut, share: a.feeShare };
    } else if (a.kind === "setRewardCaller" && a.caller) {
      setup.caller = a.caller;
    } else if (a.kind === "approve") {
      approved = a.amount;
    } else {
      return null;
    }
  }
  return stake == null || approved > stake ? null : { amount: stake, ...setup };
}

/** What a queued setup would set, to check before signing it. */
export const setupTerms = (
  { amount, rates, caller }: QueuedSetup,
  formatAddress: (address: string) => string
) =>
  [
    amount > 0n
      ? `staking ${formatLPT(
          fromWei(amount)
        )} from the wallet and any existing stake`
      : "staking all of its existing stake",
    rates && `${formatRate(rates.cut)}% reward cut`,
    rates && `${formatRate(rates.share)}% fee share`,
    caller && `reward caller ${formatAddress(caller)}`,
  ]
    .filter(Boolean)
    .join(", ");
