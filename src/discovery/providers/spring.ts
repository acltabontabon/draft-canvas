/**
 * What a Spring Boot project declares, read from its source as text: the build's modules, the
 * applications, how each is organised, where requests come in, what it talks to, what it stores,
 * what it publishes and consumes, and the parts it declares.
 *
 * Nothing is run. No Gradle, no Maven, no annotation processing, no class is loaded and nothing is
 * downloaded: build files, configuration and Java are read as text, through the reader the run
 * hands over (`spring/` holds the readers; why Java is read by a shallow reader of this project's
 * own, and not a parser, is at the top of `spring/javaDeclarations.ts`).
 *
 * So everything here is what the source declares, never what happens when it runs. A bean is a
 * candidate that is declared, not one that is created. An injection is a declared dependency, not
 * a call. Which profile is active, which condition holds, what auto-configuration adds, what a
 * proxy does: none of it is known, and none of it is said. Where the source does not say (a
 * destination worked out by code, a setting set outside the default configuration, a type that is
 * not in the files read) the fact is `unresolved` and named by the key it would come from; where
 * several declarations fit and nothing read decides, it is `ambiguous`; what holds only under a
 * profile or a condition is `conditional`. An organisation read from package names is `inferred`,
 * and says it is a convention.
 *
 * It never reports data classes, entities, mappers, exceptions, utilities, tests or generated
 * code, and nothing about security.
 *
 * Configuration values are read into memory to resolve a `${placeholder}` and to read a host out of
 * an address, and are stored only when a sanitizer lets them through as a name, a topic, a host or
 * a path. A setting whose key says it is a credential is dropped where its line is read
 * (`spring/config.ts`).
 */

import { hostIsKey } from '../across';
import { baseName, folderOf, type Resolution } from '../contract';
import type { FoundFact, FoundLink, FoundRef, FoundUnit, Provider, ProviderContext, ProviderResult } from '../run';
import { own, type Kept } from '../sanitize';
import { SPRING_READER, type Said } from '../sentences';
import { MAX_BUILD_LENGTH, readGradleBuild, readGradleSettings, readPom, starterFamily, type GradleBuild, type GradleSettings, type Located, type Pom } from './spring/build';
import { configTable, MAX_CONFIG_LENGTH, readProperties, readYaml, resolvePlaceholders, type ConfigSource, type ConfigTable, type Resolved } from './spring/config';
import { MAX_JAVA_LENGTH, readJava, type Annotation, type JavaCall, type JavaFile, type JavaMethod, type TypeRef, type Value } from './spring/javaDeclarations';
import { effective, isOneOf, listOf, simpleName, sourceOf, textOf, TypeIndex, TYPES, type Effective, type Known, type Source, type Text } from './spring/model';

/** Files read in one run: build files and configuration first, then Java, then what is only said to be unread. */
export const MAX_SPRING_FILES = 4_000;
/** Sources in another language that are given a unit saying so. */
const MAX_OTHER_LANGUAGE = 500;
/** Applications worked out in one run. A source with more says so of the rest. */
export const MAX_APPLICATIONS = 64;
/** Publishers of an event one listener is linked to. */
const MAX_EVENT_LINKS = 16;
/** Steps of work, beyond reading, that cost what reading four kilobytes costs. */
const STEPS_PER_UNIT = 250;
const BUILD_FILES: ReadonlySet<string> = new Set(['pom.xml', 'build.gradle', 'build.gradle.kts', 'settings.gradle', 'settings.gradle.kts']);
/**
 * Folders that hold what a build made or fetched, or the build's own logic. Only where a module is,
 * before `src/main`: under a source folder these are the names of packages (`adapter.out`,
 * `com.shop.build`), and a package is read whatever it is called.
 */
const NOT_SOURCE: ReadonlySet<string> = new Set(['node_modules', 'target', 'build', 'out', 'dist', '.gradle', 'generated', 'generated-sources', 'generated-src', 'buildSrc']);
/**
 * `application` files are an application's configuration. A `bootstrap` file is what Spring Cloud
 * reads before them, and is read here for one thing: the name an application gives itself there
 * when its own configuration sets none.
 */
const CONFIG_FILE = /^(config\/)?(application|bootstrap)(?:-([A-Za-z0-9_.]{1,40}))?\.(properties|ya?ml)$/;
const OTHER_LANGUAGE = /^(?:java|kotlin|groovy|scala)\/.{1,400}\.(?:kt|groovy|scala)$/;

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const joinFolder = (folder: string, rest: string): string => (folder === '' ? rest : `${folder}/${rest}`);

type Chosen =
  | { kind: 'build'; module: string }
  | { kind: 'config'; module: string; profile?: string; yaml: boolean; inConfigFolder: boolean; bootstrap: boolean }
  | { kind: 'java'; module: string; package: string }
  | { kind: 'other'; module: string };

/**
 * What a path is to this reader, by its name alone; `null` when it is nothing to it.
 *
 * A module is the folders before the first `src`, and its own sources are under `src/main` there.
 * So a path whose first `src` is followed by anything else (`src/test`, `src/integrationTest`,
 * `src/it`) is never read, whatever comes after: a project kept under a test's resources is a
 * fixture, not a part of this one. A build file anywhere under a `src` is a resource for the same
 * reason.
 */
function classify(path: string): Chosen | null {
  const parts = path.split('/');
  const src = parts.indexOf('src');
  const file = parts[parts.length - 1]!;
  const moduleParts = src === -1 ? parts.slice(0, -1) : parts.slice(0, src);
  if (moduleParts.some((part) => NOT_SOURCE.has(part))) return null;
  if (src === -1) return BUILD_FILES.has(file) ? { kind: 'build', module: moduleParts.join('/') } : null;
  if (parts[src + 1] !== 'main') return null;
  const module = moduleParts.join('/');
  const tail = parts.slice(src + 2).join('/');
  if (tail.startsWith('java/') && file.endsWith('.java')) return { kind: 'java', module, package: parts.slice(src + 3, -1).join('.') };
  if (tail.startsWith('resources/')) {
    const config = tail.slice('resources/'.length).match(CONFIG_FILE);
    return config ? { kind: 'config', module, ...(config[3] === undefined ? {} : { profile: config[3] }), yaml: config[4] !== 'properties', inConfigFolder: config[1] !== undefined, bootstrap: config[2] === 'bootstrap' } : null;
  }
  return OTHER_LANGUAGE.test(tail) ? { kind: 'other', module } : null;
}

/** What a file longer than this reader reads parses to: its text is not looked at. */
const TOO_LONG: unique symbol = Symbol('too long');
type Parsed = JavaFile | Pom | GradleSettings | GradleBuild | null | true | typeof TOO_LONG;
type ParseKind = 'java' | 'pom' | 'gradle-settings' | 'gradle-build' | 'other';

/**
 * How each kind of file other than configuration is parsed: a pure function of its text, its
 * length cap included, so the run may answer from a parse an earlier run made of the same text
 * (`ProviderContext.parse`). A source in another language is only said to be there: nothing of its
 * text is wanted. What these return is never changed by what reads it.
 */
const PARSE: Readonly<Record<ParseKind, (text: string) => Parsed>> = {
  java: (text) => (text.length > MAX_JAVA_LENGTH ? TOO_LONG : readJava(text)),
  pom: (text) => (text.length > MAX_BUILD_LENGTH ? TOO_LONG : readPom(text)),
  'gradle-settings': (text) => (text.length > MAX_BUILD_LENGTH ? TOO_LONG : readGradleSettings(text)),
  'gradle-build': (text) => (text.length > MAX_BUILD_LENGTH ? TOO_LONG : readGradleBuild(text)),
  other: () => true,
};

/** Which parse a chosen file that is not configuration takes. */
function parseKind(path: string, kind: Exclude<Chosen['kind'], 'config'>): ParseKind {
  if (kind !== 'build') return kind;
  const file = baseName(path);
  return file === 'pom.xml' ? 'pom' : file.startsWith('settings.gradle') ? 'gradle-settings' : 'gradle-build';
}

/** The files this reader means to read, in the order it reads them. */
function selectSpring(paths: readonly string[]): string[] {
  const build: string[] = [];
  const config: string[] = [];
  const java: string[] = [];
  const other: string[] = [];
  /** Modules with an `application.*` under their resources: where a source in another language sits in a Spring project. */
  const configured = new Set<string>();
  for (const path of paths) {
    const chosen = classify(path);
    if (!chosen) continue;
    if (chosen.kind === 'build') build.push(path);
    else if (chosen.kind === 'config') {
      config.push(path);
      configured.add(chosen.module);
    } else if (chosen.kind === 'java') java.push(path);
    else other.push(path);
  }
  const shallowFirst = (a: string, b: string): number => a.split('/').length - b.split('/').length || compare(a, b);
  return [...build.sort(shallowFirst), ...config.sort(compare), ...java.sort(compare), ...other.filter((path) => configured.has(classify(path)!.module)).sort(shallowFirst).slice(0, MAX_OTHER_LANGUAGE)];
}

/* ------------------------------------------------------------------ words -- */

const WORD = {
  gradle: own('gradle'),
  maven: own('maven'),
  kafka: own('kafka'),
  rabbit: own('rabbit'),
  jms: own('jms'),
  sqs: own('sqs'),
  stream: own('stream'),
  event: own('application-event'),
  feign: own('feign'),
  httpExchange: own('http-exchange'),
  restClient: own('rest-client'),
  webClient: own('web-client'),
  restTemplate: own('rest-template'),
  restController: own('rest-controller'),
  controller: own('controller'),
  service: own('service'),
  component: own('component'),
  repository: own('repository'),
  configuration: own('configuration'),
  bean: own('bean'),
  cron: own('cron'),
  fixedRate: own('fixed-rate'),
  fixedDelay: own('fixed-delay'),
  flyway: own('flyway'),
  liquibase: own('liquibase'),
} as const;

/** The product a broker is, by the settings that set it. From this list, never from the file. */
const TECHNOLOGY = { kafka: own('Kafka'), rabbit: own('RabbitMQ') } as const;

/** The product a JDBC or R2DBC address is for, by its scheme. From this list, never from the file. */
const PRODUCTS: Readonly<Record<string, Kept>> = {
  postgresql: own('PostgreSQL'),
  mysql: own('MySQL'),
  mariadb: own('MariaDB'),
  oracle: own('Oracle'),
  sqlserver: own('SQL-Server'),
  mssql: own('SQL-Server'),
  h2: own('H2'),
  hsqldb: own('HSQLDB'),
  derby: own('Derby'),
  sqlite: own('SQLite'),
  db2: own('Db2'),
  clickhouse: own('ClickHouse'),
};

interface StoreFamily {
  /** The settings that say where it is, in the order they are looked for. */
  keys: readonly string[];
  technology?: Kept;
}

const STORES: Readonly<Record<string, StoreFamily>> = {
  jdbc: { keys: ['spring.datasource.url'] },
  r2dbc: { keys: ['spring.r2dbc.url'] },
  mongodb: { keys: ['spring.data.mongodb.uri', 'spring.data.mongodb.host'], technology: own('MongoDB') },
  redis: { keys: ['spring.data.redis.host', 'spring.data.redis.url', 'spring.redis.host'], technology: own('Redis') },
  elasticsearch: { keys: ['spring.elasticsearch.uris'], technology: own('Elasticsearch') },
  cassandra: { keys: ['spring.cassandra.contact-points'], technology: own('Cassandra') },
  neo4j: { keys: ['spring.neo4j.uri'], technology: own('Neo4j') },
  couchbase: { keys: ['spring.couchbase.connection-string'], technology: own('Couchbase') },
};

