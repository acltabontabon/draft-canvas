/**
 * The sentences a snapshot may hold: a `why` on a fact or a link, a `reason` on a unit.
 *
 * A sentence is never text from a file. Each reader says up front, once, every sentence it can
 * write (`declareReader`): fixed words, with named places for identifiers a sanitizer let through
 * or for a count. `ProviderContext.because` writes one of those and nothing else, and a snapshot
 * that arrives from a file is held to the same list: a sentence in it must be one the reader it
 * names could have written, with identifiers that pass the same rules. Prose that merely looks
 * harmless is refused; so is a snapshot read by a reader, or a version of one, this build does not
 * have, because there is then no list to hold it to.
 *
 * That matters past the snapshot: a `why` becomes the explanation on a reference in the diagram,
 * where people read it and agents are handed it.
 */

import { isKept, looksSecret, type KeptKind } from './sanitize';

declare const SAID: unique symbol;

/**
 * A sentence in a reader's own words: one of the sentences it declared, around identifiers that
 * have been sanitized. What a `why` and a unit's `reason` are. A provider makes one only through
 * `ProviderContext.because`.
 */
export type Said = string & { readonly [SAID]: true };

export const SENTENCE_LIMITS = { why: 240, reason: 160, declared: 64 } as const;

/**
 * `value` as a line a snapshot may hold at all: words and identifiers, bounded, with nothing in it
 * that has the shape of a secret. Necessary, and not enough: a sentence must also be one a reader
 * declared (`ReaderDeclaration.reads`).
 */
