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
 * A word for a credential does not make a name a secret: `auth-token-service`, `TokenService` and
 * `auth:events` are names. What is refused is the shapes secrets take (`looksSecret`). Names are in
 * whatever script people write them in: letters and digits of any language, never a space, a
 * control character, or anything a reader does not see.
 *
 * A setting that is not resolved in the file (`${ORDERS_TOPIC}`) is kept as its key
 * (`ORDERS_TOPIC`), which says where the value would come from, and never as a value.
 *
 * What comes back is marked (`Kept`), so the places that take a string from source can ask for one
 * that has been through here and the compiler holds a provider to it.
 *
 * Every function here runs on text a file controls, so every one of them looks at the length before
 * anything else, and none uses a pattern that can be made to take more than time in proportion to
 * the text (`tests/discovery/sanitize.test.ts`).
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

/** The kinds of identifier there are a rule for. */
export const KEPT_KINDS = ['name', 'channel', 'symbol', 'pathTemplate', 'host', 'key', 'cron'] as const;
export type KeptKind = (typeof KEPT_KINDS)[number];

/**
 * What a reader does not see, or that is not a character: space of any kind, control and format
 * characters (the marks that override the direction text reads in among them), ignorable code
 * points, variation selectors and tags, private-use and unassigned code points. Never inside an
 * identifier, in any script.
 */
export const HIDDEN = /[\s\p{C}\p{Default_Ignorable_Code_Point}]/u;

