/**
 * What may be kept of a string read from source: a short list of kinds of identifier, each with its
 * own narrow rule, and nothing else.
 *
 * A snapshot never holds file contents, and almost nothing a file says is worth holding. What is:
 * the name of an application or a service, the name of a topic or a queue, the template of an HTTP
 * path, a host name, and the name of the thing in the file a location points at. Each has a function
 * here that returns the identifier as it may be stored, or `null`. They fail closed: a string that
 * is too long, holds a character outside its alphabet, or has the shape of a secret is not cleaned
 * up, it is refused, and the provider that asked stores nothing for it.
 *
 * A word for a credential does not make a name a secret: `auth-token-service` and `TokenService`
 * are names. What is refused is the shapes secrets take (`looksSecret`). Names are in whatever
 * script people write them in: letters and digits of any language, never a space, a control
 * character or a mark that changes the direction text reads in.
 *
 * A setting that is not resolved in the file (`${ORDERS_TOPIC}`) is kept as its key
 * (`ORDERS_TOPIC`), which says where the value would come from, and never as a value.
 *
 * What comes back is marked (`Kept`), so the places that take a string from source can ask for one
 * that has been through here and the compiler holds a provider to it.
 *
 * Passing here means a string is safe to keep on this device. It is not permission to send it
 * anywhere: what leaves the device is decided where it leaves, by the person.
 */

declare const KEPT: unique symbol;

/** A string one of the functions here let through. Only they make one. */
export type Kept = string & { readonly [KEPT]: true };

export const SANITIZE_LIMITS = {
  name: 80,
  channel: 120,
  pathTemplate: 200,
  pathSegments: 24,
  host: 253,
  symbol: 120,
  key: 80,
} as const;

/**
 * Space of any kind, control characters, the marks that override the direction text reads in, and
 * what is not a character at all. Never inside an identifier, in any script.
 */
// oxlint-disable-next-line no-control-regex -- refusing them is the point
export const HIDDEN = /[\s\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u2028-\u202f\u2060-\u206f\ufeff\ufffe\uffff]/;

/** The same without ordinary spaces, for a path: a folder may have a space in its name, never one of these. */
// oxlint-disable-next-line no-control-regex -- refusing them is the point
export const HIDDEN_IN_PATH = /[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff\ufffe\uffff]/;

