/**
 * A sentence of context on a part: who looks after it (`DraftNode.owner`) and where to read more
 * about it (`DraftNode.links`). Why it exists is the part's own `description`, which already says
 * what it is responsible for; there is no second field for the same thing.
 *
 * Context is what a person wrote. Nothing here reads source, resolves a name to an account, or
 * fetches an address: a link is a string a person may choose to open, and only `http:` and `https:`
 * are kept, so nothing in a file can start another program or run script when it is opened.
 *
 * Pure, and free of the DOM: it runs in validation, in the agent worker and in a collaboration
 * session's sanitizer alike.
 */
import { LIMITS } from './limits';
import type { NodeLink } from './types';

/** Control and bidirectional-override characters: nothing a reader sees, and enough to disguise an address. */
// oxlint-disable-next-line no-control-regex -- stripping them is the point
const HIDDEN = /[\u0000-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g;
// oxlint-disable-next-line no-control-regex -- finding them is the point
const HAS_HIDDEN = /[\u0000-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/;

/** One line of plain words: hidden characters dropped, runs of space made one, trimmed and capped. */
export function oneLine(raw: string, max: number): string {
  if (raw.length > max * 4) raw = raw.slice(0, max * 4);
  return raw.replace(HIDDEN, ' ').replace(/\s+/g, ' ').trim().slice(0, max).trim();
}

/** Who looks after a part, as it is kept: one line, or `undefined` for nothing. */
export function cleanOwner(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  return oneLine(raw, LIMITS.maxOwnerLength) || undefined;
}

/**
 * The address `raw` is, when it is a web address a person could open: `http:` or `https:`, with a
 * host, no credentials and nothing hidden in it. `undefined` for anything else, which is never
 * repaired into something else: a `javascript:` address is dropped, not rewritten.
 */
export function webAddress(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const text = raw.trim();
  if (text.length === 0 || text.length > LIMITS.maxLinkUrlLength) return undefined;
  if (HAS_HIDDEN.test(text) || /\s/.test(text)) return undefined;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return undefined;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined;
  if (!url.hostname || url.username || url.password) return undefined;
  return url.href.length > LIMITS.maxLinkUrlLength ? undefined : url.href;
}

/** A link's title as kept: one line, or `undefined`. */
export function cleanLinkTitle(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  return oneLine(raw, LIMITS.maxLinkTitleLength) || undefined;
}

/**
 * A part's links as kept: each one a web address (`webAddress`) with an optional title, the same
 * address once, at most `LIMITS.maxNodeLinks`. `undefined` for none, so an empty list is never
 * written. Anything that is not a link is dropped, one entry at a time.
 */
export function parseLinks(raw: unknown): NodeLink[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: NodeLink[] = [];
  const seen = new Set<string>();
  for (const entry of raw.slice(0, LIMITS.maxNodeLinks * 4)) {
    if (out.length >= LIMITS.maxNodeLinks) break;
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const url = webAddress(record.url);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    const title = cleanLinkTitle(record.title);
    out.push(title ? { title, url } : { url });
  }
  return out.length > 0 ? out : undefined;
}

/** What a link is called on screen: its title, else the address without its scheme. */
export function linkLabel(link: NodeLink): string {
  return link.title ?? link.url.replace(/^https?:\/\//, '').replace(/\/$/, '');
}

/**
 * The host a titled link opens, to show beside its title in a quieter style: a title is words
 * anyone with the file wrote, and could read as another address. `undefined` for a link without a
 * title, whose label is its address already. As the URL parser spells it, so a look-alike name is
 * shown in the form that tells it apart.
 */
export function linkHost(link: NodeLink): string | undefined {
  if (!link.title) return undefined;
  try {
    return new URL(link.url).host || undefined;
  } catch {
    return undefined;
  }
}

/** Whether two lists of links say the same: the same addresses and titles in the same order. */
export function sameLinks(a: readonly NodeLink[] | undefined, b: readonly NodeLink[] | undefined): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  return a.every((link, index) => link.url === b[index]!.url && link.title === b[index]!.title);
}