/** The same without ordinary spaces, for a path: a folder may have a space in its name, never one of these. */
export const HIDDEN_IN_PATH = /[\p{C}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/u;

/** More marks on one letter than any writing puts there: a way to stack what is not read. */
const STACKED_MARKS = /\p{M}{3}/u;

/** `raw` without the plain space, tab and line ends around it. A loop: no pattern runs over text of unknown length. */
function trimmed(raw: string): string {
  let start = 0;
  let end = raw.length;
  const blank = (code: number) => code === 0x20 || code === 0x09 || code === 0x0a || code === 0x0d;
  while (start < end && blank(raw.charCodeAt(start))) start += 1;
  while (end > start && blank(raw.charCodeAt(end - 1))) end -= 1;
  return start === 0 && end === raw.length ? raw : raw.slice(start, end);
}

/** `raw` trimmed, when what is left is no longer than `max` characters could be. Nothing else is looked at before this. */
function bounded(raw: unknown, max: number): string | null {
  if (typeof raw !== 'string') return null;
  const text = trimmed(raw);
  // Two units a character at most, and half as many again for marks: past this it cannot fit.
  return text.length === 0 || text.length > max * 4 ? null : text;
}

/* ---------------------------------------------------------------- secrets -- */

/**
 * The words credential settings are made of, as pattern parts that may stand anywhere in a key,
 * each with the endings it is written with (`password`, `passphrase`, `Passwort`, `mot-de-passe`),
 * so that a word followed by `=` is found whole. One list, read here (a word
 * for a credential assigned a value, `looksSecret`) and by the Spring reader's settings
 * (`providers/spring/config.ts`'s `secretKey`, where a key made of one keeps no value). It is about
 * keys: a name with one of these words in it is still a name (`auth-token-service`).
 *
 * `key`, `sig` and `basic` are not here: inside a setting's key they are words of their own only
 * between separators (`monkey.business`, `design.topic`), so each reader bounds them as it needs.
 */
export const CREDENTIAL_WORDS: readonly string[] = [
  'pass(?:word|wd|phrase|wort|e)?', 'pwd', 'secret', 'token', 'credentials?', 'auth(?:orization)?', 'signature', 'bearer', 'jwt', 'hmac', 'salt', 'nonce', 'cookie', 'session',
  'dsn', 'connection[-_.]?string', 'conn[-_.]?str', 'sas', 'otp', 'seed', 'encrypt', 'cipher', 'webhook', 'licen[cs]e', 'private', 'ssn',
  'kennwort', 'contrase(?:n|\u00f1)a', 'senha', 'parola', 'wachtwoord', 'losenord', 'haslo',
];

const CREDENTIAL = [...CREDENTIAL_WORDS, 'key', 'basic', 'sig'].join('|');
/** A word for a credential assigned a value: `password=…`, `api_key = "…"`. */
const ASSIGNED = new RegExp(`(?:${CREDENTIAL})["']?[ \\t]{0,8}=`, 'i');
/** The same with a colon, when a value follows after a space or in quotes: `token: …`, `"secret":"…"`. */
const PAIRED = new RegExp(`(?:${CREDENTIAL})["']?[ \\t]{0,8}:(?:[ \\t]{1,8}["']?[^\\s"']|["'])`, 'i');
/** Any assignment with a value of some length after it. */
const ASSIGNMENT = /=[^\s=]{12}/;
/** An address that says who to sign in as. */
const URL_CREDENTIALS = /:\/\/[^/?#\s@]{0,256}@/;
/** `user:pass@host`, without the scheme. A coordinate with a version (`group:name@1.2.3`) is not one. */
const USER_INFO = /^[^/@\s:]{1,128}:[^/@\s]{1,128}@(?!v?[0-9]{1,6}(?:\.[0-9]{1,6}){0,2}(?:[-+][A-Za-z0-9.+-]{0,40})?$)/;
/** The value of an authorization header. */
const HEADER_VALUE = /(?<![A-Za-z0-9])(?:bearer|basic)[ \t]{1,8}[A-Za-z0-9+/._~=-]{8}/i;
/**
 * Keys and tokens that say what they are by how they start. Not preceded by a letter or a digit:
 * an underscore or a dash in front hides nothing.
 */
const KNOWN_SHAPES = [
  /-----BEGIN [A-Z0-9 ]{0,40}(?:PRIVATE KEY|CERTIFICATE)/,
  /(?<![A-Za-z0-9])(?:AKIA|ASIA|AGPA|AIDA|AROA|ANPA)[A-Z0-9]{12}/,
  /(?<![A-Za-z0-9])(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{8}/,
  /(?<![A-Za-z0-9])gh[pousr]_[A-Za-z0-9]{16}/,
  /(?<![A-Za-z0-9])github_pat_[A-Za-z0-9_]{16}/,
  /(?<![A-Za-z0-9])glpat-[A-Za-z0-9_-]{16}/,
  /(?<![A-Za-z0-9])npm_[A-Za-z0-9]{16}/,
  /(?<![A-Za-z0-9])dckr_pat_[A-Za-z0-9_-]{16}/,
  /(?<![A-Za-z0-9])xox[abposr]-[A-Za-z0-9-]{10}/,
  /(?<![A-Za-z0-9])AIza[A-Za-z0-9_-]{20}/,
  /(?<![A-Za-z0-9])ya29\.[A-Za-z0-9_-]{10}/,
  // A JSON Web Token, whole or its first part: base64 of `{"`.
  /(?<![A-Za-z0-9])eyJ[A-Za-z0-9_-]{8}/,
];
/** An id in the usual five groups. */
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

/** The pieces a run of letters and digits falls into: an acronym before a word, a word, capitals, digits. */
const HUMPS = /[A-Z]{2,}(?=[A-Z][a-z])|[A-Z]?[a-z]+|[A-Z]+|[0-9]+/g;

/**
 * Whether a run of letters and digits reads as words rather than as an encoded value.
 *
 * Words keep to one case, or change case at the start of each hump (`OAuth2AuthorizationCodeGrant`),
 * carry a digit or two (`oauth2`, `v2`, `Base64`), and have vowels in them. An encoded value changes
 * case as often as not, has digits all through it, and has the vowels chance gives it. So a run is
 * words when it has few digits and, for most of its length, falls into humps of three letters or
 * more (two, for an acronym) with a fair share of vowels; anything else is taken for an encoding.
 */
function words(run: string): boolean {
  const digits = run.match(/[0-9]+/g) ?? [];
  const digitCount = digits.reduce((sum, group) => sum + group.length, 0);
  if (digits.length > 2 || digitCount > 4) return false;
  const letters = run.length - digitCount;
  if (letters === 0) return false;
  let vowels = 0;
  for (let index = 0; index < run.length; index += 1) if ('aeiouyAEIOUY'.includes(run[index]!)) vowels += 1;
  // Twenty letters of real names are a third vowels; twenty letters of an encoding are a fifth.
  if (letters >= 20 && (vowels / letters < 0.22 || vowels / letters > 0.65)) return false;
  // And they are many different letters, none of them most of the run.
  const counts = new Map<string, number>();
  for (const char of run) counts.set(char, (counts.get(char) ?? 0) + 1);
  if (run.length >= 20 && (counts.size < 8 || Math.max(...counts.values()) > run.length * 0.3)) return false;
  const lower = run.toLowerCase() === run;
  const upper = run.toUpperCase() === run;
  // One case throughout: words run together (`customernotifications`, `ORDERSJOB`), told from an
  // encoding by the digits and the vowels above, which is all there is to tell them by.
  if (lower || upper) return true;
  let inWords = 0;
  let flips = 0;
  for (const hump of run.match(HUMPS) ?? []) {
    if (/^[0-9]/.test(hump)) continue;
    const capitals = hump.toUpperCase() === hump;
    if (capitals ? hump.length >= 2 && hump.length <= 5 : hump.length >= 3) inWords += hump.length;
  }
  let before: boolean | undefined;
  for (let index = 0; index < run.length; index += 1) {
    const char = run[index]!;
    if (char >= '0' && char <= '9') continue;
    const capital = char >= 'A' && char <= 'Z';
    if (before !== undefined && capital !== before) flips += 1;
    before = capital;
  }
  let capitals = 0;
  for (let index = 0; index < run.length; index += 1) if (run[index]! >= 'A' && run[index]! <= 'Z') capitals += 1;
  // Camel case changes case twice a hump and is one capital in five; an encoding changes case every
  // other letter and is half capitals.
  return inWords >= letters * 0.75 && flips <= letters * 0.36 && capitals <= letters * 0.34;
}

/** Whether any run of twenty or more letters and digits in `text` is an encoded value: hex with a digit in it, base64 by its signs, or not words. */
function encoded(text: string): boolean {
  for (const run of text.match(/[A-Za-z0-9+=]{20,}/g) ?? []) {
    if (/[+=]/.test(run)) return true;
    if (/^[0-9a-fA-F]+$/.test(run) && (run.length >= 32 || /[0-9]/.test(run))) return true;
    if (!words(run)) return true;
  }
  return false;
}

/**
 * `text` with what joins a name's words taken out, and the numbers that stand on their own between
 * them (a date, a version) with it: what is left is what an encoded value cut into pieces would be.
 *
 * One join is left standing: the dot between a type and a constant of it, as source code writes one
 * (`CatalogPaths.FEATURED`, `KafkaTopics.ORDER_CREATED`). Each side is a name in its own case and
 * is judged as one; run together they would read as neither.
 */
function joined(text: string): string {
  if (!/[-_.:/@]/.test(text)) return text;
  return text
    .replace(CONSTANT_OF_TYPE, '$1 $2')
    .split(/[-_.:/@]/)
    .filter((piece) => !/^[0-9]{1,8}$/.test(piece))
    .join('');
}

/**
 * A camel-case name, a dot, and a name in capitals that ends there: no letter or digit before it,
 * and after it nothing that would join more on. Each hump begins at a capital and nowhere else, so
 * there is one way to read it and no going back over it.
 */
const CONSTANT_OF_TYPE = /(?<![A-Za-z0-9])([A-Z][a-z0-9]+(?:[A-Z][a-z0-9]+)*)\.([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*)(?![A-Za-z0-9_.:/@-])/g;

/**
 * Whether `text` has the shape of a secret. The words `token`, `password`, `secret` and `key` are
 * not it: they are in the names of ordinary things, on either side of a colon. The shapes are:
 *
 * - a credential assigned a value (`password=…`), paired with one after a space or in quotes
 *   (`token: …`), or any assignment with a long value;
 * - an address that carries a sign-in, or the value of an authorization header;
 * - a key or a token that says what it is by its form: a private key block, a JSON Web Token, the
 *   prefixes cloud and code hosts give theirs;
 * - a digest or an id: twenty or more hex digits with a digit among them, or a UUID;
 * - twenty or more letters and digits in a row that read as an encoded value and not as words
 *   (`words`), whole or cut into pieces by `-`, `_`, `.`, `:`, `/` or `@`.
 *
 * `text` is bounded by whoever calls this; nothing here takes more than time in proportion to it.
 */
export function looksSecret(text: string): boolean {
  if (text.length > 4096) return true;
  if (ASSIGNED.test(text) || PAIRED.test(text) || ASSIGNMENT.test(text) || URL_CREDENTIALS.test(text) || USER_INFO.test(text) || HEADER_VALUE.test(text) || UUID.test(text)) return true;
  if (KNOWN_SHAPES.some((shape) => shape.test(text))) return true;
  if (encoded(text)) return true;
  const whole = joined(text);
  return whole !== text && encoded(whole);
}

/* ------------------------------------------------------------ identifiers -- */

/** `raw` when it is `1..max` characters from `alphabet` with nothing hidden in it and no shape of a secret. */
function kept(raw: unknown, max: number, alphabet: RegExp): Kept | null {
  const cut = bounded(raw, max);
  if (cut === null) return null;
  // One spelling of the same letters, so a name compares equal however it was typed.
  const text = cut.normalize('NFC');
  // Marks are counted apart from their letters, however the text was composed.
  if (text.length === 0 || [...text].length > max || HIDDEN.test(text) || STACKED_MARKS.test(text.normalize('NFD')) || !alphabet.test(text) || looksSecret(text)) return null;
  return text as Kept;
}

/** A name is not a path or an address: no `//`, no `..`, no `://`. */
const ADDRESS = /\/\/|\.\.|:\//;

/**
 * The name of an application, a service or a module: `orders-api`, `@shop/orders`,
 * `com.shop:orders@1.2.0`, `Bestellungen`, `3scale`. Letters and digits of any script and
 * `. _ - : / @`, starting with a letter, a digit or `@`.
 */
export function sanitizeName(raw: unknown): Kept | null {
  const text = kept(raw, SANITIZE_LIMITS.name, /^[@\p{L}\p{N}][\p{L}\p{M}\p{N}._:/@-]*$/u);
  return text && !ADDRESS.test(text) ? text : null;
}

/** The name of a topic, a queue, an exchange or a stream: `orders.placed`, `billing/invoices`, `orders:dlq`. */
export function sanitizeChannel(raw: unknown): Kept | null {
  const text = kept(raw, SANITIZE_LIMITS.channel, /^[\p{L}\p{N}][\p{L}\p{M}\p{N}._:/-]*$/u);
  return text && !ADDRESS.test(text) ? text : null;
}

const SEGMENT = /^[A-Za-z0-9._~-]+$/;
const PARAMETER = /^[A-Za-z_][A-Za-z0-9_]{0,30}$/;

/**
 * The template of an HTTP path: `/orders/{id}/lines`. It starts with `/`, has no query string and
 * no fragment, and every way of writing a parameter becomes `{name}`: `:id`, `{id:[0-9]+}`,
 * `<int:id>`, `[id]`. `*` and `**` become `{*}`. A literal part is letters, digits and `. _ ~ -`.
 */
export function sanitizePathTemplate(raw: unknown): Kept | null {
  const text = bounded(raw, SANITIZE_LIMITS.pathTemplate);
  if (text === null || text.length > SANITIZE_LIMITS.pathTemplate || !text.startsWith('/') || HIDDEN.test(text) || text.includes('?') || text.includes('#')) return null;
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
  // And not an encoded value laid out across the parts.
  if (encoded(joined(out.filter((part) => !part.startsWith('{')).join('/')))) return null;
  return `/${out.join('/')}${trailing ? '/' : ''}` as Kept;
}

/** The methods an HTTP endpoint is said to answer. `ANY` is every method: a mapping that names none. */
export const HTTP_METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'ANY'] as const;

/**
 * An HTTP endpoint as a fact is named for one: `GET /orders/{id}`. The method is one of
 * `HTTP_METHODS`, exactly; the path is held to `sanitizePathTemplate`. Anything else is refused whole.
 */
export function sanitizeEndpoint(method: unknown, path: unknown): Kept | null {
  if (typeof method !== 'string' || method.length > 8 || !(HTTP_METHODS as readonly string[]).includes(method)) return null;
  const template = sanitizePathTemplate(path);
  return template === null ? null : (`${method} ${template}` as Kept);
}

const CRON_FIELD = /^(?:[0-9A-Za-z*?/,#-]{1,24})$/;
const CRON_MACRO = /^@(?:yearly|annually|monthly|weekly|daily|midnight|hourly)$/;

/**
 * A cron expression as a schedule writes one: five to seven fields of digits, names of days and
 * months, and `* ? / , # -`, one space between them, or one of the macros (`@daily`). It says when,
 * and nothing else: a field that reads as an encoded value, or anything that is not a field, is
 * refused whole. The one thing kept with spaces in it, and only as this.
 */
export function sanitizeCron(raw: unknown): Kept | null {
  if (typeof raw !== 'string' || raw.length > 120) return null;
  const text = trimmed(raw);
  if (CRON_MACRO.test(text)) return text as Kept;
  const fields = text.split(/[ \t]+/);
  if (fields.length < 5 || fields.length > 7 || fields.some((field) => !CRON_FIELD.test(field) || looksSecret(field))) return null;
  // A field is short words and numbers: letters run on past the name of a day or a month are not one.
  if (fields.some((field) => /[A-Za-z]{4}/.test(field))) return null;
  return fields.join(' ') as Kept;
}

/** The parameter a path part names, `undefined` when it is a literal, `null` when it is neither. */
function parameterOf(part: string): string | null | undefined {
  // `{*}` is how a wildcard is written once it has been through here: kept, it reads the same again.
  if (part === '*' || part === '**' || part === '{*}') return '*';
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
  const cut = bounded(raw, SANITIZE_LIMITS.host);
  if (cut === null || cut.length > SANITIZE_LIMITS.host + 6) return null;
  // Judged as written: lower case hides the mix of cases an encoded value is told by.
  if (looksSecret(cut)) return null;
  const text = cut.toLowerCase();
  if (HIDDEN.test(text) || /[/?#@\\[\]]/.test(text)) return null;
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
 * The host an address names: `https://api.example.com/v1/orders?page=2` is `api.example.com`, port
 * 443, and `jdbc:postgresql://db:5432/orders` is `db`. The scheme, the path, the query and the
 * fragment are dropped unread, the scheme leaving only the port it implies for `http`, `https`,
 * `ws` and `wss`; an address that says who to sign in as is refused, with its host.
 */
export function sanitizeUrlHost(raw: unknown): Host | null {
  if (typeof raw !== 'string' || raw.length > 4096) return null;
  const text = trimmed(raw);
  // Only as far as the host could reach: what follows it is never read.
  const head = text.slice(0, 320);
  const scheme = head.match(/^[A-Za-z][A-Za-z0-9+.-]{0,15}(?::[A-Za-z][A-Za-z0-9+.-]{0,15})?:\/\//);
  if (!scheme) return null;
  let end = scheme[0].length;
  while (end < head.length && head[end] !== '/' && head[end] !== '?' && head[end] !== '#') end += 1;
  // The host ran off the end of what a host can be.
  if (end === head.length && text.length > head.length) return null;
  const authority = head.slice(scheme[0].length, end);
  if (authority.includes('@') || HIDDEN.test(authority)) return null;
  const host = sanitizeHost(authority);
  if (host === null || host.port !== undefined) return host;
  // The port a scheme of the web says when it says none: `https://pay.example.net` is port 443, so
  // it is the same address as `https://pay.example.net:443`. Any other scheme's is not assumed.
  const port = DEFAULT_PORTS[scheme[0].slice(0, -3).toLowerCase()];
  return port === undefined ? host : { ...host, port };
}

const DEFAULT_PORTS: Readonly<Record<string, number>> = { http: 80, https: 443, ws: 80, wss: 443 };

/**
 * The name of what a location points at in a file: a class, a method, a key (`OrdersController`,
 * `orders-api`, `Orders#place`, `Auth::LoginController`). An identifier and its joins, in any
 * script, nothing with a value in it. It starts with a letter, `_`, `$` or `@`: a code symbol does
 * not start with a digit, though the name of a service may.
 */
export function sanitizeSymbol(raw: unknown): Kept | null {
  const text = kept(raw, SANITIZE_LIMITS.symbol, /^[\p{L}_$@][\p{L}\p{M}\p{N}_$.#:@/-]*$/u);
  return text && !ADDRESS.test(text) ? text : null;
}

const KEY = /^[A-Za-z_][A-Za-z0-9_.-]*$/;

/**
 * The key of a setting that is named in the file and not resolved there: `${ORDERS_TOPIC}`,
 * `${orders.topic:orders}`, `${ORDERS_TOPIC:-orders}`, `$ORDERS_TOPIC`, `%ORDERS_TOPIC%`,
 * `{{ ORDERS_TOPIC }}`. Only the key comes back. In `${…}` the key ends at the first of `: - + ?`,
 * the ways a default, an alternative or an error is written after it: that is a value, and is not
 * read. `null` when the string is anything but one such placeholder.
 */
export function unresolvedKey(raw: unknown): Kept | null {
  const text = bounded(raw, 100);
  if (text === null) return null;
  let key: string | undefined;
  if (text.startsWith('${') && text.endsWith('}') && text.indexOf('}') === text.length - 1) {
    const inner = trimmed(text.slice(2, -1));
    let end = 0;
    while (end < inner.length && !':-+?'.includes(inner[end]!) && inner[end] !== ' ' && inner[end] !== '\t') end += 1;
    // Nothing but a default, an alternative or an error may follow the key.
    const rest = trimmed(inner.slice(end));
    if (rest !== '' && !':-+?'.includes(rest[0]!)) return null;
    key = inner.slice(0, end);
  } else if ((text.startsWith('#{') && text.endsWith('}') && text.indexOf('}') === text.length - 1) || (text.startsWith('{{') && text.endsWith('}}') && text.indexOf('}') === text.length - 2)) {
    key = trimmed(text.slice(2, text.startsWith('#') ? -1 : -2));
  } else if (text.startsWith('%') && text.endsWith('%') && text.length > 2) {
    key = text.slice(1, -1);
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) return null;
  } else if (text.startsWith('$')) {
    key = text.slice(1);
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) return null;
  }
  return key === undefined ? null : keyOnly(key);
}

/** A key as one is stored: the name of a setting or of something not found, never what it holds. */
export function keyOnly(raw: unknown): Kept | null {
  const text = bounded(raw, SANITIZE_LIMITS.key);
  if (text === null || text.length > SANITIZE_LIMITS.key || HIDDEN.test(text) || !KEY.test(text)) return null;
  // A key may say what it is the key of (`DB_PASSWORD`). It is refused only when it is a value
  // itself: a token by its form, or an encoded run, whole or cut into pieces.
  if (KNOWN_SHAPES.some((shape) => shape.test(text)) || UUID.test(text) || encoded(text) || encoded(joined(text))) return null;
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

const RULES: Readonly<Record<KeptKind, (value: string) => boolean>> = {
  name: (value) => sanitizeName(value) === value,
  channel: (value) => sanitizeChannel(value) === value,
  symbol: (value) => sanitizeSymbol(value) === value,
  pathTemplate: (value) => sanitizePathTemplate(value) === value,
  host: (value) => sanitizeHost(value)?.host === value,
  key: (value) => keyOnly(value) === value,
  cron: (value) => sanitizeCron(value) === value,
};

/**
 * Whether `value` is a string the rule for one of `kinds` hands back unchanged. Never wider than
 * the kinds asked about: a key is not a name because both are kept.
 */
export function isKept(value: unknown, kinds: readonly KeptKind[]): value is Kept {
  if (typeof value !== 'string' || value.length > 1024) return false;
  return kinds.some((kind) => RULES[kind](value));
}

/** The functions a provider is handed (`ProviderContext.sanitize`): the only way a string from source is kept. */
export const SANITIZE = {
  name: sanitizeName,
  channel: sanitizeChannel,
  pathTemplate: sanitizePathTemplate,
  endpoint: sanitizeEndpoint,
  cron: sanitizeCron,
  host: sanitizeHost,
  urlHost: sanitizeUrlHost,
  symbol: sanitizeSymbol,
  unresolvedKey,
  key: keyOnly,
} as const;

export type Sanitize = typeof SANITIZE;
