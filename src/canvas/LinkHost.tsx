import { linkHost } from '../document/partContext';
import type { NodeLink } from '../document/types';

/**
 * The host a titled link opens, beside its title in a quieter style, so a title written to look
 * like an address cannot pass for the one it opens. Nothing for a link shown by its address.
 */
export function LinkHost({ link }: { link: NodeLink }) {
  const host = linkHost(link);
  return host ? <span className="dc-part-link-host">{host}</span> : null;
}
