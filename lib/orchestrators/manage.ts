/**
 * An orchestrator changing its own settings: the reward cut and fee share it
 * charges, as the BondingManager takes them, and when it refuses a change.
 */

/** The contract's 100%: rates are in parts per million. */
export const RATE_UNIT = 1_000_000;

/**
 * A typed percentage as the contract takes it, or null when it isn't one
 * from 0 to 100. Four decimals is all the contract can hold.
 */
export function parseRate(value: string): number | null {
  if (!/^(\d+\.?\d{0,4}|\.\d{1,4})$/.test(value)) return null;
  const rate = Math.round(Number(value) * (RATE_UNIT / 100));
  return rate <= RATE_UNIT ? rate : null;
}

/** A contract rate as a percentage to type or read: 125000 is "12.5". */
export const formatRate = (rate: number) => String(rate / (RATE_UNIT / 100));

export type RatesState = {
  /** Has stake of its own delegated to itself. */
  registered: boolean;
  active: boolean;
  lastRewardRound: number;
  currentRound: number;
  /** Someone has started the current round on-chain. */
  roundInitialized: boolean;
  /** In the last part of the round, when rates are frozen. */
  roundLocked: boolean;
};

export type RatesBlocker =
  | "unregistered"
  | "round_not_started"
  | "round_locked"
  | "reward_not_called";

/**
 * Why the protocol would refuse new rates now, or null when it wouldn't. The
 * same checks as `transcoderWithHint`, what lasts longest first, so nobody
 * waits for one only to meet the next.
 */
export function ratesBlocker(s: RatesState): RatesBlocker | null {
  if (!s.registered) return "unregistered";
  if (!s.roundInitialized) return "round_not_started";
  if (s.roundLocked) return "round_locked";
  if (s.active && s.lastRewardRound !== s.currentRound) {
    return "reward_not_called";
  }
  return null;
}