/** A word for a credential, with a value after it: `password=…`, `token: …`, `"secret": "…"`. */
const PAIR = /(?:pass(?:word|wd|phrase)?|pwd|secret|token|key|auth(?:orization)?|bearer|basic|credentials?|signature|sig)["']?\s*[:=]\s*["']?[^\s"']/i;
/** Any assignment with a value of some length after it. */
const ASSIGNMENT = /=\S{12,}/;
/** An address that says who to sign in as. */
const URL_CREDENTIALS = /:\/\/[^/?#\s]*@/;
/** `user:pass@host`, without the scheme. */
const USER_INFO = /^[^/@\s:]+:[^/@\s]+@/;
/** The value of an authorization header. */
const HEADER_VALUE = /\b(?:bearer|basic)\s+[A-Za-z0-9+/._~=-]{8,}/i;
/** Keys and tokens that say what they are by how they start. */
const KNOWN_SHAPES = [
  /-----BEGIN [A-Z0-9 ]*(?:PRIVATE KEY|CERTIFICATE)/,
  /\b(?:AKIA|ASIA|AGPA|AIDA|AROA|ANPA)[A-Z0-9]{12,}/,
  /\b(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{8,}/,
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{16,}/,
  /\bgithub_pat_[A-Za-z0-9_]{16,}/,
  /\bxox[abposr]-[A-Za-z0-9-]{10,}/,
  /\bAIza[A-Za-z0-9_-]{20,}/,
  /\bya29\.[A-Za-z0-9_-]{10,}/,
  // A JSON Web Token, whole or its first part: base64 of `{"`.
  /\beyJ[A-Za-z0-9_-]{8,}/,
];
/** An id in the usual five groups. */
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

/**
 * Whether a run of letters and digits, twenty to thirty-one long, reads as an encoded value rather
 * than as words. Words keep to one case, or change case at the start of each (`OrdersApi`), and
 * carry a digit or two (`oauth2`, `v2`). An encoded value changes case as often as not and has
 * digits all through it.
 */
function encoded(run: string): boolean {
  if (/[+/=]/.test(run)) return true;
  const digits = run.match(/[0-9]+/g) ?? [];
  const letters = run.replace(/[0-9]/g, '');
  // Hex with digits in it: a digest or an id.
  if (/^[0-9a-f]+$/i.test(run) && digits.length > 0) return true;
  if (digits.length >= 3 || digits.join('').length >= 5) return true;
  if (!/[a-z]/.test(letters) || !/[A-Z]/.test(letters)) return digits.length >= 2;
  let flips = 0;
  for (let index = 1; index < letters.length; index += 1) {
    const upper = letters[index]! >= 'A' && letters[index]! <= 'Z';
    const before = letters[index - 1]! >= 'A' && letters[index - 1]! <= 'Z';
    if (upper !== before) flips += 1;
  }
  // Camel case flips twice a word; words are four letters and up.
  return flips / letters.length > 0.34 || (digits.length > 0 && flips / letters.length > 0.25);
}

/**
 * Whether `text` has the shape of a secret. The words `token`, `password`, `secret` and `key` are
 * not it: they are in the names of ordinary things. The shapes are:
 *
 * - a pair with a value (`password=…`, `token: …`), or any assignment with a long value;
 * - an address that carries a sign-in, or the value of an authorization header;
 * - a key or a token that says what it is by its form: a private key block, a JSON Web Token, the
 *   prefixes cloud and code hosts give theirs;
 * - a digest or an id: twenty or more hex digits with a digit among them, or a UUID;
 * - thirty-two or more characters of the base64 alphabet in a row, whatever they spell, and
 *   twenty or more that read as encoded rather than as words (`encoded`).
 */
export function looksSecret(text: string): boolean {
  if (PAIR.test(text) || ASSIGNMENT.test(text) || URL_CREDENTIALS.test(text) || USER_INFO.test(text) || HEADER_VALUE.test(text) || UUID.test(text)) return true;
  if (KNOWN_SHAPES.some((shape) => shape.test(text))) return true;
  for (const run of text.match(/[A-Za-z0-9+/=]{20,}/g) ?? []) {
    if (run.length >= 32 || encoded(run)) return true;
  }
  return false;
}

/** `raw` when it is a string of `1..max` characters from `alphabet` with nothing hidden in it and no shape of a secret. */
function kept(raw: unknown, max: number, alphabet: RegExp): Kept | null {
  if (typeof raw !== 'string') return null;
  // Plain space around it is not part of it; anything else that hides at an end refuses it below.
  // One spelling of the same letters, so a name compares equal however it was typed.
  const text = raw.replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, '').normalize('NFC');
  if (text.length === 0 || [...text].length > max || HIDDEN.test(text) || !alphabet.test(text) || looksSecret(text)) return null;
  return text as Kept;
}

/**
 * The name of an application, a service or a module: `orders-api`, `@shop/orders`,
 * `com.shop:orders`, `Bestellungen`. Letters and digits of any script and `. _ - : / @`, starting
 * with a letter, a digit or `@`.
 */
export function sanitizeName(raw: unknown): Kept | null {
  const text = kept(raw, SANITIZE_LIMITS.name, /^[@\p{L}\p{N}][\p{L}\p{M}\p{N}._:/@-]*$/u);
  // A name is not a path or an address: no `//`, no `..`, no `://`.
  return text && !/\/\/|\.\.|:\//.test(text) ? text : null;
}

/** The name of a topic, a queue, an exchange or a stream: `orders.placed`, `billing/invoices`, `orders:dlq`. */
export function sanitizeChannel(raw: unknown): Kept | null {
  const text = kept(raw, SANITIZE_LIMITS.channel, /^[\p{L}\p{N}][\p{L}\p{M}\p{N}._:/-]*$/u);
  return text && !/\/\/|\.\.|:\//.test(text) ? text : null;
}

const SEGMENT = /^[A-Za-z0-9._~-]+$/;
const PARAMETER = /^[A-Za-z_][A-Za-z0-9_]{0,30}$/;

/**
 * The template of an HTTP path: `/orders/{id}/lines`. It starts with `/`, has no query string and
 * no fragment, and every way of writing a parameter becomes `{name}`: `:id`, `{id:[0-9]+}`,
 * `<int:id>`, `[id]`. `*` and `**` become `{*}`. A literal part is letters, digits and `. _ ~ -`.
 */
export function sanitizePathTemplate(raw: unknown): Kept | null {
  if (typeof raw !== 'string') return null;
  const text = raw.trim();
  if (text.length === 0 || text.length > SANITIZE_LIMITS.pathTemplate || !text.startsWith('/') || HIDDEN.test(text) || /[?#]/.test(text)) return null;
  if (text === '/') return '/' as Kept;
  const parts = text.slice(1).split('/');
  const trailing = parts[parts.length - 1] === '';
  if (trailing) parts.pop();
  if (parts.length === 0 || parts.length > SANITIZE_LIMITS.pathSegments) return null;
  const out: string[] = [];
  for (const part of parts) {
    const parameter = parameterOf(part);
    if (parameter === null) return null;
    if (parameter !== undefined) {
      out.push(`{${parameter}}`);
      continue;
    }
    if (!SEGMENT.test(part) || part === '.' || part === '..' || looksSecret(part)) return null;
    out.push(part);
  }
  return `/${out.join('/')}${trailing ? '/' : ''}` as Kept;
}

/** The parameter a path part names, `undefined` when it is a literal, `null` when it is neither. */
function parameterOf(part: string): string | null | undefined {
  if (part === '*' || part === '**') return '*';
  let name: string | undefined;
  if (part.startsWith(':')) name = part.slice(1);
  else if (part.startsWith('{') && part.endsWith('}')) name = part.slice(1, -1).replace(/^\*/, '').split(':')[0];
  else if (part.startsWith('<') && part.endsWith('>')) name = part.slice(1, -1).split(':').pop();
  else if (part.startsWith('[') && part.endsWith(']')) name = part.slice(1, -1).replace(/^\.\.\./, '');
  else if (/[{}<>[\]:*]/.test(part)) return null;
  if (name === undefined) return undefined;
  return PARAMETER.test(name) ? name : null;
}

export interface Host {
  /** Lower case, dots between labels: `orders.internal`. */
  host: Kept;
  /** Kept apart from the name, and only when it is a number a port can be. */
  port?: number;
}

const HOST_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * A host name, with its port beside it when it has one: `orders.internal`, `db:5432`. No scheme, no
 * user, no path, no query: a string that has any of them is not a host name, and is refused whole
 * (`sanitizeUrlHost` reads the host out of an address).
 */
export function sanitizeHost(raw: unknown): Host | null {
  if (typeof raw !== 'string') return null;
  const text = raw.trim().toLowerCase();
  if (text.length === 0 || text.length > SANITIZE_LIMITS.host + 6 || HIDDEN.test(text) || /[/?#@\\[\]]/.test(text)) return null;
  const colon = text.indexOf(':');
  const name = colon === -1 ? text : text.slice(0, colon);
  const portText = colon === -1 ? undefined : text.slice(colon + 1);
  if (name.length === 0 || name.length > SANITIZE_LIMITS.host) return null;
  const labels = name.split('.');
  if (labels.some((label) => !HOST_LABEL.test(label)) || looksSecret(name)) return null;
  if (portText === undefined) return { host: name as Kept };
  if (!/^[0-9]{1,5}$/.test(portText)) return null;
  const port = Number(portText);
  return port >= 1 && port <= 65535 ? { host: name as Kept, port } : null;
}

/**
 * The host an address names: `https://api.example.com/v1/orders?page=2` is `api.example.com`. The
 * scheme, the path, the query and the fragment are dropped unread; an address that says who to sign
 * in as is refused, with its host.
 */
export function sanitizeUrlHost(raw: unknown): Host | null {
  if (typeof raw !== 'string') return null;
  const text = raw.trim();
  if (text.length > 2048 || HIDDEN.test(text)) return null;
  const match = text.match(/^[A-Za-z][A-Za-z0-9+.-]{0,15}:\/\/([^/?#]*)/);
  if (!match || match[1]!.includes('@')) return null;
  return sanitizeHost(match[1]);
}

/**
 * The name of what a location points at in a file: a class, a method, a key (`OrdersController`,
 * `orders-api`, `Orders#place`). An identifier and its joins, in any script, nothing with a value
 * in it.
 */
export function sanitizeSymbol(raw: unknown): Kept | null {
  const text = kept(raw, SANITIZE_LIMITS.symbol, /^[\p{L}_$@][\p{L}\p{M}\p{N}_$.#:@/-]*$/u);
  return text && !/\/\/|\.\.|:\//.test(text) ? text : null;
}

const KEY = /^[A-Za-z_][A-Za-z0-9_.-]*$/;

/**
 * The key of a setting that is named in the file and not resolved there: `${ORDERS_TOPIC}`,
 * `${orders.topic:orders}`, `$ORDERS_TOPIC`, `%ORDERS_TOPIC%`, `{{ ORDERS_TOPIC }}`. Only the key
 * comes back: a default written after it is a value, and is not read. `null` when the string is
 * anything but one such placeholder.
 */
export function unresolvedKey(raw: unknown): Kept | null {
  if (typeof raw !== 'string') return null;
  const text = raw.trim();
  if (text.length > 400) return null;
  const match =
    text.match(/^\$\{\s*([^}:\s]+)\s*(?::[^}]*)?\}$/) ?? text.match(/^#\{\s*([^}\s]+)\s*\}$/) ?? text.match(/^\{\{\s*([^}\s]+)\s*\}\}$/) ?? text.match(/^\$([A-Za-z_][A-Za-z0-9_]*)$/) ?? text.match(/^%([A-Za-z_][A-Za-z0-9_]*)%$/);
  if (!match) return null;
  return keyOnly(match[1]!);
}

/** A key as one is stored: the name of a setting or of something not found, never what it holds. */
export function keyOnly(raw: unknown): Kept | null {
  if (typeof raw !== 'string') return null;
  const text = raw.trim();
  if (text.length === 0 || text.length > SANITIZE_LIMITS.key || HIDDEN.test(text) || !KEY.test(text)) return null;
  // A key may say what it is the key of (`DB_PASSWORD`). It is refused only when it is a value itself.
  if (/[0-9a-f]{20,}/i.test(text.replace(/[-_.]/g, '')) || /[A-Za-z0-9]{32,}/.test(text) || KNOWN_SHAPES.some((shape) => shape.test(text))) return null;
  return text as Kept;
}

/**
 * A word of a provider's own, not read from any file: the name of a product from its own list.
 * Held to what a name is, and it throws when it is not one: this is for words written in the code,
 * where a wrong one is a mistake to find at once.
 */
export function own(word: string): Kept {
  const name = sanitizeName(word);
  if (name === null || name !== word) throw new Error('A provider\'s own word must be a plain name.');
  return name;
}

/** Whether `value` is a string one of the sanitizers hands back unchanged: what a sentence may be built around. */
export function isKept(value: unknown): value is Kept {
  if (typeof value !== 'string') return false;
  return sanitizeName(value) === value || sanitizeChannel(value) === value || sanitizeSymbol(value) === value || sanitizePathTemplate(value) === value || sanitizeHost(value)?.host === value || keyOnly(value) === value;
}

/** The functions a provider is handed (`ProviderContext.sanitize`): the only way a string from source is kept. */
export const SANITIZE = {
  name: sanitizeName,
  channel: sanitizeChannel,
  pathTemplate: sanitizePathTemplate,
  host: sanitizeHost,
  urlHost: sanitizeUrlHost,
  symbol: sanitizeSymbol,
  unresolvedKey,
  key: keyOnly,
} as const;

export type Sanitize = typeof SANITIZE;
