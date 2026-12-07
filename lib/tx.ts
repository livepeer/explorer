/**
 * A mined transaction that failed: its receipt arrived, but its status says
 * the call reverted, so nothing on-chain changed.
 */
export const REVERTED =
  "The transaction reverted, so nothing changed. Check it on Arbiscan.";

export const REJECTED = "Request rejected in wallet";
export const NOT_ENOUGH_LPT =
  "Your wallet no longer has enough LPT for this amount.";
export const APPROVAL_REMOVED =
  "Your LPT approval was removed. Approve again to continue.";

/**
 * Why a transaction didn't go through, as a short fixed list: what's counted
 * (lib/analytics.ts), where the message itself never is.
 */
export type TxFailure =
  /** Declined in the wallet. */
  | "rejected"
  /** The wallet is on another account than the one this is for. */
  | "wrong_account"
  /** The wallet is on another network and didn't switch. */
  | "wrong_network"
  /** Not enough ETH for the fee. */
  | "insufficient_gas"
  | "insufficient_lpt"
  | "allowance_removed"
  /** Held until the orchestrator calls reward (ILLEGAL_CLAIM_EARNINGS). */
  | "reward_hold"
  /** A bridge withdrawal that was claimed already. */
  | "already_claimed"
  /** One of this app's own checks stopped it before the wallet was asked. */
  | "blocked"
  /** The wallet or node found it would revert, so it was never sent. */
  | "would_revert"
  /** Mined, and reverted. */
  | "reverted"
  /** Cancelled in the wallet, or replaced there by another transaction. */
  | "replaced"
  /** The node couldn't be reached, or timed out. */
  | "rpc_error"
  | "unknown";

/**
 * Raised by this app's own checks, before the wallet is asked to sign: its
 * message is shown as it is, and `reason` says which kind of stop it was.
 */
export class TxBlocked extends Error {
  constructor(message: string, readonly reason: TxFailure = "blocked") {
    super(message);
    this.name = "TxBlocked";
  }
}

type Thrown = {
  name?: unknown;
  code?: unknown;
  message?: unknown;
  shortMessage?: unknown;
  cause?: unknown;
};

/** An error and what caused it, outermost first (viem nests the wallet's). */
function chain(e: unknown) {
  const out: Thrown[] = [];
  for (
    let c = e, depth = 0;
    c && typeof c === "object" && depth < 10;
    c = (c as Thrown).cause, depth++
  ) {
    out.push(c as Thrown);
  }
  return out;
}

const NAMED: [TxFailure, RegExp][] = [
  ["rejected", /^UserRejectedRequestError$/],
  ["insufficient_gas", /^InsufficientFundsError$/],
  [
    "wrong_network",
    /Chain(Mismatch|NotConfigured)Error$|^SwitchChain(NotSupported)?Error$/,
  ],
  ["wrong_account", /^ConnectorAccountNotFoundError$/],
  ["would_revert", /Revert(ed)?Error$|^ContractFunctionZeroDataError$/],
  [
    "rpc_error",
    /^(HttpRequest|WebSocketRequest|Timeout|InternalRpc|LimitExceededRpc|ResourceUnavailableRpc)Error$/,
  ],
];

/**
 * A wallet or contract error as a line people can read, and the kind of
 * failure it was. Every flow that signs something reads its errors here, so
 * the same failure reads the same wherever it happens.
 */
export function describeTxError(e: unknown): {
  reason: TxFailure;
  message: string;
} {
  if (e instanceof TxBlocked) return { reason: e.reason, message: e.message };

  const full = e instanceof Error ? e.message : String(e);
  const msg =
    e instanceof Error
      ? (e as { shortMessage?: string }).shortMessage ?? e.message
      : String(e);
  const causes = chain(e);
  const named = (reason: TxFailure) => {
    const pattern = NAMED.find(([r]) => r === reason)![1];
    return causes.some(
      (c) => typeof c.name === "string" && pattern.test(c.name)
    );
  };

  // 4001 is EIP-1193's "user rejected", whatever the wallet calls it.
  if (
    /user rejected|denied/i.test(msg) ||
    named("rejected") ||
    causes.some((c) => c.code === 4001)
  ) {
    return { reason: "rejected", message: REJECTED };
  }
  // Used on every network: the wallet's prompt says which one it's on.
  if (/insufficient funds/i.test(full) || named("insufficient_gas")) {
    return {
      reason: "insufficient_gas",
      message: "Not enough ETH on this network for the transaction's fee.",
    };
  }
  // A revert's reason is on a later line, so these check the full message.
  if (/ALREADY_SPENT/.test(full)) {
    return {
      reason: "already_claimed",
      message: "This withdrawal was already claimed.",
    };
  }
  if (/insufficient allowance|exceeds allowance/i.test(full)) {
    return { reason: "allowance_removed", message: APPROVAL_REMOVED };
  }
  if (/exceeds balance|insufficient balance/i.test(full)) {
    return { reason: "insufficient_lpt", message: NOT_ENOUGH_LPT };
  }
  if (/ILLEGAL_CLAIM_EARNINGS/.test(full)) {
    return {
      reason: "reward_hold",
      message:
        "The orchestrator hasn't called reward yet this round, and the protocol holds this until it does so nobody misses this round's rewards. Try again later this round.",
    };
  }

  // "…reverted with the following reason:" puts the reason on the next line.
  const [first, ...rest] = msg.split("\n").map((l) => l.trim());
  const next = rest.find(Boolean);
  const message = /:$/.test(first) && next ? `${first} ${next}` : first;

  const reason: TxFailure =
    named("wrong_network") ||
    /chain mismatch|does not match the target chain/i.test(full)
      ? "wrong_network"
      : named("wrong_account")
      ? "wrong_account"
      : named("would_revert") || /\brevert/i.test(full)
      ? "would_revert"
      : named("rpc_error") ||
        /failed to fetch|timed out|took too long/i.test(full)
      ? "rpc_error"
      : "unknown";
  return { reason, message };
}

/**
 * A network switch that failed or was declined, as its own kind of stop:
 * nothing was asked to be signed yet. Reads as the error itself did.
 */
export const notSwitched = (e: unknown) =>
  new TxBlocked(describeTxError(e).message, "wrong_network");

/** The line to show for a wallet or contract error. */
export const txErrorMessage = (e: unknown) => describeTxError(e).message;