const MAPPINGS: Readonly<Record<string, string>> = { GetMapping: 'GET', PostMapping: 'POST', PutMapping: 'PUT', DeleteMapping: 'DELETE', PatchMapping: 'PATCH' };
const REQUEST_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']);
const EXCHANGES: readonly string[] = ['HttpExchange', 'GetExchange', 'PostExchange', 'PutExchange', 'DeleteExchange', 'PatchExchange'];
const STEREOTYPES: readonly (readonly [string, Kept])[] = [
  ['Repository', WORD.repository],
  ['Service', WORD.service],
  ['Configuration', WORD.configuration],
  ['Component', WORD.component],
];
const LISTENERS: Readonly<Record<string, { via: Kept; word: string; args: readonly string[] }>> = {
  KafkaListener: { via: WORD.kafka, word: 'kafka', args: ['topics'] },
  RabbitListener: { via: WORD.rabbit, word: 'rabbit', args: ['queues'] },
  JmsListener: { via: WORD.jms, word: 'jms', args: ['destination'] },
  SqsListener: { via: WORD.sqs, word: 'sqs', args: ['value', 'queueNames'] },
};
const EVENT_LISTENERS: readonly string[] = ['EventListener', 'TransactionalEventListener', 'ApplicationModuleListener'];
/** Wrappers that hold what is injected: the type inside is what is asked for. */
const ONE_OF: ReadonlySet<string> = new Set(['Optional', 'ObjectProvider', 'Provider']);
const ALL_OF: ReadonlySet<string> = new Set(['List', 'Set', 'Collection', 'Iterable', 'Stream']);
/** Where a type that is not in the files read is the platform's or the framework's own, and is not reported. */
const PLATFORM: readonly string[] = ['java.', 'javax.', 'jakarta.', 'org.springframework.', 'lombok.'];
const JAVA_LANG: ReadonlySet<string> = new Set(['String', 'Object', 'Integer', 'Long', 'Boolean', 'Double', 'Float', 'Short', 'Byte', 'Character', 'Number', 'Class', 'Runnable', 'Iterable', 'int', 'long', 'boolean', 'double', 'float', 'short', 'byte', 'char']);
const SPRING_DATA: ReadonlySet<string> = new Set(['Repository', 'CrudRepository', 'ListCrudRepository', 'PagingAndSortingRepository', 'ListPagingAndSortingRepository', 'JpaRepository', 'MongoRepository', 'ReactiveMongoRepository', 'ReactiveCrudRepository', 'ReactiveSortingRepository', 'R2dbcRepository', 'ElasticsearchRepository', 'CassandraRepository', 'KeyValueRepository', 'CoroutineCrudRepository']);
const PACKAGE = /^[A-Za-z_$][A-Za-z0-9_$]*(?:\.[A-Za-z_$][A-Za-z0-9_$]*){0,24}$/;

const has = (effs: readonly Effective[], key: string): Effective | undefined => effs.find((entry) => entry.key === key);
const decapitalized = (name: string): string => (name.length > 1 && name[1] === name[1]!.toUpperCase() && name[0] === name[0]!.toUpperCase() ? name : name.slice(0, 1).toLowerCase() + name.slice(1));

/* ------------------------------------------------------------------ model -- */

interface Build {
  folder: string;
  kind: 'gradle' | 'maven';
  /** What its own build file calls it, when it does: `rootProject.name`, an `artifactId`. */
  named?: string;
  refs: FoundRef[];
  /** A settings file or a parent POM names it as a module, or it names modules itself. */
  declared: boolean;
  conditional: boolean;
  deps: Set<string>;
  starters: (Located & { path: string })[];
}

interface Bean {
  /** The fact it is reported as. */
  id: string;
  name: string;
  primary: boolean;
  qualifiers: string[];
  conditional: boolean;
  /** The type it is, when that is in the files read. */
  known?: Known;
  /** For a bean a method declares: the type the method says it returns, and the class it is written in. */
  declared?: { ref: TypeRef; at: Known };
}

interface Point {
  type: TypeRef;
  name: string;
  qualifier?: string;
  line: number;
}

interface Part {
  known: Known;
  effs: Effective[];
  controller?: Kept;
  stereotype?: Kept;
  feign?: Effective;
  exchange?: Effective | true;
  repository?: { entity?: string };
  isApplication: boolean;
}

interface App {
  known: Known;
  key: string;
  id: string;
  bases: string[];
  modules: Set<string>;
  /** Its own module's configuration. */
  table: ConfigTable;
  /** Package modules, by package: the fact each is. */
  packages: Map<string, string>;
}