export function checkedSentence(value: unknown, max: number): Said | null {
  if (typeof value !== 'string' || value.length > max * 2) return null;
  const text = value.trim();
  if (text.length === 0 || text.length > max || !/^[\p{L}\p{M}\p{N} .,;:'"()/_@{}#$*-]+$/u.test(text) || looksSecret(text)) return null;
  return text as Said;
}

/** What may stand in a sentence: an identifier of one kind, any identifier, or a whole number. */
type Place = KeptKind | 'identifier' | 'count';
const PLACES: readonly string[] = ['name', 'channel', 'symbol', 'pathTemplate', 'host', 'key', 'identifier', 'count'];
const ANY: readonly KeptKind[] = ['name', 'channel', 'symbol', 'pathTemplate', 'host', 'key'];

interface Template {
  /** The fixed words: one more than there are places. */
  words: string[];
  places: Place[];
}

function fits(place: Place, value: unknown): boolean {
  if (place === 'count') return typeof value === 'number' ? Number.isSafeInteger(value) && value >= 0 && value <= 9_999_999 : typeof value === 'string' && /^[0-9]{1,7}$/.test(value) && String(Number(value)) === value;
  return typeof value === 'string' && isKept(value, place === 'identifier' ? ANY : [place]);
}

/** `text` as fixed words and places: `Its image is a {name} image.` */
function templateOf(text: string): Template {
  const words: string[] = [];
  const places: Place[] = [];
  let rest = text;
  for (;;) {
    const open = rest.indexOf('{');
    if (open === -1) break;
    const close = rest.indexOf('}', open);
    const place = close === -1 ? '' : rest.slice(open + 1, close);
    if (!PLACES.includes(place)) throw new Error(`A declared sentence names a place there is none of: ${text}`);
    words.push(rest.slice(0, open));
    places.push(place as Place);
    rest = rest.slice(close + 1);
  }
  words.push(rest);
  // What follows a place starts with something no identifier holds (a space, a comma), or ends the
  // sentence, so where an identifier stops is never in doubt.
  for (let index = 1; index < words.length; index += 1) {
    const last = index === words.length - 1;
    if (last ? words[index] !== '' && !/^[ .,;:)'"]/.test(words[index]!) : !/^[ ,;)'"]/.test(words[index]!)) throw new Error(`A declared sentence runs two places together: ${text}`);
  }
  if (checkedSentence(words.join('x'), SENTENCE_LIMITS.why) === null) throw new Error(`A declared sentence is not a plain sentence: ${text}`);
  return { words, places };
}

/** A reader's id and version, and every sentence it can write. */
export interface ReaderDeclaration {
  readonly id: string;
  readonly version: number;
  /** The declared sentences, by the key `because` asks for them by. */
  readonly sentences: Readonly<Record<string, string>>;
  /** The sentence `key` names, with `values` in its places; `null` when there is no such sentence or a value does not fit its place. */
  say(key: string, values: readonly unknown[]): Said | null;
  /** Whether `text` is one of the declared sentences, with identifiers that fit its places. */
  reads(text: string): boolean;
}

/**
 * Declares a reader: the one call that says which sentences it writes. It throws on a sentence that
 * is not a plain one or that runs two places together: a mistake in the code, to find at once.
 */
export function declareReader(id: string, version: number, sentences: Readonly<Record<string, string>>): ReaderDeclaration {
  const keys = Object.keys(sentences);
  if (keys.length > SENTENCE_LIMITS.declared) throw new Error('A reader declares too many sentences.');
  const templates = new Map(keys.map((key) => [key, templateOf(sentences[key]!)]));
  const say = (key: string, values: readonly unknown[]): Said | null => {
    const template = templates.get(key);
    if (!template || !Array.isArray(values) || values.length !== template.places.length) return null;
    let text = template.words[0]!;
    for (let index = 0; index < template.places.length; index += 1) {
      if (!fits(template.places[index]!, values[index])) return null;
      text += `${String(values[index])}${template.words[index + 1]!}`;
    }
    return checkedSentence(text, SENTENCE_LIMITS.why);
  };
  const reads = (text: string): boolean => {
    if (typeof text !== 'string' || text.length > SENTENCE_LIMITS.why) return false;
    for (const template of templates.values()) {
      const { words, places } = template;
      if (!text.startsWith(words[0]!)) continue;
      let at = words[0]!.length;
      let fitsAll = true;
      for (let index = 0; index < places.length && fitsAll; index += 1) {
        const next = words[index + 1]!;
        const last = index === places.length - 1;
        const end = last ? (text.endsWith(next) ? text.length - next.length : -1) : text.indexOf(next, at);
        if (end < at || !fits(places[index]!, text.slice(at, end))) fitsAll = false;
        else at = end + next.length;
      }
      if (fitsAll && at === text.length) return true;
    }
    return false;
  };
  return Object.freeze({ id, version, sentences: Object.freeze({ ...sentences }), say, reads });
}

/**
 * The run's own sentences: what it says of a unit when the account is its to give
 * (`discovery/run.ts`). Any reader's units may carry one.
 */
export const RUN_SENTENCES = declareReader('run', 1, {
  failed: 'The reader failed.',
  notRead: 'Its reader was handed it and did not read it.',
  notReported: 'Its reader read it and did not say what it made of it.',
  missing: 'It was listed and was not there when it came to be read.',
  tooLarge: 'It is larger than a file that is read.',
  binary: 'It is not text.',
  outside: 'It leads outside the source.',
  unreadable: 'It could not be read.',
  unkept: 'Something read from it was not kept.',
  stopped: 'The run was stopped.',
  incomplete: 'The listing was not complete.',
  pastLimit: 'Past the limit of {count} files this reader reads in one run.',
});

/** The Compose reader (`providers/compose.ts`). */
export const COMPOSE_READER = declareReader('compose', 1, {
  notCompose: 'Not read as a Compose file.',
  tooLong: 'It is longer than a Compose file this reader reads.',
  product: 'Declared as a service whose image is a {name} image.',
  oneUnkept: '1 name was not kept.',
  someUnkept: '{count} names were not kept.',
  firstServices: 'Only the first {count} services were read.',
});

/** The build-file reader (`providers/manifest.ts`). */
export const MANIFEST_READER = declareReader('manifest', 1, {
  notBuildFile: 'Not read as the build file its name says.',
  sourceName: 'The name of the source was not kept.',
  folderName: 'The name of its folder was not kept.',
});

/**
 * The Spring Boot reader (`providers/spring.ts`). A bean is declared, never created or running; an
 * injection is a declared dependency, never a call.
 *
 * Version 2 says which brokers each application is set against, as a fact of its own, and the
 * service a Feign client names when no address is given for it: the same sentences, and one more.
 */
const SPRING_SENTENCES = {
  tooLong: 'It is longer than a file this reader reads.',
  otherLanguage: 'Kotlin, Groovy and Scala sources are not read.',
  notBuildFile: 'Not read as the build file its name says.',
  stoppedAt: 'Not read past line {count}; it stops being Java this reader follows there.',
  partSkipped: 'Something at line {count} was not understood and was stepped over.',
  oneUnkept: '1 name was not kept.',
  someUnkept: '{count} names were not kept.',
  cutShort: 'Not every Java file was read, so what its parts depend on is not settled.',
  capped: 'A limit of this reader was reached at line {count}; not all of it was read.',
  applicationsCapped: 'Only the first {count} applications were read.',
  includesComputed: 'A script works out which modules are included at line {count}; they were not read.',
  modulesComputed: 'A module at line {count} is named by a property; it was not read.',
  dependenciesComputed: 'A module it depends on is named at line {count} in a way this reader does not follow; it is not within reach.',
  namedByConfig: 'Named by spring.application.name in its default configuration.',
  namedByModule: 'Named for its build module; its default configuration sets no spring.application.name.',
  namedByClass: 'Named for its application class; no spring.application.name or build module names it.',
  packageModule: "A package directly under the application's base package; a naming convention, not a declared boundary.",
  withinReach: "Declared in a class within this application's reach.",
  declaredClient: "Declared as a client within this application's reach; a declaration, not an observed call.",
  declaredStore: "Declared in this application's configuration or build; nothing read says what it reads or writes.",
  storeFromUrl: 'Declared by {key} in the default configuration; the product is read from the scheme of the address.',
  storeFromSetting: 'Declared by {key} in the default configuration.',
  storeFromProfile: 'Declared by {key} in the configuration of the profile {name}.',
  storeDepends: 'Declared by {key}, whose value depends on how the application is started.',
  storeFromStarter: 'Declared by the dependency {name} of its build; its default configuration sets no address.',
  addressFromConfig: 'Its address is set by {key} in the default configuration.',
  addressNotSet: 'Its address is set by {key}, which is not set in the files read.',
  addressDefault: 'Its address is set by {key}, which is not set in the files read; a default is written in the source.',
  addressDepends: 'Its address is set by {key}, whose value depends on how the application is started.',
  addressUnkept: 'Its address is set by {key}, which is set, but its value is not kept.',
  addressInCode: 'Its address is worked out in code from the setting {key}.',
  addressConstant: 'Its address is the constant {key}, which is not a string in the files read.',
  addressComputed: 'Its address is worked out when it runs; it is not in the source as a string.',
  addressFromFactory: 'Its address is set where the bean method {symbol} creates it.',
  destinationFromConfig: 'Named by {key} in the default configuration.',
  destinationNotSet: 'Named by {key}, which is not set in the files read.',
  destinationDefault: 'Named by {key}, which is not set in the files read; a default is written in the source.',
  destinationDepends: 'Named by {key}, whose value depends on how the application is started.',
  destinationUnkept: 'Named by {key}, which is set, but its value is not kept.',
  destinationInCode: 'Its destination is worked out in code from the setting {key}.',
  destinationNotRead: 'Its destination is declared in a way this reader does not read.',
  destinationRefused: 'Its destination is written in the source, and is not kept.',
  destinationConstant: 'Named by the constant {key}, which is not a string in the files read.',
  destinationComputed: 'Its destination is worked out when it runs; it is not in the source as a name.',
  pathNotSet: 'Its path is set by {key}, which is not set in the files read.',
  pathDefault: 'Its path is set by {key}, which is not set in the files read; a default is written in the source.',
  pathDepends: 'Its path is set by {key}, whose value depends on how the application is started.',
  pathUnkept: 'Its path is set by {key}, which is set, but its value is not kept.',
  pathConstant: 'Its path is the constant {key}, which is not a string in the files read.',
  pathAliased: 'Its path is passed through a composed annotation; attribute aliases are not followed.',
  onlyCandidate: 'The only declared candidate in the files read for the type that is injected.',
  byQualifier: 'Chosen by the qualifier {name} among {count} declared candidates.',
  byPrimary: 'Chosen by Primary among {count} declared candidates.',
  byName: 'Chosen by the name {name} of what is injected, among {count} declared candidates.',
  ambiguous: 'One of {count} declared candidates for the type that is injected; nothing read decides between them.',
  conditionalCandidate: 'One of {count} declared candidates; which holds depends on a profile or condition the source states.',
  typeNotRead: 'Declared as injected; its type is not in the files read.',
  noDeclaration: 'Declared as injected; no declaration of it was recognised in the files read.',
  notAllRead: 'Not every file it could come from was read.',
  genericsNotCompared: 'Its type arguments could not be compared with what is declared.',
  sameEvent: 'Listens for the event type {name}, which this publishes, in the same application.',
} as const;

/** The Spring Boot reader as it was first released: kept, so the snapshots it wrote still open. */
export const SPRING_READER_V1 = declareReader('spring', 1, SPRING_SENTENCES);

const SPRING_SENTENCES_V2 = {
  ...SPRING_SENTENCES,
  setAgainst: 'Set against these brokers by {key} in its default configuration.',
  templateExchange: 'It is sent to the exchange spring.rabbitmq.template.exchange names, with this as its routing key, not to a queue of this name.',
} as const;

/** The reader of version 2: kept, so the snapshots it wrote still open. */
export const SPRING_READER_V2 = declareReader('spring', 2, SPRING_SENTENCES_V2);

/**
 * Version 3 reads more as what it is, after the reader was replayed over repositories this project
 * did not write (`benchmark/source-replay.ts`): an application is named by what its default
 * configuration sets even when it imports more configuration, one declared the way Spring Boot
 * was first written (`@EnableAutoConfiguration` on a configuration class) is an application, a
 * Feign client is one under the name it had before Spring Cloud OpenFeign, and a POM whose tags
 * stop balancing is read no further than there. The same sentences, and one more.
 */
export const SPRING_READER = declareReader('spring', 3, {
  ...SPRING_SENTENCES_V2,
  namedByConfigImporting: 'Named by spring.application.name in its default configuration; configuration it imports could set another.',
});

/**
 * The OpenAPI reader (`providers/openapi.ts`). A specification says what an API is meant to offer
 * and where it is served; it never says that anything answers there.
 */
export const OPENAPI_READER = declareReader('openapi', 1, {
  notSpecification: 'Not read as an OpenAPI or Swagger specification.',
  tooLong: 'It is longer than a specification this reader reads.',
  titleWithDashes: 'Named from its info.title, written with dashes for spaces.',
  namedForFolder: 'Named for its folder; its info.title is not kept.',
  namedForSource: 'Named for the source; its info.title is not kept.',
  elsewhere: 'Its operations are in {key}, another file; it was not followed.',
  serverVariables: 'A server address is written with variables; it was not read as a host.',
  oneUnkept: '1 name was not kept.',
  someUnkept: '{count} names were not kept.',
  notFollowed: 'A reference to another file was not followed.',
  firstOperations: 'Only the first {count} operations were read.',
  serversCapped: 'More servers are listed than this reader keeps; not all of them were read.',
  serversNotList: 'Its servers are not written as a list this reader reads.',
});

/**
 * The AsyncAPI reader (`providers/asyncapi.ts`). A document says what an application is meant to
 * send and receive, and on which servers; it never says that anything was sent.
 */
const ASYNCAPI_SENTENCES = {
  notSpecification: 'Not read as an AsyncAPI specification.',
  tooLong: 'It is longer than a specification this reader reads.',
  titleWithDashes: 'Named from its info.title, written with dashes for spaces.',
  namedForFolder: 'Named for its folder; its info.title is not kept.',
  namedForSource: 'Named for the source; its info.title is not kept.',
  sends2: 'Read as AsyncAPI 2, where subscribe means the application sends.',
  receives2: 'Read as AsyncAPI 2, where publish means the application receives.',
  sends3: 'Read as AsyncAPI 3: the operation sends.',
  receives3: 'Read as AsyncAPI 3: the operation receives.',
  elsewhere: 'Its channel is in {key}, another file; it was not followed.',
  addressUnknown: 'Its address is not given in the document, so the channel is not known by one.',
  versionShape: 'Its declared version and the way it is written do not agree; it was not read as either.',
  serverVariables: 'A server address is written with variables; it was not read as a host.',
  oneUnkept: '1 name was not kept.',
  someUnkept: '{count} names were not kept.',
  notFollowed: 'A reference to another file was not followed.',
  firstChannels: 'Only the first {count} channels were read.',
};

/** Version 1, as it was first released: kept so the snapshots it wrote still open. */
export const ASYNCAPI_READER_V1 = declareReader('asyncapi', 1, ASYNCAPI_SENTENCES);

/**
 * Version 2 also says what the application itself sends to and receives from: one link from the
 * application to each channel, beside the link from each operation, as the Spring reader says it.
 * Without it a document's application and its channels were found with nothing between them. Its
 * sentences are version 1's.
 */
export const ASYNCAPI_READER = declareReader('asyncapi', 2, ASYNCAPI_SENTENCES);

/**
 * Every reader, and every version of one, this build can hold a snapshot to. A reader whose version
 * is raised keeps the declaration of the version before it here, or snapshots it wrote stop opening.
 */
export const KNOWN_READERS: readonly ReaderDeclaration[] = [ASYNCAPI_READER_V1, ASYNCAPI_READER, COMPOSE_READER, MANIFEST_READER, OPENAPI_READER, SPRING_READER_V1, SPRING_READER_V2, SPRING_READER];

/** The readers this build runs, one version of each: what a run of it names (`PROVIDERS`). */
export const CURRENT_READERS: readonly ReaderDeclaration[] = [ASYNCAPI_READER, COMPOSE_READER, MANIFEST_READER, OPENAPI_READER, SPRING_READER];

/**
 * What is said of a candidate across sources (`discovery/across.ts`): why the two ends were put
 * side by side, in words about what each source declares. Never in a snapshot, so never in
 * `KNOWN_READERS`; held to the same rules all the same, so nothing but these words is ever shown.
 */
export const ACROSS_SENTENCES = declareReader('across', 1, {
  sameHost: 'A declared client is set to the host {host}, and a specification in the other source lists that host among its servers.',
  serviceName: 'A Feign client names the service {name} and no address, and spring.application.name sets {name} in the other source.',
  sameChannel: 'Both name the channel {channel} on the same brokers, {host} among them, as each default configuration sets them.',
  sameServer: 'Both specifications list the server host {host}.',
  sharedHost: '{host} is listed by {count} specifications, so it does not say which one is which.',
  sharedName: '{name} is the name of {count} applications, so it does not say which one is which.',
});
