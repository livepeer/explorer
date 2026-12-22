import { type BeforeSend, track } from "@vercel/analytics";
import { createPublicClient, custom } from "viem";
import type { Config } from "wagmi";
import { getPublicClient } from "wagmi/actions";

import { describeTxError, type TxFailure } from "@/lib/tx";

/*
 * Two sets of events. The delegation funnel from the instrumentation plan
 * (livepeer/explorer#722), whose names match the previous explorer's, so the
 * two versions can be compared event for event in Web Analytics, split by
 * hostname. And how every transaction the app sends ends, so a failure says
 * what kind it was and not only that it happened.
 *
 * Nothing tracked identifies anyone: no addresses, ENS names, transaction
 * hashes, amounts or error text, in event properties or in URLs. Every
 * property is one of a short fixed list, and an event carries at most two
 * (the Pro plan's limit).
 */

export type FunnelEvent =
  | "earn_entry_point_clicked"
  | "orchestrators_nav_clicked"
  | "orchestrators_page_viewed"
  | "orchestrator_detail_viewed"
  | "wallet_connected"
  | "delegation_form_started"
  | "delegation_transaction_submitted"
  | "delegation_transaction_confirmed"
  | "delegation_transaction_failed"
  | "account_delegating_tab_viewed"
  | "redelegation_started"
  | "unbonding_or_exit_started";

/** What the app sends: one name per kind of transaction. */
export type TxAction =
  // Staking. A first delegation, adding to one, and moving to another
  // orchestrator are the same call, told apart by where the stake is.
  | "delegate"
  | "delegate_more"
  | "switch"
  | "approve"
  | "undelegate"
  | "redelegate"
  | "withdraw_stake"
  | "withdraw_fees"
  | "transfer"
  | "authorize"
  | "claim_migrated"
  // An orchestrator's own settings
  | "set_reward_caller"
  | "set_rates"
  | "become_orchestrator"
  // Governance
  | "vote_poll"
  | "vote_proposal"
  | "create_poll"
  | "propose"
  | "queue_proposal"
  | "execute_proposal"
  // The LPT bridge
  | "bridge_approve"
  | "bridge_deposit"
  | "bridge_withdraw"
  | "bridge_claim"
  | "bridge_retry"
  // Stake and funds left on Ethereum (LIP-73)
  | "migrate";

export type TransactionEvent =
  | "transaction_submitted"
  | "transaction_confirmed"
  | "transaction_failed"
  | "safe_proposal_created";

/** Where people start things, and where the app lets them down. */
export type JourneyEvent =
  | "staking_dialog_opened"
  | "wallet_connect_opened"
  | "error_boundary_shown";

/** The LPT bridge, past what its transactions already say. */
export type BridgeEvent =
  | "bridge_opened"
  | "bridge_blocked"
  | "bridge_deposit_settled";

export type AnalyticsEvent =
  | FunnelEvent
  | TransactionEvent
  | JourneyEvent
  | BridgeEvent;