export const springProvider: Provider = {
  id: SPRING_READER.id,
  version: SPRING_READER.version,
  reader: SPRING_READER,
  select: selectSpring,
  limit: MAX_SPRING_FILES,
  async discover(context: ProviderContext): Promise<ProviderResult> {
    const { because, sanitize } = context;
    const facts: FoundFact[] = [];
    const links: FoundLink[] = [];
    /** What is said of each file that was read: `scanned` unless something below says otherwise. The first thing said stands. */
    const stated = new Map<string, FoundUnit>();
    const say = (path: string, state: FoundUnit['state'], reason?: Said): void => {
      const held = stated.get(path);
      if (!held || held.state === 'scanned') stated.set(path, { path, state, ...(reason ? { reason } : {}) });
    };
    /** Names read from a file that no sanitizer kept, by file. */
    const unkept = new Map<string, number>();
    const lost = (path: string): null => {
      unkept.set(path, (unkept.get(path) ?? 0) + 1);
      return null;
    };
    const nameOf = (path: string, raw: string): Kept | null => sanitize.name(raw) ?? lost(path);
    const ref = (path: string, line?: number, symbol?: string): FoundRef => {
      const kept = symbol === undefined ? null : sanitize.symbol(symbol);
      return { path, ...(line === undefined || line < 1 ? {} : { line }), ...(kept === null ? {} : { symbol: kept }) };
    };

    /* ---------------------------------------------------------- reading -- */

    const builds = new Map<string, Build>();
    const buildAt = (folder: string, kind: Build['kind']): Build => {
      let build = builds.get(folder);
      if (!build) builds.set(folder, (build = { folder, kind, refs: [], declared: false, conditional: false, deps: new Set(), starters: [] }));
      return build;
    };
    /** Folders with a Gradle settings file: project paths in a build file are counted from the nearest. */
    const gradleRoots = new Set<string>();
    const gradleDeps: { folder: string; projects: string[] }[] = [];
    const pomDeps: { folder: string; artifacts: Located[]; path: string }[] = [];
    const artifacts = new Map<string, string | null>();
    const configs = new Map<string, ConfigSource[]>();
    /** `bootstrap` files by module: read only for the application's name. */
    const bootstraps = new Map<string, ConfigSource[]>();
    /** Java files that are there and were not read to their end, by where each is: what one declares is not known. */
    const unread: { module: string; package: string }[] = [];
    const index = new TypeIndex();
    const sources: Source[] = [];
    let stopped = false;

    for (const path of context.files) {
      const chosen = classify(path);
      if (!chosen) continue;
      // Java and build files are parsed through the run, which may answer from what an earlier run
      // parsed of the same text: each parse is a pure function of one file's text, its length cap
      // included, and nothing below changes what it returns. Configuration holds values, which live
      // for one run, so it is read and never handed to a cache.
      const kind = chosen.kind === 'config' ? null : parseKind(path, chosen.kind);
      const read = kind === null ? await context.read(path) : await context.parse<Parsed>(path, kind, PARSE[kind]);
      if (read.status === 'stopped') {
        stopped = true;
        break;
      }
      if (read.status !== 'ok') {
        // There, and not read: what it declares is not known.
        if (chosen.kind === 'java') unread.push({ module: chosen.module, package: chosen.package });
        continue;
      }
      if (chosen.kind === 'other') {
        say(path, 'unsupported', because('otherLanguage'));
        continue;
      }
      const text = 'text' in read ? read.text : '';
      const parsed = 'value' in read ? read.value : TOO_LONG;
      if (kind === null ? text.length > MAX_CONFIG_LENGTH : parsed === TOO_LONG) {
        say(path, 'skipped', because('tooLong'));
        if (chosen.kind === 'java') unread.push({ module: chosen.module, package: chosen.package });
        continue;
      }
      say(path, 'scanned');
      if (chosen.kind === 'java') {
        const source = sourceOf(path, chosen.module, parsed as JavaFile);
        sources.push(source);
        index.add(source);
        if (source.file.stoppedAt !== undefined) say(path, 'unresolved', because('stoppedAt', source.file.stoppedAt));
        else if (source.file.capped !== undefined) say(path, 'unresolved', because('capped', source.file.capped));
        else if (source.file.skipped.length > 0) say(path, 'unresolved', because('partSkipped', source.file.skipped[0]!));
        // Read, and not to its end: a type it declares past where reading stopped is one nothing here knows of.
        if (source.file.stoppedAt !== undefined || source.file.capped !== undefined) unread.push({ module: chosen.module, package: chosen.package });
      } else if (chosen.kind === 'config') {
        const into = chosen.bootstrap ? bootstraps : configs;
        const held = into.get(chosen.module) ?? [];
        into.set(chosen.module, held);
        held.push({ path, ...(chosen.profile === undefined ? {} : { profile: chosen.profile }), yaml: chosen.yaml, inConfigFolder: chosen.inConfigFolder, file: chosen.yaml ? readYaml(text) : readProperties(text) });
      } else {
        const file = baseName(path);
        const folder = chosen.module;
        if (file === 'pom.xml') {
          const pom = parsed as Pom | null;
          if (!pom) {
            say(path, 'unsupported', because('notBuildFile'));
            continue;
          }
          const build = buildAt(folder, 'maven');
          build.refs.push(ref(path, pom.artifactId?.line));
          if (pom.artifactId) {
            build.named ??= pom.artifactId.value;
            artifacts.set(pom.artifactId.value, artifacts.has(pom.artifactId.value) ? null : folder);
          }
          for (const module of pom.modules) {
            // A module is a folder beside the POM, or a POM in one. One that leads out of the source is not read.
            const target = /^[/\\]|[:\\]/.test(module.value) ? null : normalFolder(joinFolder(folder, module.value.endsWith('.xml') ? folderOf(module.value) : module.value));
            if (target === null || target === folder) continue;
            const child = buildAt(target, 'maven');
            child.declared = true;
            child.conditional ||= module.profile;
            child.refs.push(ref(path, module.line));
            build.declared = true;
          }
          // What it states up to there stands; nothing after it was read, so nothing after it is said to be absent.
          if (pom.broken !== undefined) say(path, 'unresolved', because('notBuildFile'));
          if (pom.computed !== undefined) say(path, 'unresolved', because('modulesComputed', pom.computed));
          pomDeps.push({ folder, artifacts: pom.dependencies, path });
        } else if (file.startsWith('settings.gradle')) {
          const settings = parsed as GradleSettings;
          gradleRoots.add(folder);
          const build = buildAt(folder, 'gradle');
          build.refs.push(ref(path, settings.rootName?.line));
          if (settings.rootName) build.named ??= settings.rootName.value;
          for (const include of settings.includes) {
            const child = buildAt(joinFolder(folder, include.value), 'gradle');
            child.declared = true;
            child.refs.push(ref(path, include.line));
            build.declared = true;
          }
          if (settings.computed !== undefined) say(path, 'unresolved', because('includesComputed', settings.computed));
        } else {
          const gradle = parsed as GradleBuild;
          const build = buildAt(folder, 'gradle');
          build.refs.push(ref(path));
          for (const starter of gradle.starters) build.starters.push({ ...starter, path });
          gradleDeps.push({ folder, projects: gradle.projects });
          if (gradle.computed !== undefined) say(path, 'unresolved', because('dependenciesComputed', gradle.computed));
        }
      }
    }

    // Which sibling modules a build depends on, now that every build file has been read.
    for (const entry of gradleDeps) {
      let root = entry.folder;
      while (root !== '' && !gradleRoots.has(root)) root = folderOf(root);
      for (const project of entry.projects) builds.get(entry.folder)!.deps.add(joinFolder(gradleRoots.has(root) ? root : '', project));
    }
    for (const entry of pomDeps) {
      const build = builds.get(entry.folder)!;
      for (const artifact of entry.artifacts) {
        const folder = artifacts.get(artifact.value);
        if (typeof folder === 'string' && folder !== entry.folder) build.deps.add(folder);
        if (starterFamily(artifact.value)) build.starters.push({ ...artifact, path: entry.path });
      }
    }

    /* ---------------------------------------------------- build modules -- */

    const buildFacts = new Map<string, string>();
    for (const build of [...builds.values()].sort((a, b) => compare(a.folder, b.folder))) {
      if (!build.declared || build.refs.length === 0) continue;
      const first = build.refs[0]!.path;
      // Named for its folder. The one at the top has none: it is called what its build file calls
      // it, or what the person calls the source.
      const name = build.folder === '' ? (build.named === undefined ? null : sanitize.name(build.named)) ?? context.source.name : nameOf(first, baseName(build.folder));
      if (name === null) continue;
      const key = `build:${build.folder}`;
      buildFacts.set(build.folder, context.factId('module', key));
      let within: string | undefined;
      for (let above = folderOf(build.folder); build.folder !== '' && within === undefined; above = folderOf(above)) {
        within = builds.get(above)?.declared ? context.factId('module', `build:${above}`) : undefined;
        if (above === '') break;
      }
      facts.push({ kind: 'module', key, name, origin: 'found', ...(build.conditional ? { resolution: 'conditional' as const } : {}), ...(within === undefined ? {} : { within }), refs: build.refs.slice(0, 8), attrs: { project: WORD[build.kind] } });
    }

    /* -------------------------------------------------------- the types -- */

    const effs = new Map<Known, Effective[]>();
    const effOf = (known: Known): Effective[] => {
      let held = effs.get(known);
      if (!held) effs.set(known, (held = effective(index, known.source, known.type.qualified, known.type.annotations)));
      return held;
    };
    const memberEffs = (known: Known, annotations: readonly Annotation[]): Effective[] => (annotations.length === 0 ? [] : effective(index, known.source, known.type.qualified, annotations));
    const textIn = (entry: Effective, value: Value | undefined): Text => textOf(index, entry.at, entry.inside, value);
    const isType = (known: Known, name: string, key: string): boolean => isOneOf(index.refer(known.source, known.type.qualified, name), name, TYPES[key]!);

    /**
     * Work beyond reading, counted in steps and charged to the run as it goes, so the budget and
     * Cancel stop it as they stop a read. What is charged is what was done: never a clock.
     */
    let steps = 0;
    let charged = 0;
    const spend = (count = 1): void => void (steps += count);
    /** Charges what has been spent since the last time. `false` when the run has stopped: what follows is left undone, and said to be. */
    const afford = (): boolean => {
      const owed = Math.floor(steps / STEPS_PER_UNIT) - charged;
      if (owed <= 0) return !context.signal.aborted;
      charged += owed;
      return context.charge(owed);
    };

    /** Whether a type a declaration extends is one of Spring Data's own repository interfaces. */
    const isSpringData = (known: Known, parent: TypeRef): boolean => {
      const referred = index.refer(known.source, known.type.qualified, parent.name);
      const simple = simpleName(parent.name);
      return !referred.own && (referred.fqn !== undefined ? referred.fqn.startsWith('org.springframework.data.') && simple.endsWith('Repository') : SPRING_DATA.has(simple) && referred.wild.some((pkg) => pkg.startsWith('org.springframework.data')));
    };

    /** What a type is to this reader, or `undefined` when it is none of the parts it reports. */
    const partOf = (known: Known): Part | undefined => {
      const { type } = known;
      // An annotation is not a part, and an abstract class is never one: nothing is made of it.
      if (type.kind === 'annotation' || (type.kind === 'class' && type.modifiers.includes('abstract'))) return undefined;
      const mine = effOf(known);
      if (has(mine, 'Generated')) return undefined;
      // An application as Spring Boot was first written: auto-configuration switched on by a plain
      // configuration class. A library's shared configuration is written the same way, so this
      // one counts only where it has the `main` that starts it.
      const startsItself = !!has(mine, 'Configuration') && type.methods.some((method) => method.name === 'main' && method.modifiers.includes('static'));
      const part: Part = { known, effs: mine, isApplication: !!has(mine, 'SpringBootApplication') || ((!!has(mine, 'SpringBootConfiguration') || startsItself) && !!has(mine, 'EnableAutoConfiguration')) };
      if (has(mine, 'RestController')) part.controller = WORD.restController;
      else if (has(mine, 'Controller')) part.controller = WORD.controller;
      else for (const [key, word] of STEREOTYPES) if (!part.stereotype && has(mine, key)) part.stereotype = word;
      if (type.kind === 'interface') {
        const feign = has(mine, 'FeignClient');
        if (feign) part.feign = feign;
        else {
          const exchange = has(mine, 'HttpExchange') ?? (type.methods.some((method) => memberEffs(known, method.annotations).some((entry) => EXCHANGES.includes(entry.key))) ? true : undefined);
          if (exchange) part.exchange = exchange;
        }
        // An interface that extends one of Spring Data's, itself or through interfaces of the
        // project's own, is a repository, unless it says it is only a base for others. What it
        // holds is read only where it extends Spring Data's directly, and is never a type variable.
        if (!has(mine, 'NoRepositoryBean')) {
          for (const up of index.lineage(known)) {
            for (const parent of up.type.supers) {
              spend();
              if (!isSpringData(up, parent)) continue;
              part.repository ??= {};
              const held = parent.args[0];
              if (up === known && held !== undefined && !parent.deep && !type.typeParams.includes(held)) part.repository.entity ??= simpleName(held);
            }
          }
        }
        if (part.repository) part.stereotype = WORD.repository;
      }
      return part.isApplication || part.controller || part.stereotype || part.feign || part.exchange || part.repository ? part : undefined;
    };

    const parts = new Map<Known, Part | undefined>();
    const partFor = (known: Known): Part | undefined => {
      if (!parts.has(known)) parts.set(known, partOf(known));
      return parts.get(known);
    };
    // Not every Java file was read (the run stopped, or there are more than are read in one run):
    // what was read is said to be read in part, so nothing is concluded from what is not here.
    let partial = stopped || selectSpring(context.listing.paths).length > context.files.length;
    const everyType = [...index.all].sort((a, b) => compare(a.source.path, b.source.path) || a.type.line - b.type.line);
    spend(everyType.length);

    // What the listing alone says of each module: sources in a language this reader does not
    // read, and migrations by where they sit. Names only: none of these files is opened.
    const otherLanguage = new Set<string>();
    const flyway = new Set<string>();
    const liquibase = new Set<string>();
    for (const listed of context.listing.paths) {
      // A module's own files: under the `src/main` that follows its first `src`, as `classify` has it.
      const at = listed.startsWith('src/') ? 0 : listed.indexOf('/src/') + 1;
      if ((at === 0 && !listed.startsWith('src/')) || !listed.startsWith('src/main/', at)) continue;
      const module = at === 0 ? '' : listed.slice(0, at - 1);
      const tail = listed.slice(at + 'src/main/'.length);
      if (tail.startsWith('resources/db/migration/')) flyway.add(module);
      else if (tail.startsWith('resources/db/changelog/')) liquibase.add(module);
      else if (OTHER_LANGUAGE.test(tail)) otherLanguage.add(module);
    }
    spend(context.listing.paths.length);

    /* ------------------------------------------------------ applications -- */

    /** The configuration of each module as one table: what a key is set to, and whether that is settled. */
    const tables = new Map<string, ConfigTable>();
    const tableFor = (module: string): ConfigTable => {
      let table = tables.get(module);
      if (!table) tables.set(module, (table = configTable(configs.get(module) ?? [])));
      return table;
    };
    /** The sentence for a setting that is not settled, by why it is not: `Not Set`, `Default`, `Depends`, `Unkept`. */
    const causeWord = (resolved: { cause: 'unset' | 'unkept' | 'depends'; fallback?: string }): string => (resolved.cause === 'unset' ? (resolved.fallback === undefined ? 'NotSet' : 'Default') : resolved.cause === 'depends' ? 'Depends' : 'Unkept');

    const apps: App[] = [];
    let applications = 0;
    for (const known of everyType) {
      const part = partFor(known);
      if (!part?.isApplication) continue;
      const { path } = known.source;
      applications += 1;
      if (applications > MAX_APPLICATIONS) {
        // More applications than are read in one run: said of the file, and nothing is made of the rest.
        say(path, 'unresolved', because('applicationsCapped', MAX_APPLICATIONS));
        continue;
      }
      const module = known.source.module;
      // Its reach: the packages it says it scans, or its own.
      const bases: string[] = [];
      const scan = (entry: Effective | undefined, packages: readonly string[], classes: readonly string[]): void => {
        if (!entry) return;
        for (const key of packages) {
          for (const value of listOf(entry.annotation.args.get(key))) {
            const read = textIn(entry, value);
            if (read && 'text' in read && PACKAGE.test(read.text)) bases.push(read.text);
            else lost(path);
          }
        }
        for (const key of classes) {
          for (const value of listOf(entry.annotation.args.get(key))) {
            const referred = value.is === 'class' ? index.refer(entry.at, entry.inside, value.name) : undefined;
            const fqn = referred?.own ? `${referred.own.source.file.package}.` : referred?.fqn;
            if (fqn && fqn.includes('.')) bases.push(fqn.slice(0, fqn.lastIndexOf('.')));
            else lost(path);
          }
        }
      };
      scan(has(part.effs, 'SpringBootApplication'), ['scanBasePackages'], ['scanBasePackageClasses']);
      scan(has(part.effs, 'ComponentScan'), ['value', 'basePackages'], ['basePackageClasses']);
      if (bases.length === 0) bases.push(known.source.file.package);
      const modules = new Set([module]);
      for (const reached of modules) for (const dep of builds.get(reached)?.deps ?? []) if (modules.size < 256) modules.add(dep);

      const table = tableFor(module);
      const key = `app:${module}:${known.fqn}`;
      // Its name: what `spring.application.name` is settled to, else its build module's, else its
      // class's. A name set to a setting that is not settled is that setting's key, and says so:
      // never the module's name, as if nothing were set.
      //
      // Configuration imported from elsewhere (a config server) could set any key another way, the
      // name included. The name its own default configuration writes is still what it is called:
      // it is the name it asks that server for its configuration by. Without this, every
      // application behind a config server was called "spring.application.name". The sentence
      // says what could still change it.
      //
      // Under Spring Cloud's bootstrap the name is often written in `bootstrap.yml` and nowhere
      // else. It is the same name, so it is read from there when the application's own files set
      // none: moving it from one file to the other is then not read as the application renamed.
      const NAME = 'spring.application.name';
      const configured = table.lookup(NAME) ?? configTable(bootstraps.get(module) ?? []).lookup(NAME);
      const settledName: Resolved = !configured
        ? null
        : configured.status === 'set'
          ? resolvePlaceholders(configured.value, table)
          : configured.status === 'depends' && configured.written !== undefined
            ? resolvePlaceholders(configured.written, table)
            : { unresolved: NAME, cause: configured.status };
      const importing = configured?.status === 'depends' && configured.written !== undefined;
      const literal = settledName && 'text' in settledName ? sanitize.name(settledName.text) : null;
      const open = configured && literal === null ? (settledName && 'unresolved' in settledName ? settledName : { unresolved: NAME, cause: 'unkept' as const }) : undefined;
      const openKey = open ? (sanitize.key(open.unresolved) ?? sanitize.key(NAME)) : null;
      const build = builds.get(module);
      const moduleName = build ? (build.named ?? (module === '' ? undefined : baseName(module))) : undefined;
      const fromModule = !configured && moduleName !== undefined ? sanitize.name(moduleName) : null;
      const name = literal ?? openKey ?? fromModule ?? nameOf(path, known.type.name);
      if (name === null) continue;
      const base = sanitize.name(bases[0]!);
      const fallback = open?.fallback === undefined ? null : sanitize.name(open.fallback);
      facts.push({
        kind: 'application',
        key,
        name,
        // The application is in the source either way: only where its name comes from differs, and the sentence says where.
        origin: 'found',
        ...(literal === null && openKey !== null ? { resolution: 'unresolved' as const } : {}),
        // Named for its build module, it was read from the build file too: one that could not be read to its end then leaves the name not compared, never changed.
        refs: [ref(path, known.type.line, known.type.name), ...(configured ? [ref(configured.path, configured.line, NAME)] : []), ...(name === fromModule && build?.refs[0] ? [build.refs[0]] : [])],
        attrs: { ...(base ? { basePackage: base } : {}), ...(bases.length > 1 ? { packages: bases.length } : {}), ...(modules.size > 1 ? { buildModules: modules.size } : {}), ...(fallback ? { default: fallback } : {}) },
        why: literal !== null ? because(importing ? 'namedByConfigImporting' : 'namedByConfig') : open && openKey !== null ? because(`destination${causeWord(open)}`, openKey) : fromModule !== null ? because('namedByModule') : because('namedByClass'),
      });
      const id = context.factId('application', key);
      const built = buildFacts.get(module);
      if (built) links.push({ kind: 'contains', from: built, to: id, origin: 'found', refs: [ref(path, known.type.line, known.type.name)] });
      apps.push({ known, key, id, bases: [...new Set(bases)], modules, table, packages: new Map() });
    }
    /* ------------------------------------------------------ what it holds -- */

    /**
     * The brokers an application is set against, for one way of sending: its Kafka bootstrap
     * servers, its RabbitMQ host. Known only when the files settle it. Two applications that name
     * one topic name one channel only when both are known to be set against the same brokers.
     */
    const brokers = new Map<string, Broker | null>();
    const brokerOf = (app: App, word: string): Broker | null => {
      const family = word === 'kafka' ? 'kafka' : word.startsWith('rabbit') ? 'rabbit' : undefined;
      if (!family) return null;
      const memo = `${app.key}\u0000${family}`;
      const held = brokers.get(memo);
      if (held !== undefined) return held;
      const set: Broker['set'] = [];
      /** What a setting is settled to: `undefined` when the files do not set it, `null` when they do and it is not settled. */
      const settledTo = (key: string): string | null | undefined => {
        const found = app.table.lookup(key);
        if (!found) return undefined;
        const resolved = found.status === 'set' ? resolvePlaceholders(found.value, app.table) : null;
        if (resolved && 'text' in resolved) {
          set.push({ key, path: found.path, line: found.line });
          return resolved.text;
        }
        return null;
      };
      const hostsOf = (list: string): Broker | null => {
        const hosts = list.split(',').slice(0, 16).map((entry) => sanitize.host(entry.trim()));
        const ids: string[] = [];
        for (const host of hosts) {
          if (host === null) return null;
          ids.push(`${host.host}:${host.port ?? ''}`);
        }
        const first = [...hosts].sort((a, b) => compare(a!.host, b!.host))[0];
        return first ? { id: [...new Set(ids)].sort().join(','), host: first.host, hosts: new Set(ids).size, set } : null;
      };
      let found: Broker | null = null;
      if (family === 'kafka') {
        const servers = settledTo('spring.kafka.bootstrap-servers');
        if (servers) found = hostsOf(servers);
        // Each role may be set against brokers of its own: a producer, a consumer, a stream, the
        // admin client, a binder. Set to anything but the same hosts, which brokers a channel is
        // on is not one answer, and none is given.
        for (const role of ['spring.kafka.producer.bootstrap-servers', 'spring.kafka.consumer.bootstrap-servers', 'spring.kafka.streams.bootstrap-servers', 'spring.kafka.admin.bootstrap-servers', 'spring.cloud.stream.kafka.binder.brokers']) {
          if (!found || app.table.lookup(role) === undefined) continue;
          const own = settledTo(role);
          const theirs = own ? hostsOf(own) : null;
          if (!theirs || theirs.id !== found.id) found = null;
        }
      } else {
        const addresses = settledTo('spring.rabbitmq.addresses');
        const host = addresses ? undefined : settledTo('spring.rabbitmq.host');
        const port = addresses ? undefined : settledTo('spring.rabbitmq.port');
        if (addresses) found = hostsOf(addresses);
        else if (addresses === undefined && host && port !== null) found = hostsOf(port ? `${host}:${port}` : host);
        // The virtual host is part of which brokers they are: the same hosts with another one are
        // other queues. Unset, it is `/`, and that is settled only when nothing could set it.
        const vhost = app.table.lookup('spring.rabbitmq.virtual-host');
        const settledVhost = vhost === undefined ? (app.table.imports ? null : '/') : settledTo('spring.rabbitmq.virtual-host');
        const kept = settledVhost === '/' ? '/' : settledVhost ? sanitize.channel(settledVhost) : null;
        found = found && kept !== null ? { ...found, id: `${found.id}/${kept}` } : null;
      }
      brokers.set(memo, found);
      return found;
    };

    // Which sets of brokers more than one application is set against: only there can two
    // applications name one channel.
    const sharedBrokers = new Map<string, number>();
    for (const app of apps) {
      for (const family of ['kafka', 'rabbit']) {
        const broker = brokerOf(app, family);
        if (broker) sharedBrokers.set(`${family}\u0000${broker.id}`, (sharedBrokers.get(`${family}\u0000${broker.id}`) ?? 0) + 1);
      }
    }
    /** The brokers a channel named this way is on, when another application is set against the same ones. */
    const sharedBroker = (app: App, word: string): Broker | null => {
      const broker = brokerOf(app, word);
      return broker && (sharedBrokers.get(`${word === 'kafka' ? 'kafka' : 'rabbit'}\u0000${broker.id}`) ?? 0) > 1 ? broker : null;
    };

    // The brokers each application is set against, when its files settle them: one fact for one set
    // of hosts, whoever is set against it, named for the first of them. What tells one set from
    // another is the set itself, so its fact is the same for the same hosts in any source: that is
    // all a reading across sources compares (`discovery/across.ts`), and only when both are settled.
    for (const app of apps) {
      for (const family of ['kafka', 'rabbit'] as const) {
        const broker = brokerOf(app, family);
        const first = broker?.set[0];
        const setting = first ? sanitize.key(first.key) : null;
        if (!broker || !first || setting === null) continue;
        const key = `broker:${family}:${broker.id}`;
        // Where the application is declared, and where its configuration sets the brokers: what
        // it says rests on both, so a read that did not reach the one says nothing of the other.
        const at = [ref(app.known.source.path, app.known.type.line, app.known.type.name), ...broker.set.map((entry) => ref(entry.path, entry.line, entry.key))];
        facts.push({
          kind: 'broker',
          key,
          name: broker.host,
          origin: 'found',
          refs: at,
          // Whether every one of its hosts names one machine whoever reads it (`hostIsKey`): only
          // then can a reading across sources say two sources are set against the same brokers.
          attrs: { via: WORD[family], technology: family === 'kafka' ? TECHNOLOGY.kafka : TECHNOLOGY.rabbit, ...(broker.hosts > 1 ? { hosts: broker.hosts } : {}), hostsAreKeys: broker.id.split(',').every((entry) => hostIsKey(entry.slice(0, entry.lastIndexOf(':')))) },
          why: because('storeFromSetting', setting),
        });
        links.push({ kind: 'depends', from: app.id, to: context.factId('broker', key), origin: 'inferred', refs: at, why: because('setAgainst', setting) });
      }
    }

    /**
     * The channel a producer or a consumer names. One fact for one name on one set of brokers,
     * whoever names it, when more than one application is known to be set against those brokers;
     * otherwise one fact for the application that names it, within it. A name that is not settled is a channel under the key it would come from,
     * always the application's own. `open` when there is no channel to say: with the sentence why.
     */
    const channel = (app: App, way: Way, read: Settled, at: FoundRef): { id: string; resolution: Resolution } | { open: Said } => {
      if (read.said === null) {
        const made = read.inCode === undefined ? null : sanitize.key(read.inCode);
        return { open: made === null ? because('destinationComputed') : because('destinationInCode', made) };
      }
      const broker = sharedBroker(app, way.word);
      const attrs = { via: way.via, ...(way.exchange ? { exchange: true } : {}) };
      let { said, cause } = read;
      if ('text' in said) {
        const name = sanitize.channel(said.text);
        if (name !== null) {
          const key = `channel:${way.word}:${broker ? `@${broker.id}` : app.key}:${name}`;
          const fromKey = read.from === undefined ? null : sanitize.key(read.from);
          facts.push({ kind: 'channel', key, name, origin: 'found', ...(broker ? {} : { within: app.id }), refs: [at, ...(read.set ? [read.set] : [])], attrs: { ...attrs, ...(broker ? { broker: broker.host } : {}) }, ...(fromKey === null ? {} : { why: because('destinationFromConfig', fromKey) }) });
          return { id: context.factId('channel', key), resolution: 'resolved' };
        }
        // Not a name that is kept. Written in the source, it is one name not kept; set by a setting, the setting is set and its value is not kept.
        if (read.from === undefined) {
          lost(at.path);
          return { open: because('destinationRefused') };
        }
        said = { unresolved: read.from };
        cause = 'unkept';
      }
      const name = sanitize.key(said.unresolved);
      if (name === null) {
        lost(at.path);
        return { open: because('destinationRefused') };
      }
      const key = `channel:${way.word}:${app.key}:?${name}`;
      const fallback = cause === 'default' && read.fallback !== undefined ? sanitize.channel(read.fallback) : null;
      facts.push({ kind: 'channel', key, name, origin: 'found', resolution: 'unresolved', within: app.id, refs: [at], attrs: { ...attrs, ...(fallback ? { default: fallback } : {}) }, why: because(`destination${SUFFIX[cause ?? 'constant']}`, name) });
      return { id: context.factId('channel', key), resolution: 'unresolved' };
    };

    /** The names a method's body declares for itself, looked up once a method. */
    const localNames = new WeakMap<JavaMethod, Set<string>>();
    const localsOf = (method: JavaMethod): Set<string> => {
      let held = localNames.get(method);
      if (!held) localNames.set(method, (held = new Set(method.locals)));
      return held;
    };
    /**
     * The fields of a type a constructor sets from a parameter that carries `@Value`: `exact` when
     * it is `this.field = parameter;` and nothing else, so the field is the setting; otherwise the
     * field is something code made of the setting. Worked out once a type.
     */
    const injectedFields = new Map<Known, Map<string, { by: Effective; exact: boolean }>>();
    const injectedOf = (known: Known): Map<string, { by: Effective; exact: boolean }> => {
      let held = injectedFields.get(known);
      if (held) return held;
      injectedFields.set(known, (held = new Map()));
      for (const method of known.type.methods) {
        if (method.returns !== undefined || method.name !== known.type.name) continue;
        spend(method.params.length + method.assigns.length);
        const injected = new Map<string, Effective>();
        for (const param of method.params) {
          const by = has(memberEffs(known, param.annotations), 'Value');
          if (by) injected.set(param.name, by);
        }
        if (injected.size === 0) continue;
        for (const assign of method.assigns) {
          const by = injected.get(assign.from);
          const was = held.get(assign.field);
          if (by && !was) held.set(assign.field, { by, exact: true });
          else if (!by && injected.has(assign.field)) held.set(assign.field, { by: injected.get(assign.field)!, exact: false });
        }
      }
      return held;
    };

    const packageInfos = sources.filter((source) => baseName(source.path) === 'package-info.java');
    /** The budget ran out, or the run was stopped, while things were being worked out. */
    let stoppedInside = false;

    for (const app of apps) {
      if (!afford()) {
        stoppedInside = true;
        break;
      }
      const inBases = (pkg: string): boolean => app.bases.some((base) => base === '' || pkg === base || pkg.startsWith(`${base}.`));
      // Its reach: the packages under its base packages, in the modules it is built with. Only those are looked at.
      const reached = new Set<Known>();
      const gather = (): void => {
        for (const module of app.modules) {
          for (const [pkg, held] of index.packagesOf(module)) {
            spend();
            if (inBases(pkg)) for (const known of held) reached.add(known);
          }
        }
      };
      gather();
      // What a reached configuration imports, or scans for, is within reach too. Followed twice, and no further.
      for (let round = 0; round < 2; round += 1) {
        const more: string[] = [];
        for (const known of [...reached]) {
          spend();
          const part = partFor(known);
          if (!part || (!part.isApplication && part.stereotype !== WORD.configuration)) continue;
          for (const value of listOf(has(part.effs, 'Import')?.annotation.args.get('value'))) {
            const imported = value.is === 'class' ? index.refer(known.source, known.type.qualified, value.name).own : undefined;
            if (imported) reached.add(imported);
          }
          const scan = part.isApplication ? undefined : has(part.effs, 'ComponentScan');
          for (const key of ['value', 'basePackages']) {
            for (const value of listOf(scan?.annotation.args.get(key))) {
              const read = textIn(scan!, value);
              if (read && 'text' in read && PACKAGE.test(read.text) && !app.bases.includes(read.text)) more.push(read.text);
            }
          }
        }
        if (more.length === 0) continue;
        app.bases.push(...more);
        gather();
      }
      const types = [...reached].sort((a, b) => compare(a.source.path, b.source.path) || a.type.line - b.type.line);
      spend(types.length);
      const found = types.map(partFor).filter((part): part is Part => part !== undefined && !part.isApplication);
      // Whether everything that could declare a candidate was read: no Java file in reach left
      // unread or read in part, and no source in a language this reader does not read beside it.
      const allRead = (): boolean => !partial && !stoppedInside && !unread.some((file) => app.modules.has(file.module) && inBases(file.package)) && ![...app.modules].some((module) => otherLanguage.has(module));

      // How it is organised: declared modules (Spring Modulith), else the packages directly under a
      // base package that hold a declared part. One level, by convention, and said to be one.
      const declared = new Map<string, Source>();
      for (const source of packageInfos) {
        if (!app.modules.has(source.module)) continue;
        const pkg = source.file.package;
        const marks = effective(index, source, undefined, source.file.packageAnnotations);
        if (has(marks, 'ApplicationModule') && app.bases.some((base) => base !== pkg && (base === '' || pkg.startsWith(`${base}.`)))) declared.set(pkg, source);
      }
      const direct = (pkg: string): string | undefined => {
        const base = app.bases.filter((entry) => entry === '' || pkg.startsWith(`${entry}.`)).sort((a, b) => b.length - a.length)[0];
        if (base === undefined || pkg === base) return undefined;
        const rest = base === '' ? pkg : pkg.slice(base.length + 1);
        return (base === '' ? '' : `${base}.`) + rest.split('.')[0]!;
      };
      const conventional = new Map<string, Part>();
      for (const part of found) {
        const pkg = direct(part.known.source.file.package);
        if (pkg !== undefined && !declared.has(pkg) && !conventional.has(pkg)) conventional.set(pkg, part);
      }
      const moduleKey = (pkg: string): string => `${app.key}/package:${pkg}`;
      const withinPackage = (pkg: string, self = false): string => {
        for (let above = self ? pkg : pkg.includes('.') ? pkg.slice(0, pkg.lastIndexOf('.')) : ''; above !== ''; above = above.includes('.') ? above.slice(0, above.lastIndexOf('.')) : '') {
          const id = app.packages.get(above);
          if (id) return id;
        }
        return app.id;
      };
      for (const pkg of [...declared.keys(), ...conventional.keys()].sort()) {
        const source = declared.get(pkg);
        const path = source ? source.path : conventional.get(pkg)!.known.source.path;
        const name = nameOf(path, simpleName(pkg));
        if (name === null) continue;
        const explicit = source ? has(effective(index, source, undefined, source.file.packageAnnotations), 'ApplicationModule') : undefined;
        facts.push({
          kind: 'module',
          key: moduleKey(pkg),
          name,
          origin: source ? 'found' : 'inferred',
          within: withinPackage(pkg),
          refs: [source ? ref(path, explicit?.annotation.line ?? source.file.packageLine, pkg) : ref(path, conventional.get(pkg)!.known.source.file.packageLine, pkg)],
          ...(source ? {} : { why: because('packageModule') }),
        });
        app.packages.set(pkg, context.factId('module', moduleKey(pkg)));
      }
      const withinOf = (known: Known): string => withinPackage(known.source.file.package, true);

      /** What this application publishes to and consumes from, for the link from the application itself. */
      const flows = new Map<string, { kind: 'publishes' | 'consumes'; to: string; resolution: Resolution; refs: FoundRef[] }>();
      const flow = (kind: 'publishes' | 'consumes', to: { id: string; resolution: Resolution }, at: FoundRef): void => {
        const held = flows.get(`${kind} ${to.id}`);
        if (held) held.refs.push(at);
        else flows.set(`${kind} ${to.id}`, { kind, to: to.id, resolution: to.resolution, refs: [at] });
      };
      /**
       * A string that may hold `${placeholders}`, read against this application's configuration. A
       * placeholder is resolved only when the files settle it; otherwise the string is open under
       * that key, with why. A default written after the key is handed on beside it, never taken.
       */
      const settled = (said: Text): Settled => {
        if (said === null) return { said };
        if ('unresolved' in said) return { said, cause: 'constant' };
        const resolved = resolvePlaceholders(said.text, app.table);
        if (resolved === null) return { said: null };
        if ('unresolved' in resolved) return { said: { unresolved: resolved.unresolved }, cause: resolved.cause === 'unset' && resolved.fallback !== undefined ? 'default' : resolved.cause, ...optional('fallback', resolved.fallback) };
        const single = said.text.startsWith('${') && said.text.indexOf('}') === said.text.length - 1 ? said.text.slice(2, -1).split(':')[0]!.trim() : undefined;
        return { said: { text: resolved.text }, ...optional('from', single), ...(resolved.path === undefined ? {} : { set: ref(resolved.path, resolved.line, single) }) };
      };
      /** The paths a mapping names, each as text or as what it could not be read past. One empty path when it names none. */
      const pathsOf = (entry: Effective, path: string): MappedPath[] => {
        if (entry.aliased) return [{ unresolved: '', cause: 'aliased' }];
        const values = listOf(entry.annotation.args.get('value') ?? entry.annotation.args.get('path'));
        if (values.length === 0) return [{ text: '' }];
        const out: MappedPath[] = [];
        for (const value of values.slice(0, 16)) {
          const read = settled(textIn(entry, value));
          if (read.said === null) lost(path);
          else if ('unresolved' in read.said) out.push({ unresolved: read.said.unresolved, cause: read.cause ?? 'constant', ...optional('fallback', read.fallback) });
          else out.push({ text: read.said.text, ...optional('from', read.from) });
        }
        return out;
      };
      /** An address as a host, when the source or the configuration settles it to one. */
      const address = (path: string, read: Settled): Address | null => {
        if (read.said === null) {
          const made = read.inCode === undefined ? null : sanitize.key(read.inCode);
          return made === null ? null : { resolution: 'unresolved', why: because('addressInCode', made) };
        }
        let { said, cause } = read;
        if ('text' in said) {
          const host = sanitize.urlHost(said.text) ?? sanitize.host(said.text);
          if (host !== null) {
            const from = read.from === undefined ? null : sanitize.key(read.from);
            return { host: host.host, ...(host.port === undefined ? {} : { port: host.port }), resolution: 'resolved', ...(from === null ? {} : { why: because('addressFromConfig', from) }), ...(read.set ? { read: read.set } : {}) };
          }
          if (read.from === undefined) return lost(path);
          said = { unresolved: read.from };
          cause = 'unkept';
        }
        const key = sanitize.key(said.unresolved);
        if (key === null) return lost(path);
        const fallback = cause === 'default' && read.fallback !== undefined ? (sanitize.urlHost(read.fallback) ?? sanitize.host(read.fallback)) : null;
        return { resolution: 'unresolved', why: because(`address${SUFFIX[cause ?? 'constant']}`, key), ...(fallback ? { fallback: fallback.host } : {}) };
      };

      /** The beans this application declares, by the type each is and by the type it is known as outside the files read. */
      const byType = new Map<Known, Bean[]>();
      const byName = new Map<string, Bean[]>();
      const register = (bean: Bean, external?: string): void => {
        if (bean.known) {
          for (const up of index.lineage(bean.known)) {
            spend();
            const held = byType.get(up);
            if (held) held.push(bean);
            else byType.set(up, [bean]);
          }
        } else if (external !== undefined) {
          const held = byName.get(external);
          if (held) held.push(bean);
          else byName.set(external, [bean]);
        }
      };
      /** Its declared clients, and the addresses a bean method sets for one. */
      const clients = new Map<Known, Client>();
      const factoryAddress = new Map<Known, Address>();
      /** Where each bean asks for others: the fact it is, and its injection points. */
      const asking: { id: string; known: Known; points: Point[] }[] = [];
      const publishers: { id: string; event: Known }[] = [];
      const listeners: { id: string; event: Known; at: FoundRef }[] = [];

      const conditionOf = (entries: readonly Effective[]): Record<string, Kept> | undefined => {
        const profile = has(entries, 'Profile');
        const condition = has(entries, 'Conditional');
        if (!profile && !condition) return undefined;
        const attrs: Record<string, Kept> = {};
        const first = profile ? textIn(profile, listOf(profile.annotation.args.get('value'))[0]) : null;
        if (first && 'text' in first) {
          const negated = first.text.startsWith('!');
          const name = sanitize.name(negated ? first.text.slice(1) : first.text);
          if (name) attrs[negated ? 'notProfile' : 'profile'] = name;
        }
        if (condition) {
          const word = sanitize.name(simpleName(condition.annotation.name));
          if (word) attrs.condition = word;
          const args = condition.annotation.args;
          const property = textIn(condition, listOf(args.get('name') ?? args.get('value'))[0]);
          const prefix = textIn(condition, args.get('prefix'));
          if (simpleName(condition.annotation.name) === 'ConditionalOnProperty' && property && 'text' in property) {
            const key = sanitize.name(prefix && 'text' in prefix ? `${prefix.text}.${property.text}` : property.text);
            if (key) attrs.property = key;
          }
        }
        return attrs;
      };
      const qualifierOf = (known: Known, annotations: readonly Annotation[]): string | undefined => {
        const qualifier = has(memberEffs(known, annotations), 'Qualifier');
        const read = qualifier ? textIn(qualifier, qualifier.annotation.args.get('value')) : null;
        return read && 'text' in read ? read.text : undefined;
      };
      const pointsOf = (known: Known): Point[] => {
        const { type } = known;
        const points: Point[] = [];
        const autowired = (annotations: readonly Annotation[]): boolean => memberEffs(known, annotations).some((entry) => entry.key === 'Autowired' || entry.key === 'Inject');
        const params = (method: JavaMethod): void => {
          for (const param of method.params) points.push({ type: param.type, name: param.name, line: method.line, ...optional('qualifier', qualifierOf(known, param.annotations)) });
        };
        const constructors = type.methods.filter((method) => method.returns === undefined && method.name === type.name);
        const chosen = constructors.length === 1 ? constructors[0] : constructors.find((method) => autowired(method.annotations));
        if (chosen) params(chosen);
        else if (constructors.length === 0 && type.kind === 'class') {
          // Lombok writes the constructor: over the final fields that are not set, or over every field.
          const mine = effOf(known);
          const every = !!has(mine, 'AllArgsConstructor');
          if (every || has(mine, 'RequiredArgsConstructor')) {
            for (const field of type.fields) {
              if (field.modifiers.includes('static') || (field.initialized && field.modifiers.includes('final')) || (!every && (!field.modifiers.includes('final') || field.initialized))) continue;
              points.push({ type: field.type, name: field.name, line: field.line });
            }
          }
        }
        if (type.kind === 'record' && constructors.length === 0) for (const field of type.fields) points.push({ type: field.type, name: field.name, line: field.line });
        for (const field of type.fields) if (autowired(field.annotations)) points.push({ type: field.type, name: field.name, line: field.line, ...optional('qualifier', qualifierOf(known, field.annotations)) });
        for (const method of type.methods) if (method.returns !== undefined && autowired(method.annotations)) params(method);
        spend(points.length + constructors.length);
        return points;
      };

      /** The declared type of a name inside a method: a parameter of it, or a field of its class. A local of the same name hides both. */
      const typeOfName = (known: Known, method: JavaMethod, name: string): TypeRef | undefined => {
        const param = method.params.find((entry) => entry.name === name);
        if (param) return param.type;
        return localsOf(method).has(name) ? undefined : index.field(known.type, name)?.type;
      };
      /**
       * What a call's argument says. A name is what it is where it is used: a parameter or a local
       * of the method is only that, whatever field or constant shares its name; a field is its own
       * `@Value`, or the `@Value` of the constructor parameter it is set from, unchanged; and only
       * then a constant. Anything else is worked out when it runs.
       */
      const argument = (known: Known, method: JavaMethod, value: Value | undefined): Settled => {
        if (value?.is !== 'name') return settled(textOf(index, known.source, known.type.qualified, value));
        const own = value.name.startsWith('this.') && !value.name.includes('.', 5);
        const name = own ? value.name.slice(5) : value.name;
        if (name.includes('.')) return settled(textOf(index, known.source, known.type.qualified, value));
        const valueOf = (annotations: readonly Annotation[]): Settled | undefined => {
          const injected = has(memberEffs(known, annotations), 'Value');
          return injected ? settled(textIn(injected, injected.annotation.args.get('value'))) : undefined;
        };
        if (!own) {
          const param = method.params.find((entry) => entry.name === name);
          if (param) return valueOf(param.annotations) ?? { said: null };
          if (localsOf(method).has(name)) return { said: null };
        }
        const field = index.field(known.type, name);
        if (field) {
          const direct = valueOf(field.annotations);
          if (direct) return direct;
          const set = injectedOf(known).get(name);
          if (set) {
            const written = textIn(set.by, set.by.annotation.args.get('value'));
            if (set.exact) return settled(written);
            // Made in code from a setting: the setting is named, and what was made of it is not known.
            const key = written && 'text' in written ? written.text.match(/^\$\{([A-Za-z_][A-Za-z0-9_.-]{0,199})[:}]/)?.[1] : undefined;
            return { said: null, ...optional('inCode', key) };
          }
          // Not a constant: whatever it holds is put there when the application runs.
          if (known.type.kind !== 'interface' && !(field.modifiers.includes('static') && field.modifiers.includes('final'))) return { said: null };
        }
        const read = textOf(index, known.source, known.type.qualified, { is: 'name', name });
        // Not a field here, and not found as a constant: a name in capitals is one this reader could not read; any other is not a constant.
        return read !== null && 'unresolved' in read && !/^[A-Z][A-Z0-9_]*$/.test(name) ? { said: null } : settled(read);
      };

      for (const known of types) {
        if (!afford()) {
          stoppedInside = true;
          break;
        }
        const part = partFor(known);
        const { type } = known;
        const { path } = known.source;
        spend(1 + type.methods.length);
        if (type.kind === 'annotation' || has(effOf(known), 'Generated')) continue;
        const typeKey = `${app.key}/type:${known.fqn}`;
        const within = withinOf(known);
        const at = ref(path, type.line, type.name);
        const condition = part ? conditionOf(part.effs) : undefined;
        const transactional = !!part && (!!has(part.effs, 'Transactional') || type.methods.some((method) => has(memberEffs(known, method.annotations), 'Transactional')));
        const stereotypeName = (): string => {
          const named = part ? ['Service', 'Component', 'Repository', 'Controller', 'RestController', 'Configuration'].map((key) => has(part.effs, key)).find((entry) => entry?.direct && entry.annotation.args.has('value')) : undefined;
          const read = named ? textIn(named, named.annotation.args.get('value')) : null;
          return read && 'text' in read && read.text !== '' ? read.text : decapitalized(type.name);
        };
        const beanOf = (id: string): Bean => ({ id, name: stereotypeName(), primary: !!part && !!has(part.effs, 'Primary'), qualifiers: [qualifierOf(known, type.annotations)].filter((entry): entry is string => entry !== undefined), conditional: condition !== undefined, known });

        /* ---- where requests come in ---- */
        if (part?.controller) {
          const name = nameOf(path, type.name);
          if (name !== null) {
            const key = typeKey;
            const id = context.factId('entry-point', key);
            facts.push({ kind: 'entry-point', key, name, origin: 'found', ...(condition ? { resolution: 'conditional' as const } : {}), within, refs: [at], attrs: { stereotype: part.controller, ...(transactional ? { transactional: true } : {}), ...condition } });
            register(beanOf(id));
            asking.push({ id, known, points: pointsOf(known) });
            // Mappings: its own, and those of the interfaces it implements whose methods it does not map itself.
            const interfaces = index.lineage(known).slice(1, 9);
            const classLevel = [known, ...interfaces].map((holder) => [holder, effOf(holder).filter((entry) => entry.key === 'RequestMapping')] as const).find(([, mappings]) => mappings.length > 0);
            const prefixes: MappedPath[] = classLevel ? classLevel[1].flatMap((entry) => pathsOf(entry, path)) : [{ text: '' }];
            const mapped = new Set<string>();
            for (const holder of [known, ...interfaces]) {
              for (const method of holder.type.methods) {
                spend();
                const mappings = memberEffs(holder, method.annotations).filter((entry) => entry.key === 'RequestMapping' || Object.hasOwn(MAPPINGS, entry.key));
                if (mappings.length === 0 || (holder !== known && mapped.has(method.name))) continue;
                if (holder === known) mapped.add(method.name);
                const symbol = `${type.name}#${method.name}`;
                let made = 0;
                for (const mapping of mappings) {
                  const methods = Object.hasOwn(MAPPINGS, mapping.key)
                    ? [MAPPINGS[mapping.key]!]
                    : listOf(mapping.annotation.args.get('method'))
                        .map((value) => (value.is === 'name' ? simpleName(value.name) : ''))
                        .filter((verb) => REQUEST_METHODS.has(verb));
                  for (const prefix of prefixes) {
                    for (const suffix of pathsOf(mapping, holder.source.path)) {
                      for (const verb of methods.length > 0 ? methods : ['ANY']) {
                        if ((made += 1) > 64) break;
                        const where = ref(holder.source.path, method.line, symbol);
                        let open: Extract<MappedPath, { unresolved: string }> | undefined = 'unresolved' in prefix ? prefix : 'unresolved' in suffix ? suffix : undefined;
                        if ('text' in prefix && 'text' in suffix) {
                          const endpoint = sanitize.endpoint(verb, joinPaths(prefix.text, suffix.text));
                          if (endpoint !== null) {
                            facts.push({ kind: 'entry-point', key: `${key}/${endpoint}`, name: endpoint, origin: 'found', within: id, refs: [where] });
                            continue;
                          }
                          // Not a path that is kept. Set by a setting, the setting is set and its value is not kept.
                          const from = suffix.from ?? prefix.from;
                          if (from === undefined) {
                            lost(holder.source.path);
                            continue;
                          }
                          open = { unresolved: from, cause: 'unkept' };
                        }
                        // A path that is not in the source as a string: named by what it would come from.
                        if (!open) continue;
                        const unresolved = open.cause === 'aliased' ? sanitize.key(`${type.name}.${method.name}`) : sanitize.key(open.unresolved);
                        const fallback = open.cause === 'default' && open.fallback !== undefined ? sanitize.pathTemplate(open.fallback) : null;
                        if (unresolved === null) lost(holder.source.path);
                        else facts.push({ kind: 'entry-point', key: `${key}/?${method.name}:${unresolved}`, name: unresolved, origin: 'found', resolution: 'unresolved', within: id, refs: [where], ...(fallback ? { attrs: { default: fallback } } : {}), why: open.cause === 'aliased' ? because('pathAliased') : because(`path${SUFFIX[open.cause === 'inCode' ? 'constant' : open.cause]}`, unresolved) });
                      }
                    }
                  }
                }
              }
            }
          }
        }

        /* ---- what it talks to: declared clients ---- */
        if (part?.feign || part?.exchange) {
          const entry = part.feign ?? (part.exchange === true ? undefined : part.exchange);
          const args = entry?.annotation.args;
          const declaredName = part.feign ? settled(textIn(part.feign, args!.get('name') ?? args!.get('value'))).said : null;
          const name = (declaredName && 'text' in declaredName ? sanitize.name(declaredName.text) : null) ?? nameOf(path, type.name);
          const url = entry ? textIn(entry, args!.get('url')) : null;
          // An `@HttpExchange` may carry a whole address where its path goes.
          const whole = !part.feign && entry ? textIn(entry, args!.get('value')) : null;
          const where = url ?? (whole && 'text' in whole && whole.text.includes('://') ? whole : null);
          const target = where === null || ('text' in where && where.text === '') ? undefined : address(path, settled(where));
          // A Feign client given a name and no address is reached by that name, through whatever the
          // application uses to find services: the name is then what it asks for. Only when the
          // name is written and settled, and nothing read gives that client an address.
          const literal = declaredName && 'text' in declaredName ? sanitize.name(declaredName.text) : null;
          // Its configuration is keyed by its `contextId` when it has one, and `default` is every
          // client's: an address set under any of them, in either namespace, is its address.
          const contextArg = part.feign ? args!.get('contextId') : undefined;
          const contextRead = contextArg === undefined ? undefined : settled(textIn(part.feign!, contextArg)).said;
          // Given, and not a string the files settle: which key its configuration is under is not known.
          const contextId = contextArg === undefined ? undefined : contextRead && 'text' in contextRead ? contextRead.text : null;
          const configKeys = [literal, contextId, 'default'].filter((entry): entry is string => typeof entry === 'string');
          const configuredUrl = literal !== null && (contextId === null || configKeys.some((key) => app.table.lookup(`spring.cloud.openfeign.client.config.${key}.url`) !== undefined || app.table.lookup(`feign.client.config.${key}.url`) !== undefined));
          const serviceName = part.feign && literal !== null && where === null && !configuredUrl ? literal : undefined;
          if (name !== null) {
            const key = `${app.key}/client:${known.fqn}`;
            const id = context.factId('client', key);
            clients.set(known, { key, id, name, via: part.feign ? WORD.feign : WORD.httpExchange, at, within, ...(target ? { reached: target } : {}), ...(condition ? { condition } : {}), ...(serviceName ? { serviceName } : {}) });
            register(beanOf(id));
          }
        }

        /* ---- the parts it declares ---- */
        if (part?.stereotype && !part.controller) {
          const name = nameOf(path, type.name);
          if (name !== null) {
            const key = typeKey;
            const id = context.factId('component', key);
            const entity = part.repository?.entity === undefined ? null : sanitize.name(part.repository.entity);
            facts.push({
              kind: 'component',
              key,
              name,
              origin: 'found',
              ...(condition ? { resolution: 'conditional' as const } : {}),
              within,
              refs: [at],
              attrs: { stereotype: part.stereotype, ...(entity ? { entity } : {}), ...(transactional ? { transactional: true } : {}), ...condition },
            });
            register(beanOf(id));
            asking.push({ id, known, points: type.kind === 'interface' ? [] : pointsOf(known) });
          }
        }
        // A method that declares a bean: in a configuration, or in any declared part.
        if (part && type.kind !== 'interface') {
          for (const method of type.methods) {
            const marks = memberEffs(known, method.annotations);
            const bean = has(marks, 'Bean');
            if (!bean || method.returns === undefined) continue;
            const read = textIn(bean, listOf(bean.annotation.args.get('name') ?? bean.annotation.args.get('value'))[0]);
            const beanName = read && 'text' in read && read.text !== '' ? read.text : method.name;
            const name = nameOf(path, beanName);
            const returned = index.refer(known.source, type.qualified, method.returns.name);
            const typeName = sanitize.name(simpleName(method.returns.name));
            if (name === null) continue;
            const key = `${app.key}/bean:${known.fqn}#${method.name}`;
            const id = context.factId('component', key);
            const conditional = conditionOf(marks) ?? condition;
            facts.push({ kind: 'component', key, name, origin: 'found', ...(conditional ? { resolution: 'conditional' as const } : {}), within, refs: [ref(path, method.line, `${type.name}#${method.name}`)], attrs: { stereotype: WORD.bean, ...(typeName ? { type: typeName } : {}), ...conditional } });
            register({ id, name: beanName, primary: !!has(marks, 'Primary'), qualifiers: [qualifierOf(known, method.annotations)].filter((entry): entry is string => entry !== undefined), conditional: conditional !== undefined, declared: { ref: method.returns, at: known }, ...(returned.own ? { known: returned.own } : {}) }, returned.fqn ?? simpleName(method.returns.name));
            asking.push({ id, known, points: method.params.map((param) => ({ type: param.type, name: param.name, line: method.line, ...optional('qualifier', qualifierOf(known, param.annotations)) })) });
          }
        }

        /* ---- what it consumes, when, and what it publishes ---- */
        if (type.kind === 'interface') continue;
        const consume = (entry: Effective, symbol: string, key: string, line: number, displayed: string, event?: TypeRef): void => {
          const where = ref(path, line, symbol);
          const name = nameOf(path, displayed);
          if (name === null) return;
          const id = context.factId('consumer', key);
          if (EVENT_LISTENERS.includes(entry.key)) {
            const classes = listOf(entry.annotation.args.get('classes') ?? entry.annotation.args.get('value'))[0];
            const eventName = classes?.is === 'class' ? classes.name : event?.name;
            const eventType = eventName === undefined ? undefined : index.refer(known.source, type.qualified, eventName).own;
            const kept = eventName === undefined ? null : sanitize.name(simpleName(eventName));
            facts.push({ kind: 'consumer', key, name, origin: 'found', within, refs: [where], attrs: { via: WORD.event, ...(kept ? { event: kept } : {}) } });
            if (eventType) listeners.push({ id, event: eventType, at: where });
            return;
          }
          const listener = LISTENERS[entry.key]!;
          const values = listener.args.flatMap((arg) => listOf(entry.annotation.args.get(arg)));
          const targets = values.slice(0, 32).map((value) => channel(app, listener, settled(textIn(entry, value)), where));
          // Nothing of what this reader reads names it: a pattern, partitions, a binding to an exchange.
          const open = values.length === 0 ? because('destinationNotRead') : targets.flatMap((target) => ('open' in target ? [target.open] : []))[0];
          facts.push({ kind: 'consumer', key, name, origin: 'found', ...(open ? { resolution: 'unresolved' as const } : {}), within, refs: [where], attrs: { via: listener.via }, ...explained(open) });
          for (const to of targets) {
            if ('open' in to) continue;
            links.push({ kind: 'consumes', from: id, to: to.id, origin: 'found', resolution: to.resolution, refs: [where] });
            flow('consumes', to, where);
          }
        };
        for (const entry of effOf(known)) if (Object.hasOwn(LISTENERS, entry.key)) consume(entry, type.name, `${app.key}/consumer:${known.fqn}`, type.line, type.name);
        // Its methods, and what its fields are set to where they are declared: a client is often built there.
        for (const method of [...type.methods, ...type.initializers]) {
          const marks = memberEffs(known, method.annotations);
          const symbol = `${type.name}#${method.name}`;
          const displayed = `${type.name}.${method.name}`;
          for (const entry of marks) {
            if (Object.hasOwn(LISTENERS, entry.key) || EVENT_LISTENERS.includes(entry.key)) consume(entry, symbol, `${app.key}/consumer:${known.fqn}#${method.name}`, method.line, displayed, method.params[0]?.type);
            else if (entry.key === 'Scheduled') {
              const name = nameOf(path, displayed);
              if (name !== null) facts.push({ kind: 'schedule', key: `${app.key}/schedule:${known.fqn}#${method.name}`, name, origin: 'found', within, refs: [ref(path, method.line, symbol)], attrs: scheduleOf(entry, textIn, sanitize.cron) });
            }
          }
          if (method.calls.length === 0) continue;
          spend(method.calls.length);
          const isBean = !!has(marks, 'Bean');
          /** The addresses this method builds a client with, and the `@HttpExchange` interfaces it makes a client of. */
          const built: { via: Kept; read: Settled; line: number }[] = [];
          const proxied: Known[] = [];
          /** What this method sends, by how: where to, and why any of it could not be said. */
          const sent = new Map<string, { way: Way; where: FoundRef; to: { id: string; resolution: Resolution; at: FoundRef }[]; open?: Said; event?: string; events: Known[] }>();
          for (const call of method.calls) {
            const where = ref(path, call.line, symbol);
            const receiver = call.root === '' ? undefined : typeOfName(known, method, call.root);
            const on = (key: string): boolean => receiver !== undefined && isType(known, receiver.name, key);
            const sends = sendOf(call, on);
            if (sends) {
              let held = sent.get(sends.way.word);
              if (!held) sent.set(sends.way.word, (held = { way: sends.way, where, to: [], events: [] }));
              if (sends.way.word === 'event') {
                const made = call.args[0]?.is === 'new' ? call.args[0].name : undefined;
                const eventType = made === undefined ? undefined : index.refer(known.source, type.qualified, made).own;
                if (made === undefined) held.open ??= because('destinationComputed');
                else held.event ??= simpleName(made);
                if (eventType && held.events.length < MAX_EVENT_LINKS && !held.events.includes(eventType)) held.events.push(eventType);
                continue;
              }
              // No destination where one is written: the template's own default, which is set elsewhere.
              if (sends.destination === undefined) {
                held.open ??= because('destinationNotRead');
                continue;
              }
              // One name and a message, through a template given an exchange: the name is a routing
              // key on that exchange, not a queue of that name.
              if (sends.way.word === 'rabbit' && app.table.lookup('spring.rabbitmq.template.exchange') !== undefined) {
                held.open ??= because('templateExchange');
                continue;
              }
              let read = argument(known, method, sends.destination);
              // A binding of Spring Cloud Stream is named in the configuration, not where it is sent to.
              if (sends.way.word === 'stream' && read.said && 'text' in read.said) read = /^[A-Za-z0-9_.-]{1,120}$/.test(read.said.text) ? settled({ text: `\${spring.cloud.stream.bindings.${read.said.text}.destination}` }) : { said: null };
              const to = channel(app, sends.way, read, where);
              if ('open' in to) held.open ??= to.open;
              else held.to.push({ ...to, at: where });
              continue;
            }
            // Building or using an HTTP client.
            const starts = (key: string): boolean => (call.root !== '' && receiver === undefined && !localsOf(method).has(call.root) && isType(known, call.root, key)) || (call.root === '' && call.chain[0] === key && isType(known, key, key));
            const builder = (key: string): boolean => receiver !== undefined && (key === 'RestTemplate' ? receiver.name === 'RestTemplateBuilder' && isType(known, 'RestTemplateBuilder', 'RestTemplateBuilder') : receiver.name === `${key}.Builder` && isType(known, key, key));
            const via = (['RestClient', 'WebClient', 'RestTemplate'] as const).find((key) => {
              if (call.name === 'baseUrl' || call.name === 'create') return key !== 'RestTemplate' && (starts(key) || (call.name === 'baseUrl' && builder(key)));
              if (call.name === 'rootUri') return key === 'RestTemplate' && (builder(key) || starts('RestTemplateBuilder'));
              if (call.name === 'uri') return key !== 'RestTemplate' && on(key);
              return key === 'RestTemplate' && HTTP_CALLS.has(call.name) && on(key);
            });
            if (via) {
              if (call.name === 'create' && call.args.length === 0) continue;
              const read = argument(known, method, call.args[0]);
              const use = call.name === 'uri' || HTTP_CALLS.has(call.name);
              // Where a client is used, a path on its own says nothing of where it goes: the address
              // is wherever the client was built. Only a `RestTemplate` call with an address worked
              // out by code is said to be one, with no address.
              const relative = read.said !== null && 'text' in read.said && read.from === undefined && !read.said.text.includes('://');
              if (use && (relative || (read.said === null && call.name === 'uri'))) continue;
              built.push({ via: via === 'RestClient' ? WORD.restClient : via === 'WebClient' ? WORD.webClient : WORD.restTemplate, read, line: call.line });
            } else if (call.name === 'createClient' && call.args[0]?.is === 'class') {
              const made = index.refer(known.source, type.qualified, call.args[0].name).own;
              if (made) proxied.push(made);
            }
          }
          for (const [word, held] of sent) {
            const name = nameOf(path, displayed);
            if (name === null) continue;
            const key = `${app.key}/producer:${known.fqn}#${method.name}:${word}`;
            const id = context.factId('producer', key);
            const event = held.event === undefined ? null : sanitize.name(held.event);
            // Something it sends could not be said: the producer is open, and what was read still stands.
            facts.push({ kind: 'producer', key, name, origin: 'found', ...(held.open ? { resolution: 'unresolved' as const } : {}), within, refs: [held.where], attrs: { via: held.way.via, ...(event ? { event } : {}) }, ...explained(held.open) });
            for (const to of held.to.slice(0, 32)) {
              links.push({ kind: 'publishes', from: id, to: to.id, origin: 'found', resolution: to.resolution, refs: [to.at] });
              flow('publishes', to, to.at);
            }
            for (const eventType of held.events) publishers.push({ id, event: eventType });
          }
          if (built.length === 0) continue;
          // One address and one interface made a client of, in one method: the address is that client's.
          if (proxied.length === 1 && built.length === 1) {
            const target = address(path, built[0]!.read);
            const symbolKept = sanitize.symbol(symbol);
            if (target) factoryAddress.set(proxied[0]!, { ...target, ...(target.resolution === 'resolved' && symbolKept ? { why: because('addressFromFactory', symbolKept) } : {}), read: ref(path, built[0]!.line, symbol) });
            continue;
          }
          const seen = new Set<string>();
          for (const made of built.slice(0, 32)) {
            const reached: Address | null = made.read.said === null && made.read.inCode === undefined ? { resolution: 'unresolved', why: because('addressComputed') } : address(path, made.read);
            if (reached === null) continue;
            const target = reached.host ?? (reached.resolution === 'unresolved' ? '?' : '');
            if (seen.has(target)) continue;
            seen.add(target);
            const name = nameOf(path, isBean ? method.name : type.name);
            if (name === null) continue;
            const key = `${app.key}/client:${known.fqn}${isBean ? `#${method.name}` : ''}:${target}`;
            facts.push({ kind: 'client', key, name, origin: 'found', resolution: reached.resolution, within, refs: [ref(path, made.line, symbol), ...(reached.read ? [reached.read] : [])], attrs: { via: made.via, ...(reached.host ? { host: reached.host } : {}), ...(reached.port === undefined ? {} : { port: reached.port }), ...(reached.fallback ? { default: reached.fallback } : {}) }, ...explained(reached.why) });
            links.push({ kind: 'calls', from: app.id, to: context.factId('client', key), origin: 'inferred', resolution: reached.resolution, refs: [ref(path, made.line, symbol)], why: because('declaredClient') });
          }
        }
      }

      // The declared clients, now that every method that might set an address for one has been read.
      for (const [known, client] of clients) {
        const reached: Address | undefined = client.reached ?? factoryAddress.get(known);
        const resolution: Resolution = reached?.resolution === 'unresolved' ? 'unresolved' : client.condition ? 'conditional' : 'resolved';
        facts.push({ kind: 'client', key: client.key, name: client.name, origin: 'found', resolution, within: client.within, refs: [client.at, ...(reached?.read ? [reached.read] : [])], attrs: { via: client.via, ...(reached?.host ? { host: reached.host } : {}), ...(reached?.port === undefined ? {} : { port: reached.port }), ...(reached?.fallback ? { default: reached.fallback } : {}), ...(client.serviceName && !reached ? { serviceName: client.serviceName } : {}), ...client.condition }, ...explained(reached?.why) });
        links.push({ kind: 'calls', from: app.id, to: client.id, origin: 'inferred', resolution, refs: [client.at], why: because('declaredClient') });
      }

      for (const held of flows.values()) links.push({ kind: held.kind, from: app.id, to: held.to, origin: 'inferred', resolution: held.resolution, refs: held.refs.slice(0, 8), why: because('withinReach') });

      // An event published and listened for in the same application, by its type. Publishers are
      // put under every type their event is, once; a listener then finds its own in one step, and
      // is linked to no more than a few of them.
      const publishing = new Map<Known, string[]>();
      for (const publisher of publishers) {
        for (const up of index.lineage(publisher.event)) {
          spend();
          const held = publishing.get(up);
          if (!held) publishing.set(up, [publisher.id]);
          else if (held.length < MAX_EVENT_LINKS && !held.includes(publisher.id)) held.push(publisher.id);
        }
      }
      for (const listener of listeners) {
        spend();
        const name = sanitize.name(listener.event.type.name);
        if (name === null) continue;
        for (const publisher of publishing.get(listener.event) ?? []) links.push({ kind: 'consumes', from: listener.id, to: publisher, origin: 'inferred', refs: [listener.at], why: because('sameEvent', name) });
      }

      /* ---- what each part declares it depends on ---- */
      /** Whether a candidate is declared with the type arguments that are asked for: only what is written, never worked out. */
      const sameArguments = (asker: Known, asked: TypeRef, bean: Bean, target: Known | undefined): 'same' | 'different' | 'unknown' => {
        if (asked.deep) return 'unknown';
        let declared: TypeRef | undefined;
        let writer: Known | undefined;
        if (bean.declared && (!bean.known || bean.known === target)) {
          // A bean method that returns the type itself: its arguments are written there.
          declared = bean.declared.ref;
          writer = bean.declared.at;
        } else if (bean.known && target && bean.known !== target && !bean.declared) {
          // A class that extends or implements the type directly: its arguments are written there.
          writer = bean.known;
          declared = writer.type.supers.find((parent) => index.refer(bean.known!.source, bean.known!.type.qualified, parent.name).own === target);
        }
        if (!declared || !writer || declared.deep || declared.args.length !== asked.args.length) return 'unknown';
        let certain = true;
        for (let at = 0; at < asked.args.length; at += 1) {
          const wanted = index.refer(asker.source, asker.type.qualified, asked.args[at]!);
          const given = index.refer(writer.source, writer.type.qualified, declared.args[at]!);
          // A type variable stands for something this reader does not work out.
          if (writer.type.typeParams.includes(declared.args[at]!) || asker.type.typeParams.includes(asked.args[at]!)) return 'unknown';
          const a = wanted.own?.fqn ?? wanted.fqn;
          const b = given.own?.fqn ?? given.fqn;
          if (a !== undefined && b !== undefined) {
            if (a !== b) return 'different';
          } else if (simpleName(asked.args[at]!) !== simpleName(declared.args[at]!)) return 'different';
          else certain = false;
        }
        return certain ? 'same' : 'unknown';
      };
      const complete = allRead();
      for (const { id, known, points } of asking) {
        const { path } = known.source;
        for (const point of points) {
          spend();
          const where = ref(path, point.line, known.type.name);
          let asked = point.type;
          let all = false;
          const outer = simpleName(asked.name);
          if ((ONE_OF.has(outer) || ALL_OF.has(outer)) && asked.args[0] !== undefined) {
            all = ALL_OF.has(outer);
            asked = { name: asked.args[0], args: [], ...(asked.deep ? { deep: true as const } : {}) };
          } else if (outer === 'Map' && asked.args[1] !== undefined) {
            all = true;
            asked = { name: asked.args[1], args: [], ...(asked.deep ? { deep: true as const } : {}) };
          }
          const referred = index.refer(known.source, known.type.qualified, asked.name);
          const simple = simpleName(asked.name);
          const candidates = (referred.own ? byType.get(referred.own) : byName.get(referred.fqn ?? simple)) ?? [];
          let others = candidates.filter((bean) => bean.id !== id);
          spend(candidates.length);
          /** Asked for by name, and not said to be any one thing. */
          const open = (sentence: Said): void => {
            const key = sanitize.key(simple);
            if (key === null) lost(path);
            else links.push({ kind: 'depends', from: id, to: { unresolved: key }, origin: 'found', refs: [where], ...explained(sentence) });
          };
          if (others.length === 0) {
            // Not declared in what was read. The platform's and the framework's own types are not reported at all.
            const fqn = referred.fqn ?? (JAVA_LANG.has(simple) ? `java.lang.${simple}` : undefined);
            // Known only through a wildcard import of the platform's, or a type variable: nothing to say.
            const unnamed = fqn === undefined && (simple.length <= 2 || (referred.wild.length > 0 && referred.wild.every((pkg) => PLATFORM.some((prefix) => `${pkg}.`.startsWith(prefix)))));
            if (!referred.own && (unnamed || (fqn !== undefined && PLATFORM.some((prefix) => fqn.startsWith(prefix))))) continue;
          }
          // A file that could declare another candidate was not read: one candidate among the files read is not one candidate.
          if (!complete) {
            open(because('notAllRead'));
            continue;
          }
          if ((asked.args.length > 0 || asked.deep) && others.length > 0) {
            let unknown = false;
            others = others.filter((bean) => {
              const verdict = sameArguments(known, asked, bean, referred.own);
              if (verdict === 'unknown') unknown = true;
              return verdict !== 'different';
            });
            if (unknown) {
              open(because('genericsNotCompared'));
              continue;
            }
          }
          if (others.length === 0) {
            open(because(referred.own ? 'noDeclaration' : 'typeNotRead'));
            continue;
          }
          const count = others.length;
          const link = (bean: Bean, resolution: Resolution, sentence?: Said): void => void links.push({ kind: 'depends', from: id, to: bean.id, origin: sentence ? 'inferred' : 'found', resolution: resolution === 'resolved' && bean.conditional ? 'conditional' : resolution, refs: [where], ...explained(sentence) });
          if (all) {
            for (const bean of others.slice(0, 64)) link(bean, 'resolved');
            continue;
          }
          if (count === 1) {
            // Its own type, declared once, is what the source says; anything else is the one that fits.
            link(others[0]!, 'resolved', others[0]!.known === referred.own && referred.own !== undefined && !others[0]!.declared ? undefined : because('onlyCandidate'));
            continue;
          }
          const qualified = point.qualifier === undefined ? [] : others.filter((bean) => bean.name === point.qualifier || bean.qualifiers.includes(point.qualifier!));
          const qualifier = point.qualifier === undefined ? null : sanitize.name(point.qualifier);
          const primary = others.filter((bean) => bean.primary);
          const named = others.filter((bean) => bean.name === point.name);
          const pointName = sanitize.name(point.name);
          const some = others.slice(0, 64);
          if (qualified.length === 1 && qualifier) link(qualified[0]!, 'resolved', because('byQualifier', qualifier, count));
          else if (point.qualifier === undefined && primary.length === 1) link(primary[0]!, 'resolved', because('byPrimary', count));
          // Two that are both primary decide nothing, and a name does not decide between them.
          else if (point.qualifier === undefined && primary.length === 0 && named.length === 1 && pointName) link(named[0]!, 'resolved', because('byName', pointName, count));
          else if (others.some((bean) => bean.conditional)) for (const bean of some) link(bean, 'conditional', because('conditionalCandidate', count));
          else for (const bean of some) link(bean, 'ambiguous', because('ambiguous', count));
        }
      }

      /* ---- what it stores ---- */
      const module = app.known.source.module;
      const starters = new Map<string, Located & { path: string }>();
      for (const starter of builds.get(module)?.starters ?? []) {
        const family = starterFamily(starter.value);
        if (family && !starters.has(family)) starters.set(family, starter);
      }
      const migrations = flyway.has(module) ? WORD.flyway : liquibase.has(module) ? WORD.liquibase : undefined;
      for (const family of Object.keys(STORES)) {
        const store = STORES[family]!;
        const starter = starters.get(family);
        const set = store.keys.map((key) => [key, app.table.lookup(key)] as const).find(([, held]) => held !== undefined);
        if (!set && !starter) continue;
        const settingName = set ? set[0] : store.keys[0]!;
        const held = set?.[1];
        const settingKey = sanitize.key(settingName);
        if (settingKey === null) continue;
        // The product: the family's own, or the scheme of the address (`jdbc:postgresql:`) from this
        // reader's list, when every address the files give it agrees on one.
        const products = new Set((set ? app.table.values(settingName) : []).map(productOf));
        const scheme = products.size === 1 ? [...products][0] : undefined;
        const product = store.technology ?? scheme;
        const resolved = held?.status === 'set' ? resolvePlaceholders(held.value, app.table) : null;
        const plain = resolved && 'text' in resolved ? resolved.text : undefined;
        const host = plain === undefined ? null : (sanitize.urlHost(plain) ?? (family === 'jdbc' || family === 'r2dbc' || plain.includes('/') || plain.includes('@') ? null : sanitize.host(plain.split(',')[0]!)));
        // Set only for one profile: the store holds only under it. Set in a way that depends on how
        // the application is started: declared, and where it is is not settled.
        const profile = held?.status === 'depends' && !held.inDefault && held.profile !== undefined ? sanitize.name(held.profile) : null;
        const starterName = starter ? sanitize.name(starter.value) : null;
        const key = `${app.key}/store:${family}`;
        const why = !held
          ? starterName === null
            ? undefined
            : because('storeFromStarter', starterName)
          : profile !== null
            ? because('storeFromProfile', settingKey, profile)
            : held.status === 'depends'
              ? because('storeDepends', settingKey)
              : scheme && !store.technology
                ? because('storeFromUrl', settingKey)
                : because('storeFromSetting', settingKey);
        if (!why) continue;
        // It is this application's store: what says so, and the application it is said of.
        const refs = [...(held ? [ref(held.path, held.line, settingName)] : []), ...(starter ? [ref(starter.path, starter.line, starter.value)] : []), ref(app.known.source.path, app.known.type.line, app.known.type.name)];
        facts.push({
          kind: 'store',
          key,
          name: host?.host ?? settingKey,
          origin: 'inferred',
          resolution: profile !== null ? 'conditional' : host ? 'resolved' : 'unresolved',
          refs,
          attrs: { ...(product ? { technology: product } : {}), ...(host?.port === undefined ? {} : { port: host.port }), ...(profile !== null ? { profile } : {}), ...(migrations && family === 'jdbc' ? { migrations } : {}) },
          ...explained(why),
        });
        links.push({ kind: 'depends', from: app.id, to: context.factId('store', key), origin: 'inferred', resolution: profile !== null ? 'conditional' : 'resolved', refs, why: because('declaredStore') });
      }
    }
    // What was spent on the last application is charged like the rest.
    if (!afford()) stoppedInside = true;
    // Stopped while working things out: what was read is not the whole, as when a file was not reached.
    partial ||= stoppedInside;

    /* ---------------------------------------------------------- the units -- */

    const units: FoundUnit[] = [];
    for (const unit of stated.values()) {
      if (unit.state === 'scanned' && partial && classify(unit.path)?.kind === 'java') units.push({ path: unit.path, state: 'unresolved', reason: because('cutShort') });
      else if (unit.state === 'scanned' && unkept.has(unit.path)) units.push({ path: unit.path, state: 'unresolved', reason: unkept.get(unit.path) === 1 ? because('oneUnkept') : because('someUnkept', unkept.get(unit.path)!) });
      else units.push(unit);
    }
    return { facts, links, units };
  },
};

