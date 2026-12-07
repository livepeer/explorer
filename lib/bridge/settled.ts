import type { DepositStatus, TrackedDeposit } from "./types";

/*
 * Deposits sent from this browser, remembered until they end, so how each
 * one ended can be counted once (lib/analytics.ts). The list of deposits
 * the app reads covers every address in the portfolio, which can include
 * other people's, so only these are counted. The transaction is the key and
 * stays in this browser: only the status and a rough wait are ever sent.
 */

/**
 * Where a deposit is counted: where it ends, or where it gets stuck.
 * "lapsed" is under-counted: the server lists deposits for 8 days and a
 * ticket lapses after 7, so it's only seen if the portfolio is opened in
 * that window.
 */
export type Settled = Exclude<DepositStatus, "processing">;

const SETTLED = new Set<string>(["arrived", "retry", "failed", "lapsed"]);

/** How long it took to get there, from sending it to seeing it. */
export type Wait = "under_15m" | "15m_to_1h" | "over_1h";

export type Watched = {
  /** The Ethereum transaction, lowercased. */
  tx: string;
  /** Unix seconds. */
  sentAt: number;
  /** Counted already: only "retry" can be followed by another. */
  seen: Settled[];
};

const FINAL = new Set<DepositStatus>(["arrived", "failed", "lapsed"]);

/**
 * Long enough for a retry to run out (Arbitrum keeps a ticket a week), so
 * one that's never reported isn't watched for ever.
 */
const KEEP_SEC = 14 * 86_400;

export const waitFor = (sec: number): Wait =>
  sec < 15 * 60 ? "under_15m" : sec < 60 * 60 ? "15m_to_1h" : "over_1h";

/**
 * What's new among the watched deposits, and what's still worth watching:
 * each status once per deposit, and a deposit is forgotten once it ends.
 */
export function settle(
  watched: Watched[],
  deposits: TrackedDeposit[],
  nowSec: number
): { watched: Watched[]; settled: { status: Settled; wait: Wait }[] } {
  const settled: { status: Settled; wait: Wait }[] = [];
  const next: Watched[] = [];
  for (const w of watched) {
    const d = deposits.find((x) => x.l1Tx.toLowerCase() === w.tx);
    if (!d || d.status === "processing") {
      if (nowSec - w.sentAt < KEEP_SEC) next.push(w);
      continue;
    }
    const status = d.status;
    if (!w.seen.includes(status)) {
      settled.push({ status, wait: waitFor(nowSec - d.sentAt) });
    }
    if (!FINAL.has(status)) {
      next.push(
        w.seen.includes(status) ? w : { ...w, seen: [...w.seen, status] }
      );
    }
  }
  return { watched: next, settled };
}

const KEY = "livepeer-explorer.bridge-deposits-sent";

/** An entry as this file writes it; anything else in storage is dropped. */
const isWatched = (w: unknown): w is Watched => {
  const x = w as Partial<Watched> | null;
  return (
    typeof x === "object" &&
    x !== null &&
    typeof x.tx === "string" &&
    typeof x.sentAt === "number" &&
    Array.isArray(x.seen) &&
    x.seen.every((s) => SETTLED.has(s))
  );
};

function read(): Watched[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(list) ? list.filter(isWatched) : [];
  } catch {
    return [];
  }
}

/** Whether it was stored: off or full, and nothing is counted. */
function write(list: Watched[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
    return true;
  } catch {
    return false;
  }
}

/** Remembers a deposit sent from here, to count how it ends. */
export function watchDeposit(tx: string, sentAt: number) {
  const key = tx.toLowerCase();
  write([...read().filter((w) => w.tx !== key), { tx: key, sentAt, seen: [] }]);
}

/**
 * The watched deposits that reached a new status in `deposits`, each
 * returned once however often it's read, across page loads and tabs. Only
 * once that's stored: otherwise every load would count it again.
 */
export function takeSettledDeposits(
  deposits: TrackedDeposit[],
  nowSec: number
) {
  const list = read();
  if (!list.length) return [];
  const { watched, settled } = settle(list, deposits, nowSec);
  if (!settled.length) {
    if (watched.length !== list.length) write(watched);
    return [];
  }
  return write(watched) ? settled : [];
}