/** Query parameters holding what someone typed, sent only as "[query]". */
const TYPED_PARAMS = /([?&]q=)[^&#]*/g;

/**
 * Replaces addresses and ENS names in tracked URLs, e.g. `/accounts/0x…`,
 * and drops search text entirely: names can end in any TLD (`alice.xyz`),
 * so a pattern can't reliably catch them there.
 */
export const redactUrl: BeforeSend = (event) => ({
  ...event,
  url: event.url
    .replace(TYPED_PARAMS, "$1[query]")
    .replace(/0x[0-9a-fA-F]{40}/g, "[address]")
    .replace(/[\w-]+(\.[\w-]+)*\.eth\b/gi, "[name]"),
});

let queued = false;

/**
 * `track` drops events until <Analytics /> has mounted and set up its queue,
 * and on a full page load a page's own effects run first. So set up the same
 * queue here, with the redaction ahead of any event, and let the script work
 * through it once it loads.
 */
function ensureQueue() {
  if (queued) return;
  queued = true;
  window.va ??= (...params: [string, unknown?]) => {
    (window.vaq ??= []).push(params);
  };
  window.va("beforeSend", redactUrl);
}

export function trackEvent(
  event: AnalyticsEvent,
  properties?: Record<string, string>
) {
  if (typeof window === "undefined") return;
  ensureQueue();
  track(event, properties);
}

const trackedOnce = new Set<string>();

/**
 * Tracks `event` at most once per page session for `key`, e.g. once per
 * orchestrator however often its page is revisited.
 */
export function trackEventOnce(event: FunnelEvent, key: string) {
  const id = `${event}:${key.toLowerCase()}`;
  if (trackedOnce.has(id)) return;
  trackedOnce.add(id);
  trackEvent(event);
}

/** Coarse page a wallet was connected from; never identifying. */
function connectSurface(path: string) {
  if (path === "/") return "home";
  if (path === "/orchestrators") return "orchestrators_list";
  if (path.startsWith("/orchestrators/")) return "orchestrator_detail";
  if (path.startsWith("/accounts/")) return "account";
  return "other";
}

/**
 * Tracks a wallet connect as delegation intent, tagged with the page it was
 * made from. Governance needs a wallet for its own reasons, so connects
 * there aren't tracked.
 */
export function trackWalletConnected(path: string) {
  if (path.startsWith("/governance")) return;
  trackEvent("wallet_connected", { surface: connectSurface(path) });
}

/** The connect screen was shown; skipped on governance, as connects are. */
export function trackWalletConnectOpened(path: string) {
  if (path.startsWith("/governance")) return;
  trackEvent("wallet_connect_opened", { surface: connectSurface(path) });
}

/** The page this is on, as a surface (see connectSurface). */
const currentSurface = () =>
  connectSurface(typeof window === "undefined" ? "" : window.location.pathname);

/**
 * A staking dialog was opened, from wherever it was. A delegation counts as
 * "delegate" here: whether it adds to one or switches isn't read yet.
 */
export function trackStakingDialogOpened(action: TxAction) {
  trackEvent("staking_dialog_opened", { action, surface: currentSurface() });
}

const ADDRESSED = new Set(["accounts", "gateways", "orchestrators"]);
const STATIC = new Set([
  "activity",
  "gateways",
  "governance",
  "network",
  "orchestrators",
]);

/**
 * The route a path belongs to, e.g. `/orchestrators/[address]`: an address,
 * ENS name or id is never part of it. A path that isn't one of the app's
 * routes is "other", so what's sent is always one of a short list.
 */
export function routePattern(path: string) {
  const [first, second, third, ...rest] = path
    .split(/[?#]/)[0]
    .split("/")
    .filter(Boolean);
  if (!first) return "/";
  if (!second) return STATIC.has(first) ? `/${first}` : "other";
  if (third === undefined && ADDRESSED.has(first)) return `/${first}/[address]`;
  if (
    first === "governance" &&
    (second === "polls" || second === "proposals") &&
    third !== undefined &&
    rest.length === 0
  ) {
    return `/governance/${second}/${third === "new" ? "new" : "[id]"}`;
  }
  return "other";
}

/** Which way LPT is bridged, as the bridge dialog names it. */
type Direction = "toArbitrum" | "toEthereum";
const DIRECTION: Record<Direction, string> = {
  toArbitrum: "to_arbitrum",
  toEthereum: "to_ethereum",
};

/** The bridge dialog was opened, once its direction is settled. */
export function trackBridgeOpened(direction: Direction) {
  trackEvent("bridge_opened", {
    direction: DIRECTION[direction],
    surface: currentSurface(),
  });
}

/** Why one of the bridge's own checks stopped it before signing. */
export type BridgeBlock =
  /** Arbitrum or Livepeer changed the bridge contracts (BridgeChanged). */
  | "bridge_changed"
  /** Arbitrum's side of a deposit is priced far too high (FeesTooHigh). */
  | "fee_too_high"
  /** A contract that isn't a Safe, whose other side nobody can vouch for. */
  | "unsupported_destination";

export function trackBridgeBlocked(direction: Direction, reason: BridgeBlock) {
  trackEvent("bridge_blocked", { direction: DIRECTION[direction], reason });
}

/**
 * A deposit sent from this browser reached a status worth counting (see
 * lib/bridge/settled.ts), and roughly how long it took to get there.
 */
export function trackDepositSettled(
  status: "arrived" | "retry" | "failed" | "lapsed",
  wait: "under_15m" | "15m_to_1h" | "over_1h"
) {
  trackEvent("bridge_deposit_settled", { status, wait });
}

/** The error page was shown, and on which route. */
export function trackErrorShown(path: string) {
  trackEvent("error_boundary_shown", { route: routePattern(path) });
}

export type TransactionEvents = {
  submitted: FunnelEvent;
  confirmed?: FunnelEvent;
  failed?: FunnelEvent;
};

export const DELEGATION_EVENTS: TransactionEvents = {
  submitted: "delegation_transaction_submitted",
  confirmed: "delegation_transaction_confirmed",
  failed: "delegation_transaction_failed",
};
/** Switching orchestrator, or putting undelegating LPT back. */
export const REDELEGATION_EVENTS: TransactionEvents = {
  submitted: "redelegation_started",
};
export const UNBONDING_EVENTS: TransactionEvents = {
  submitted: "unbonding_or_exit_started",
};

/**
 * How a wallet is connected, from wagmi's connector type. RainbowKit's
 * wallets reuse wagmi's connectors: Rabby, Rainbow, Brave and Trust as a
 * browser extension are "injected", MetaMask's extension is "metaMask", and
 * any of them from a phone is "walletConnect". Base Account (formerly
 * Coinbase Smart Wallet) is Coinbase's.
 */
const WALLETS: Record<string, string> = {
  injected: "browser",
  metaMask: "browser",
  walletConnect: "walletconnect",
  baseAccount: "coinbase",
  coinbaseWallet: "coinbase",
  safe: "safe",
};
export const walletKind = (connectorType: string | undefined) =>
  WALLETS[connectorType ?? ""] ?? "other";

type Sent = {
  action: TxAction;
  hash: `0x${string}`;
  /** The network it was sent on. */
  chainId: number;
  /** The connector that signed it: wagmi's `connector.type`. */
  connector?: string;
  /** The funnel events this also counts as. */
  funnel?: TransactionEvents;
};

/**
 * Tracks a sent transaction: submitted right away, then confirmed or failed
 * once it's mined. The receipt is awaited outside React, so the result is
 * still tracked if the dialog is closed first. Only for transactions with an
 * on-chain hash, never Safe proposals (see trackSafeProposal).
 */
export function trackTransaction(
  config: Config,
  { action, hash, chainId, connector, funnel }: Sent
) {
  trackEvent("transaction_submitted", {
    action,
    wallet: walletKind(connector),
  });
  if (funnel) trackEvent(funnel.submitted);

  const app = getPublicClient(config, { chainId });
  if (!app) return;
  // A client of its own, on the app's connection. viem shares one receipt
  // watcher per client and hash, and its first waiter unsubscribes only
  // itself: sharing the app's would leave the app's own wait behind, so a
  // later wait for the same hash (a query's retry) would never settle.
  const client = createPublicClient({
    chain: app.chain,
    pollingInterval: app.pollingInterval,
    // The app's transport retries already.
    transport: custom({ request: app.request }, { retryCount: 0 }),
  });

  // Replacing the transaction in the wallet with a cancel, or with an
  // unrelated transaction, means this one never happened: it failed as
  // "replaced", and the funnel counts neither outcome. Speeding it up is the
  // same transaction and counts.
  let abandoned = false;
  client
    .waitForTransactionReceipt({
      hash,
      timeout: 0,
      onReplaced: ({ reason }) => {
        abandoned = reason !== "repriced";
      },
    })
    .then((receipt) => {
      if (abandoned) {
        failed(action, "replaced");
        return;
      }
      const ok = receipt.status === "success";
      if (ok) trackEvent("transaction_confirmed", { action });
      else failed(action, "reverted");
      const event = ok ? funnel?.confirmed : funnel?.failed;
      if (event) trackEvent(event);
    })
    // A receipt we can't fetch, e.g. after an RPC error, says nothing about
    // whether the transaction succeeded.
    .catch(() => undefined);
}

/**
 * A Safe returned a proposal instead of a transaction: nothing is on-chain
 * until its owners sign and execute it, which happens in Safe{Wallet}, so
 * there is no outcome to track from here.
 */
export function trackSafeProposal(action: TxAction) {
  trackEvent("safe_proposal_created", { action });
}

const failed = (action: TxAction, reason: TxFailure) =>
  trackEvent("transaction_failed", { action, reason });

/**
 * An attempt that didn't go through, from the press of the button on, with
 * the error it ended in. Only the kind of failure is sent, never its text.
 */
export function trackTransactionFailed(action: TxAction, error: unknown) {
  failed(action, describeTxError(error).reason);
}