/** The calls of `RestTemplate` whose first argument is where the request goes. */
const HTTP_CALLS: ReadonlySet<string> = new Set(['getForObject', 'getForEntity', 'postForObject', 'postForEntity', 'postForLocation', 'patchForObject', 'exchange', 'put', 'delete']);

/**
 * Why a value is not settled: a constant that is not text in the files read, a setting the files
 * do not set (with or without a default written after it), one whose value depends on how the
 * application is started, one whose value is not kept, or something code made of a setting.
 */
type Cause = 'constant' | 'unset' | 'default' | 'depends' | 'unkept' | 'inCode';
/** The end of the sentence that says each: `destinationNotSet`, `addressDepends`, `pathUnkept`. */
const SUFFIX: Readonly<Record<Cause, string>> = { constant: 'Constant', unset: 'NotSet', default: 'Default', depends: 'Depends', unkept: 'Unkept', inCode: 'InCode' };

/** A path a mapping names: text (and the one setting it is, when it is one), or what it could not be read past and why. */
type MappedPath = { text: string; from?: string } | { unresolved: string; cause: Cause | 'aliased'; fallback?: string };

/** A way of sending and receiving: what it is called in a fact, and what tells its channels from another way's. */
interface Way {
  via: Kept;
  word: string;
  /** A RabbitMQ exchange, which is published to: not the queue of the same name, which is consumed from. */
  exchange?: boolean;
}

