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

const ends = (address: string) =>
  address.slice(2, 6).toLowerCase() + address.slice(-4).toLowerCase();

/**
 * The wallet `address` imitates: a different one with the same first and
 * last 4 characters, which is all a shortened address shows. Such addresses
 * are made on purpose, to be copied from a history by mistake; two of your
 * own sharing both ends by chance is a 1 in 4 billion event.
 */
export function imitatedWallet<W extends { address: string }>(
  address: string,
  wallets: W[]
): W | undefined {
  return wallets.find(
    (w) =>
      w.address.toLowerCase() !== address.toLowerCase() &&
      ends(w.address) === ends(address)
  );
}

/** Why an address can't be authorized for imitating one of yours. */
export function imitationMessage(wallet: { address: string; label?: string }) {
  const short = `${wallet.address.slice(0, 6)}…${wallet.address.slice(-4)}`;
  const name = wallet.label ? `${wallet.label} (${short})` : short;
  return `This isn't ${name}, but it starts and ends the same. Addresses are faked this way, so it can't be authorized here. Check where you copied it from.`;
}
