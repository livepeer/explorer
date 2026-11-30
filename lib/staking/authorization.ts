/**
 * Adding stake to another account (transferBond, bondForWithHint) needs
 * that account to have authorized the caller first, with
 * setThirdPartyBonderAuthorization. Without it the BondingManager reverts
 * with UNAUTHORIZED_BONDER.
 */
export function isUnauthorizedBonder(e: unknown) {
  // The revert reason is on a later line of viem's message.
  const msg = e instanceof Error ? e.message : String(e);
  return /UNAUTHORIZED_BONDER/.test(msg);
}

/** Who has to act, and how, when a transfer is refused for it. */
export function unauthorizedBonderMessage(receiver: string) {
  return `${receiver} hasn't authorized this wallet to transfer stake into it. Connect ${receiver}, authorize this wallet, then try again.`;
}