/** The brokers an application is set against: what tells one set from another, and the first of their hosts. */
interface Broker {
  id: string;
  host: Kept;
  /** How many hosts the set holds. */
  hosts: number;
  /** The settings that set it, and where: what its fact is read from. */
  set: { key: string; path: string; line: number }[];
}

interface Client {
  key: string;
  id: string;
  name: Kept;
  via: Kept;
  at: FoundRef;
  within: string;
  reached?: Address;
  condition?: Record<string, Kept>;
  /** The service a Feign client asks for by name, when nothing read gives it an address. */
  serviceName?: Kept;
}

interface Address {
  host?: Kept;
  port?: number;
  resolution: Resolution;
  why?: Said;
  /** Where the address was read, when that is not where the client is declared: a setting, a bean method. */
  read?: FoundRef;
  /** The host of a default written in the source after a setting that is not set. Never the address. */
  fallback?: Kept;
}

/** A value read against an application's configuration: what it says, why it is open when it is, and the setting it came from. */
interface Settled {
  said: Text;
  cause?: Cause;
  /** The one setting the whole value is. */
  from?: string;
  /** Where a setting it rests on is set. */
  set?: FoundRef;
  /** A default written in the source after a setting that is not set. */
  fallback?: string;
  /** The setting code made the value from, when that is all that is known of it. */
  inCode?: string;
}

