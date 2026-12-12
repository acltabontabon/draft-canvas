/*
 * Supporting Draft Canvas: a link to a donation page, and nothing else. It is offered in About and
 * nowhere else, only when a destination is set (`PRODUCT.support` in `product.ts`), and it is
 * never a condition of anything: no reminder, no prompt, no feature that asks first, no payment
 * code in the app, and nothing recorded about whether anyone pressed it.
 */

export interface SupportDestination {
  /** Who takes the payment, as the action names it. */
  provider: 'PayPal';
  /** The page to open in the person's own browser. */
  url: string;
}

/** The hosts a PayPal donation page lives on. Anything else is not what the action says it is. */
const PAYPAL_HOSTS = new Set(['paypal.com', 'www.paypal.com', 'paypal.me', 'www.paypal.me']);

/**
 * The destination to offer, or null to offer nothing. Unset is null; so is anything that is not an
 * `https:` address on PayPal's own hosts, or that carries a sign-in or a port of its own: a typo in
 * the setting shows no action at all, never a button that opens somewhere unexpected.
 */
export function supportDestination(config: { paypal: string | null }): SupportDestination | null {
  const address = config.paypal?.trim();
  if (!address) return null;
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
  if (!PAYPAL_HOSTS.has(url.hostname.toLowerCase())) return null;
  return { provider: 'PayPal', url: url.toString() };
}