/** What a call sends, when what it is called on is declared as one of the framework's own senders. */
function sendOf(call: JavaCall, on: (key: string) => boolean): { way: Way; destination?: Value } | undefined {
  if (call.name === 'send') {
    if (on('KafkaTemplate') || on('KafkaOperations')) return { way: LISTENERS.KafkaListener!, ...optional('destination', call.args[0]) };
    if (on('StreamBridge')) return { way: { via: WORD.stream, word: 'stream' }, ...optional('destination', call.args[0]) };
    return undefined;
  }
  if (call.name === 'convertAndSend') {
    // With an exchange and a routing key, it publishes to the exchange: never the queue of that
    // name. With one name before the message, to the queue that name is on the default exchange.
    if (on('RabbitTemplate') || on('AmqpTemplate')) return { way: call.args.length > 2 ? { via: WORD.rabbit, word: 'rabbit-exchange', exchange: true } : LISTENERS.RabbitListener!, ...optional('destination', call.args.length > 1 ? call.args[0] : undefined) };
    if (on('JmsTemplate')) return { way: LISTENERS.JmsListener!, ...optional('destination', call.args.length > 1 ? call.args[0] : undefined) };
    return undefined;
  }
  if (call.name === 'publishEvent' && on('ApplicationEventPublisher')) return { way: { via: WORD.event, word: 'event' } };
  return undefined;
}

/** The product an address is for, by its scheme (`jdbc:postgresql:`), from this reader's list; `undefined` when it names none. */
function productOf(value: string): Kept | undefined {
  const scheme = value.slice(0, 64).toLowerCase().match(/^(?:jdbc|r2dbc):(?:tc:|pool:)?([a-z0-9]{1,16}):/);
  return scheme && Object.hasOwn(PRODUCTS, scheme[1]!) ? PRODUCTS[scheme[1]!] : undefined;
}

const TIME_UNITS: Readonly<Record<string, number>> = { MILLISECONDS: 1, SECONDS: 1_000, MINUTES: 60_000, HOURS: 3_600_000, DAYS: 86_400_000 };

/**
 * What a `@Scheduled` says of when: how it is triggered, and, where the source writes it out, how
 * often in milliseconds or the cron expression itself. A setting is not followed here, and an
 * expression is kept only when it is one a cron expression can be.
 */
function scheduleOf(entry: Effective, textIn: (entry: Effective, value: Value | undefined) => Text, cron: (raw: unknown) => Kept | null): Record<string, Kept | number> {
  const args = entry.annotation.args;
  const fixed = (['fixedRate', 'fixedDelay'] as const).find((key) => args.has(key) || args.has(`${key}String`));
  if (fixed) {
    const unit = args.get('timeUnit');
    const scale = unit === undefined ? 1 : unit.is === 'name' ? TIME_UNITS[simpleName(unit.name)] : undefined;
    const value = args.get(fixed);
    const written = textIn(entry, args.get(`${fixed}String`));
    const text = written && 'text' in written ? written.text : undefined;
    const iso = text?.match(/^PT(?:(\d{1,6})H)?(?:(\d{1,6})M)?(?:(\d{1,9})S)?$/);
    const amount = value?.is === 'number' ? value.value : text !== undefined && /^\d{1,12}$/.test(text) ? Number(text) : undefined;
    const every = iso && text !== 'PT' ? Number(iso[1] ?? 0) * 3_600_000 + Number(iso[2] ?? 0) * 60_000 + Number(iso[3] ?? 0) * 1_000 : amount !== undefined && scale !== undefined ? amount * scale : undefined;
    return { trigger: fixed === 'fixedRate' ? WORD.fixedRate : WORD.fixedDelay, ...(every !== undefined && Number.isSafeInteger(every) && every > 0 ? { everyMs: every } : {}) };
  }
  if (!args.has('cron')) return {};
  const written = textIn(entry, args.get('cron'));
  const expression = written && 'text' in written ? cron(written.text) : null;
  return { trigger: WORD.cron, ...(expression ? { cron: expression } : {}) };
}

/** A sentence made earlier by `because`, as the field a fact carries it in. */
function explained(sentence: Said | undefined): { why?: Said } {
  const out: { why?: Said } = {};
  if (sentence) out.why = sentence;
  return out;
}

function optional<K extends string, V>(key: K, value: V | undefined): { [P in K]?: V } {
  return value === undefined ? {} : ({ [key]: value } as { [P in K]?: V });
}

/** Two halves of a path as one: a single `/` between its parts, and one in front. */
function joinPaths(a: string, b: string): string {
  return `/${`${a}/${b}`.split('/').filter((part) => part !== '').join('/')}`;
}

/** A folder path with `.` and `..` worked out, or `null` when it leads out of the source. */
function normalFolder(path: string): string | null {
  const out: string[] = [];
  for (const part of path.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      if (out.length === 0) return null;
      out.pop();
    } else out.push(part);
  }
  return out.join('/');
}