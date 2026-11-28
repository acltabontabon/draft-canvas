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

import type { Resolution } from '../contract';
import type { FoundFact, FoundLink, FoundRef, FoundUnit, Provider, ProviderContext, ProviderResult } from '../run';
import { own, type Kept } from '../sanitize';
import { SPRING_READER, type Said } from '../sentences';
import { MAX_BUILD_LENGTH, readGradleBuild, readGradleSettings, readPom, starterFamily, type Located } from './spring/build';
import { isDefaultDocument, MAX_CONFIG_LENGTH, PROFILE_KEYS, readProperties, readYaml, resolvePlaceholders, type ConfigFile } from './spring/config';
import { MAX_JAVA_LENGTH, readJava, type Annotation, type JavaCall, type JavaMethod, type TypeRef, type Value } from './spring/javaDeclarations';
import { effective, isOneOf, listOf, simpleName, sourceOf, textOf, TypeIndex, TYPES, type Effective, type Known, type Source, type Text } from './spring/model';

/** Files read in one run: build files and configuration first, then Java, then what is only said to be unread. */
export const MAX_SPRING_FILES = 4_000;
/** Sources in another language that are given a unit saying so. */
const MAX_OTHER_LANGUAGE = 500;

const BUILD_FILES: ReadonlySet<string> = new Set(['pom.xml', 'build.gradle', 'build.gradle.kts', 'settings.gradle', 'settings.gradle.kts']);
/** Folders that hold what a build made or fetched, or the build's own logic: never the project's source. */
const NOT_SOURCE: ReadonlySet<string> = new Set(['node_modules', 'target', 'build', 'out', 'dist', '.gradle', 'generated', 'generated-sources', 'generated-src', 'buildSrc']);
const CONFIG_FILE = /^(?:config\/)?application(?:-([A-Za-z0-9_.]{1,40}))?\.(properties|ya?ml)$/;
const OTHER_LANGUAGE = /^(?:java|kotlin|groovy|scala)\/.{1,400}\.(?:kt|groovy|scala)$/;

const baseName = (path: string): string => path.slice(path.lastIndexOf('/') + 1);
const folderOf = (path: string): string => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');
const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const joinFolder = (folder: string, rest: string): string => (folder === '' ? rest : `${folder}/${rest}`);

type Chosen =
  | { kind: 'build'; module: string }
  | { kind: 'config'; module: string; profile?: string; yaml: boolean }
  | { kind: 'java'; module: string }
  | { kind: 'other'; module: string };

/** What a path is to this reader, by its name alone; `null` when it is nothing to it. Never anything under `src/test`. */
function classify(path: string): Chosen | null {
  const parts = path.split('/');
  if (parts.some((part) => NOT_SOURCE.has(part))) return null;
  const file = parts[parts.length - 1]!;
  if (BUILD_FILES.has(file)) return { kind: 'build', module: folderOf(path) };
  const at = path.startsWith('src/main/') ? 0 : path.indexOf('/src/main/') + 1;
  if (at === 0 && !path.startsWith('src/main/')) return null;
  const module = at === 0 ? '' : path.slice(0, at - 1);
  const tail = path.slice(at + 'src/main/'.length);
  if (tail.startsWith('java/') && file.endsWith('.java') && file !== 'module-info.java') return { kind: 'java', module };
  if (tail.startsWith('resources/')) {
    const config = tail.slice('resources/'.length).match(CONFIG_FILE);
    return config ? { kind: 'config', module, ...(config[1] === undefined ? {} : { profile: config[1] }), yaml: config[2] !== 'properties' } : null;
  }
  return OTHER_LANGUAGE.test(tail) ? { kind: 'other', module } : null;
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

interface Config {
  path: string;
  profile?: string;
  file: ConfigFile;
}

interface Found {
  value: string;
  path: string;
  line: number;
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
  lookup: (key: string) => Found | undefined;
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
    const configs = new Map<string, Config[]>();
    const index = new TypeIndex();
    const sources: Source[] = [];
    let stopped = false;

    for (const path of context.files) {
      const chosen = classify(path);
      if (!chosen) continue;
      const read = await context.read(path);
      if (read.status === 'stopped') {
        stopped = true;
        break;
      }
      if (read.status !== 'ok') continue;
      const { text } = read;
      if (chosen.kind === 'other') {
        say(path, 'unsupported', because('otherLanguage'));
        continue;
      }
      if (text.length > (chosen.kind === 'java' ? MAX_JAVA_LENGTH : chosen.kind === 'config' ? MAX_CONFIG_LENGTH : MAX_BUILD_LENGTH)) {
        say(path, 'skipped', because('tooLong'));
        continue;
      }
      say(path, 'scanned');
      if (chosen.kind === 'java') {
        const source = sourceOf(path, chosen.module, readJava(text));
        sources.push(source);
        index.add(source);
        if (source.file.stoppedAt !== undefined) say(path, 'unresolved', because('stoppedAt', source.file.stoppedAt));
        else if (source.file.skipped.length > 0) say(path, 'unresolved', because('partSkipped', source.file.skipped[0]!));
      } else if (chosen.kind === 'config') {
        const held = configs.get(chosen.module) ?? [];
        configs.set(chosen.module, held);
        held.push({ path, ...(chosen.profile === undefined ? {} : { profile: chosen.profile }), file: chosen.yaml ? readYaml(text) : readProperties(text) });
      } else {
        const file = baseName(path);
        const folder = chosen.module;
        if (file === 'pom.xml') {
          const pom = readPom(text);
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
          if (pom.computed !== undefined) say(path, 'unresolved', because('modulesComputed', pom.computed));
          pomDeps.push({ folder, artifacts: pom.dependencies, path });
        } else if (file.startsWith('settings.gradle')) {
          const settings = readGradleSettings(text);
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
          const gradle = readGradleBuild(text);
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

    /** What a type is to this reader, or `undefined` when it is none of the parts it reports. */
    const partOf = (known: Known): Part | undefined => {
      const { type } = known;
      if (type.kind === 'annotation') return undefined;
      const mine = effOf(known);
      if (has(mine, 'Generated')) return undefined;
      const part: Part = { known, effs: mine, isApplication: !!has(mine, 'SpringBootApplication') || (!!has(mine, 'SpringBootConfiguration') && !!has(mine, 'EnableAutoConfiguration')) };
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
        // An interface that extends one of Spring Data's is a repository: what it holds is its first type argument.
        for (const parent of type.supers) {
          const referred = index.refer(known.source, type.qualified, parent.name);
          const simple = simpleName(parent.name);
          const data = !referred.own && (referred.fqn !== undefined ? referred.fqn.startsWith('org.springframework.data.') && simple.endsWith('Repository') : SPRING_DATA.has(simple) && referred.wild.some((pkg) => pkg.startsWith('org.springframework.data')));
          if (data && !part.repository) part.repository = parent.args[0] === undefined ? {} : { entity: simpleName(parent.args[0]) };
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
    const partial = stopped || selectSpring(context.listing.paths).length > context.files.length;
    const everyType = [...index.all].sort((a, b) => compare(a.source.path, b.source.path) || a.type.line - b.type.line);

    /* ------------------------------------------------------ applications -- */

    /** The default configuration of a module: its `application.*` files that are for no profile, properties before YAML. */
    const lookupFor = (module: string): ((key: string) => Found | undefined) => {
      const held = (configs.get(module) ?? []).filter((config) => config.profile === undefined).sort((a, b) => Number(a.path.endsWith('ml')) - Number(b.path.endsWith('ml')) || compare(a.path, b.path));
      return (key) => {
        for (const config of held) {
          for (const each of config.file.documents) {
            const setting = isDefaultDocument(each) ? each.settings.get(key) : undefined;
            if (setting) return { value: setting.value, path: config.path, line: setting.line };
          }
        }
        return undefined;
      };
    };

    const apps: App[] = [];
    for (const known of everyType) {
      const part = partFor(known);
      if (!part?.isApplication) continue;
      const { path } = known.source;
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

      const lookup = lookupFor(module);
      const key = `app:${module}:${known.fqn}`;
      const configured = lookup('spring.application.name');
      const fromConfig = configured && !configured.value.includes('${') ? sanitize.name(configured.value) : null;
      const build = builds.get(module);
      const moduleName = build ? (build.named ?? (module === '' ? undefined : baseName(module))) : undefined;
      const fromModule = fromConfig === null && moduleName !== undefined ? sanitize.name(moduleName) : null;
      const name = fromConfig ?? fromModule ?? nameOf(path, known.type.name);
      if (name === null) continue;
      const base = sanitize.name(bases[0]!);
      facts.push({
        kind: 'application',
        key,
        name,
        origin: fromConfig !== null || fromModule !== null ? 'found' : 'inferred',
        refs: [ref(path, known.type.line, known.type.name), ...(fromConfig !== null && configured ? [ref(configured.path, configured.line, 'spring.application.name')] : [])],
        attrs: { ...(base ? { basePackage: base } : {}), ...(bases.length > 1 ? { packages: bases.length } : {}), ...(modules.size > 1 ? { buildModules: modules.size } : {}) },
        why: fromConfig !== null ? because('namedByConfig') : fromModule !== null ? because('namedByModule') : because('namedByClass'),
      });
      const id = context.factId('application', key);
      const built = buildFacts.get(module);
      if (built) links.push({ kind: 'contains', from: built, to: id, origin: 'found', refs: [ref(path, known.type.line, known.type.name)] });
      apps.push({ known, key, id, bases: [...new Set(bases)], modules, lookup, packages: new Map() });
    }

    /* ------------------------------------------------------ what it holds -- */

    /** Channels, by key: every application of the source that names one names the same fact. */
    const channel = (via: Kept, word: string, read: Text, cause: 'setting' | 'constant' | undefined, at: FoundRef, from?: string, set?: FoundRef): { id: string; resolution: Resolution } | null => {
      if (read === null) return null;
      if ('text' in read) {
        const name = sanitize.channel(read.text);
        if (name === null) return lost(at.path);
        const key = `channel:${word}:${name}`;
        const fromKey = from === undefined ? null : sanitize.key(from);
        facts.push({ kind: 'channel', key, name, origin: 'found', refs: [at, ...(set ? [set] : [])], attrs: { via }, ...(fromKey === null ? {} : { why: because('destinationFromConfig', fromKey) }) });
        return { id: context.factId('channel', key), resolution: 'resolved' };
      }
      const name = sanitize.key(read.unresolved);
      if (name === null) return lost(at.path);
      const key = `channel:${word}:?${name}`;
      facts.push({ kind: 'channel', key, name, origin: 'found', resolution: 'unresolved', refs: [at], attrs: { via }, why: because(cause === 'setting' ? 'destinationNotSet' : 'destinationConstant', name) });
      return { id: context.factId('channel', key), resolution: 'unresolved' };
    };

    for (const app of apps) {
      const reach = (known: Known): boolean => app.modules.has(known.source.module) && app.bases.some((base) => base === '' || known.source.file.package === base || known.source.file.package.startsWith(`${base}.`));
      const reached = new Set(everyType.filter(reach));
      // What a reached configuration imports, or scans for, is within reach too. Followed twice, and no further.
      for (let round = 0; round < 2; round += 1) {
        const more: string[] = [];
        for (const known of [...reached]) {
          const part = partFor(known);
          if (!part || (!part.isApplication && part.stereotype !== WORD.configuration)) continue;
          for (const value of listOf(has(part.effs, 'Import')?.annotation.args.get('value'))) {
            const imported = value.is === 'class' ? index.refer(known.source, known.type.qualified, value.name).own : undefined;
            if (imported) reached.add(imported);
          }
          const scan = part.isApplication ? undefined : has(part.effs, 'ComponentScan');
          for (const key of ['value', 'basePackages']) {
            for (const value of listOf(scan?.annotation.args.get(key))) {
              const said = textIn(scan!, value);
              if (said && 'text' in said && PACKAGE.test(said.text) && !app.bases.includes(said.text)) more.push(said.text);
            }
          }
        }
        if (more.length === 0) continue;
        app.bases.push(...more);
        for (const known of everyType) if (reach(known)) reached.add(known);
      }
      const types = everyType.filter((known) => reached.has(known));
      const found = types.map(partFor).filter((part): part is Part => part !== undefined && !part.isApplication);

      // How it is organised: declared modules (Spring Modulith), else the packages directly under a
      // base package that hold a declared part. One level, by convention, and said to be one.
      const declared = new Map<string, Source>();
      for (const source of sources) {
        if (!app.modules.has(source.module) || baseName(source.path) !== 'package-info.java') continue;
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
      /** A string that may hold `${placeholders}`, read against this application's default configuration. */
      const settled = (said: Text): Settled => {
        if (said === null) return { said };
        if ('unresolved' in said) return { said, cause: 'constant' };
        // What the configuration was asked for: a fact that rests on a setting says where it was read.
        const asked: Found[] = [];
        const resolved = resolvePlaceholders(said.text, (key) => {
          const held = app.lookup(key);
          if (held) asked.push(held);
          return held?.value;
        });
        if (resolved === null) return { said: null };
        if ('unresolved' in resolved) return { said: resolved, cause: 'setting' };
        const single = said.text.startsWith('${') && said.text.indexOf('}') === said.text.length - 1 ? said.text.slice(2, -1).split(':')[0]!.trim() : undefined;
        return { said: resolved, ...(single === undefined ? {} : { from: single }), ...(asked[0] ? { set: ref(asked[0].path, asked[0].line, single) } : {}) };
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
          else if ('unresolved' in read.said) out.push({ unresolved: read.said.unresolved, cause: read.cause ?? 'constant' });
          else out.push(read.said);
        }
        return out;
      };
      /** An address as a host, when it is one in the source or in the default configuration. */
      const address = (path: string, said: Text): Address | null => {
        const read = settled(said);
        if (read.said === null) return null;
        if ('unresolved' in read.said) {
          const key = sanitize.key(read.said.unresolved);
          if (key === null) return lost(path);
          return { resolution: 'unresolved', why: because(read.cause === 'setting' ? 'addressNotSet' : 'addressConstant', key) };
        }
        const host = sanitize.urlHost(read.said.text) ?? sanitize.host(read.said.text);
        if (host === null) return lost(path);
        const from = read.from === undefined ? null : sanitize.key(read.from);
        return { host: host.host, ...(host.port === undefined ? {} : { port: host.port }), resolution: 'resolved', ...(from === null ? {} : { why: because('addressFromConfig', from) }), ...(read.set ? { read: read.set } : {}) };
      };

      /** The beans this application declares, by the type each is and by the type it is known as outside the files read. */
      const byType = new Map<Known, Bean[]>();
      const byName = new Map<string, Bean[]>();
      const register = (bean: Bean, external?: string): void => {
        if (bean.known) {
          for (const up of index.lineage(bean.known)) {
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
      const publishers: { id: string; event: Known; at: FoundRef }[] = [];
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
        const said = qualifier ? textIn(qualifier, qualifier.annotation.args.get('value')) : null;
        return said && 'text' in said ? said.text : undefined;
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
        return points;
      };

      /** The declared type of a name inside a method: a parameter of it, or a field of its class. */
      const typeOfName = (known: Known, method: JavaMethod, name: string): TypeRef | undefined => method.params.find((param) => param.name === name)?.type ?? index.field(known.type, name)?.type;
      /** What a call's argument says, when it is a string, a constant, or a field or parameter set by `@Value`. */
      const argument = (known: Known, method: JavaMethod, value: Value | undefined): Text => {
        if (value?.is === 'name' && !value.name.includes('.')) {
          // The parameter or the field itself, or the constructor parameter a field of that name is set from.
          const holders = [method.params.find((param) => param.name === value.name)?.annotations, index.field(known.type, value.name)?.annotations, ...known.type.methods.filter((other) => other.returns === undefined).map((other) => other.params.find((param) => param.name === value.name)?.annotations)];
          const injected = holders.map((annotations) => (annotations ? has(memberEffs(known, annotations), 'Value') : undefined)).find((entry) => entry !== undefined);
          if (injected) return textIn(injected, injected.annotation.args.get('value'));
          const read = textOf(index, known.source, known.type.qualified, value);
          // A parameter, a local or a field that is not a constant: worked out when it runs.
          return read !== null && 'unresolved' in read && !/^[A-Z][A-Z0-9_]*$/.test(value.name) ? null : read;
        }
        return textOf(index, known.source, known.type.qualified, value);
      };

      for (const known of types) {
        const part = partFor(known);
        const { type } = known;
        const { path } = known.source;
        if (type.kind === 'annotation' || has(effOf(known), 'Generated')) continue;
        const typeKey = `${app.key}/type:${known.fqn}`;
        const within = withinOf(known);
        const at = ref(path, type.line, type.name);
        const condition = part ? conditionOf(part.effs) : undefined;
        const transactional = !!part && (!!has(part.effs, 'Transactional') || type.methods.some((method) => has(memberEffs(known, method.annotations), 'Transactional')));
        const stereotypeName = (): string => {
          const named = part ? ['Service', 'Component', 'Repository', 'Controller', 'RestController', 'Configuration'].map((key) => has(part.effs, key)).find((entry) => entry?.direct && entry.annotation.args.has('value')) : undefined;
          const said = named ? textIn(named, named.annotation.args.get('value')) : null;
          return said && 'text' in said && said.text !== '' ? said.text : decapitalized(type.name);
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
                        if ('text' in prefix && 'text' in suffix) {
                          const endpoint = sanitize.endpoint(verb, joinPaths(prefix.text, suffix.text));
                          if (endpoint === null) lost(holder.source.path);
                          else facts.push({ kind: 'entry-point', key: `${key}/${endpoint}`, name: endpoint, origin: 'found', within: id, refs: [where] });
                          continue;
                        }
                        // A path that is not in the source as a string: named by what it would come from.
                        const open = 'unresolved' in prefix ? prefix : 'unresolved' in suffix ? suffix : undefined;
                        if (!open) continue;
                        const unresolved = open.cause === 'aliased' ? sanitize.key(`${type.name}.${method.name}`) : sanitize.key(open.unresolved);
                        if (unresolved === null) lost(holder.source.path);
                        else facts.push({ kind: 'entry-point', key: `${key}/?${method.name}:${unresolved}`, name: unresolved, origin: 'found', resolution: 'unresolved', within: id, refs: [where], why: open.cause === 'aliased' ? because('pathAliased') : because(open.cause === 'setting' ? 'pathNotSet' : 'pathConstant', unresolved) });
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
          const target = where === null || ('text' in where && where.text === '') ? undefined : address(path, where);
          if (name !== null) {
            const key = `${app.key}/client:${known.fqn}`;
            const id = context.factId('client', key);
            clients.set(known, { key, id, name, via: part.feign ? WORD.feign : WORD.httpExchange, at, within, ...(target ? { reached: target } : {}), ...(condition ? { condition } : {}) });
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
            const said = textIn(bean, listOf(bean.annotation.args.get('name') ?? bean.annotation.args.get('value'))[0]);
            const beanName = said && 'text' in said && said.text !== '' ? said.text : method.name;
            const name = nameOf(path, beanName);
            const returned = index.refer(known.source, type.qualified, method.returns.name);
            const typeName = sanitize.name(simpleName(method.returns.name));
            if (name === null) continue;
            const key = `${app.key}/bean:${known.fqn}#${method.name}`;
            const id = context.factId('component', key);
            const conditional = conditionOf(marks) ?? condition;
            facts.push({ kind: 'component', key, name, origin: 'found', ...(conditional ? { resolution: 'conditional' as const } : {}), within, refs: [ref(path, method.line, `${type.name}#${method.name}`)], attrs: { stereotype: WORD.bean, ...(typeName ? { type: typeName } : {}), ...conditional } });
            register({ id, name: beanName, primary: !!has(marks, 'Primary'), qualifiers: [qualifierOf(known, method.annotations)].filter((entry): entry is string => entry !== undefined), conditional: conditional !== undefined, ...(returned.own ? { known: returned.own } : {}) }, returned.fqn ?? simpleName(method.returns.name));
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
          const targets = values.map((value) => settled(textIn(entry, value))).map((read) => (read.said === null ? null : channel(listener.via, listener.word, read.said, read.cause, where, read.from, read.set)));
          const open = values.length === 0 || targets.some((target) => target === null);
          facts.push({ kind: 'consumer', key, name, origin: 'found', ...(open ? { resolution: 'unresolved' as const, why: because('destinationComputed') } : {}), within, refs: [where], attrs: { via: listener.via } });
          for (const to of targets) {
            if (!to) continue;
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
              const args = entry.annotation.args;
              const trigger = args.has('cron') ? WORD.cron : args.has('fixedRate') || args.has('fixedRateString') ? WORD.fixedRate : args.has('fixedDelay') || args.has('fixedDelayString') ? WORD.fixedDelay : undefined;
              if (name !== null) facts.push({ kind: 'schedule', key: `${app.key}/schedule:${known.fqn}#${method.name}`, name, origin: 'found', within, refs: [ref(path, method.line, symbol)], ...(trigger ? { attrs: { trigger } } : {}) });
            }
          }
          if (method.calls.length === 0) continue;
          const isBean = !!has(marks, 'Bean');
          /** The addresses this method builds a client with, and the `@HttpExchange` interfaces it makes a client of. */
          const built: { via: Kept; said: Text; line: number }[] = [];
          const proxied: Known[] = [];
          /** What this method sends, by how: where to, and whether any of it could not be read. */
          const sent = new Map<string, { via: Kept; where: FoundRef; to: { id: string; resolution: Resolution; at: FoundRef }[]; open: boolean; event?: string; events: Known[] }>();
          for (const call of method.calls) {
            const where = ref(path, call.line, symbol);
            const receiver = call.root === '' ? undefined : typeOfName(known, method, call.root);
            const on = (key: string): boolean => receiver !== undefined && isType(known, receiver.name, key);
            const sends = sendOf(call, on);
            if (sends) {
              let held = sent.get(sends.word);
              if (!held) sent.set(sends.word, (held = { via: sends.via, where, to: [], open: false, events: [] }));
              if (sends.word === 'event') {
                const made = call.args[0]?.is === 'new' ? call.args[0].name : undefined;
                const eventType = made === undefined ? undefined : index.refer(known.source, type.qualified, made).own;
                if (made === undefined) held.open = true;
                else held.event ??= simpleName(made);
                if (eventType) held.events.push(eventType);
                continue;
              }
              let read: Settled = settled(sends.destination === undefined ? null : argument(known, method, sends.destination));
              // A binding of Spring Cloud Stream is named in the configuration, not where it is sent to.
              if (sends.word === 'stream' && read.said && 'text' in read.said) {
                const setting = /^[A-Za-z0-9_.-]{1,120}$/.test(read.said.text) ? `spring.cloud.stream.bindings.${read.said.text}.destination` : undefined;
                const destination = setting === undefined ? undefined : app.lookup(setting);
                read = setting === undefined ? { said: null } : destination ? { said: { text: destination.value }, from: setting, set: ref(destination.path, destination.line, setting) } : { said: { unresolved: setting }, cause: 'setting' };
              }
              const to = read.said === null ? null : channel(sends.via, sends.word, read.said, read.cause, where, read.from, read.set);
              if (to) held.to.push({ ...to, at: where });
              else held.open = true;
              continue;
            }
            // Building or using an HTTP client.
            const starts = (key: string): boolean => (call.root !== '' && receiver === undefined && isType(known, call.root, key)) || (call.root === '' && call.chain[0] === key && isType(known, key, key));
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
              const relative = read !== null && 'text' in read && !read.text.includes('://') && !read.text.includes('${');
              if (use && (relative || (read === null && call.name === 'uri'))) continue;
              built.push({ via: via === 'RestClient' ? WORD.restClient : via === 'WebClient' ? WORD.webClient : WORD.restTemplate, said: read, line: call.line });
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
            // Something it sends could not be read: the producer is said to be open, and what was read still stands.
            facts.push({ kind: 'producer', key, name, origin: 'found', ...(held.open ? { resolution: 'unresolved' as const, why: because('destinationComputed') } : {}), within, refs: [held.where], attrs: { via: held.via, ...(event ? { event } : {}) } });
            for (const to of held.to) {
              links.push({ kind: 'publishes', from: id, to: to.id, origin: 'found', resolution: to.resolution, refs: [to.at] });
              flow('publishes', to, to.at);
            }
            for (const eventType of held.events) publishers.push({ id, event: eventType, at: held.where });
          }
          if (built.length === 0) continue;
          // One address and one interface made a client of, in one method: the address is that client's.
          if (proxied.length === 1 && built.length === 1) {
            const target = address(path, built[0]!.said);
            const symbolKept = sanitize.symbol(symbol);
            if (target) factoryAddress.set(proxied[0]!, { ...target, ...(target.resolution === 'resolved' && symbolKept ? { why: because('addressFromFactory', symbolKept) } : {}), read: ref(path, built[0]!.line, symbol) });
            continue;
          }
          const seen = new Set<string>();
          for (const made of built) {
            const reached: Address | null = made.said === null ? { resolution: 'unresolved', why: because('addressComputed') } : address(path, made.said);
            if (reached === null) continue;
            const target = reached.host ?? (reached.resolution === 'unresolved' ? '?' : '');
            if (seen.has(target)) continue;
            seen.add(target);
            const name = nameOf(path, isBean ? method.name : type.name);
            if (name === null) continue;
            const key = `${app.key}/client:${known.fqn}${isBean ? `#${method.name}` : ''}:${target}`;
            facts.push({ kind: 'client', key, name, origin: 'found', resolution: reached.resolution, within, refs: [ref(path, made.line, symbol), ...(reached.read ? [reached.read] : [])], attrs: { via: made.via, ...(reached.host ? { host: reached.host } : {}), ...(reached.port === undefined ? {} : { port: reached.port }) }, ...explained(reached.why) });
            links.push({ kind: 'calls', from: app.id, to: context.factId('client', key), origin: 'inferred', resolution: reached.resolution, refs: [ref(path, made.line, symbol)], why: because('declaredClient') });
          }
        }
      }

      // The declared clients, now that every method that might set an address for one has been read.
      for (const [known, client] of clients) {
        const reached: Address | undefined = client.reached ?? factoryAddress.get(known);
        const resolution: Resolution = reached?.resolution === 'unresolved' ? 'unresolved' : client.condition ? 'conditional' : 'resolved';
        facts.push({ kind: 'client', key: client.key, name: client.name, origin: 'found', resolution, within: client.within, refs: [client.at, ...(reached?.read ? [reached.read] : [])], attrs: { via: client.via, ...(reached?.host ? { host: reached.host } : {}), ...(reached?.port === undefined ? {} : { port: reached.port }), ...client.condition }, ...explained(reached?.why) });
        links.push({ kind: 'calls', from: app.id, to: client.id, origin: 'inferred', resolution, refs: [client.at], why: because('declaredClient') });
      }

      for (const held of flows.values()) links.push({ kind: held.kind, from: app.id, to: held.to, origin: 'inferred', resolution: held.resolution, refs: held.refs.slice(0, 8), why: because('withinReach') });

      // An event published and listened for in the same application, by its type.
      for (const listener of listeners) {
        const name = sanitize.name(listener.event.type.name);
        if (name === null) continue;
        for (const publisher of publishers) if (index.lineage(publisher.event).includes(listener.event)) links.push({ kind: 'consumes', from: listener.id, to: publisher.id, origin: 'inferred', refs: [listener.at], why: because('sameEvent', name) });
      }

      /* ---- what each part declares it depends on ---- */
      // Withheld when not every Java file was read: one candidate among the files read is not one candidate.
      for (const { id, known, points } of partial ? [] : asking) {
        const { path } = known.source;
        for (const point of points) {
          const where = ref(path, point.line, known.type.name);
          let asked = point.type;
          let all = false;
          const outer = simpleName(asked.name);
          if ((ONE_OF.has(outer) || ALL_OF.has(outer)) && asked.args[0] !== undefined) {
            all = ALL_OF.has(outer);
            asked = { name: asked.args[0], args: [] };
          } else if (outer === 'Map' && asked.args[1] !== undefined) {
            all = true;
            asked = { name: asked.args[1], args: [] };
          }
          const referred = index.refer(known.source, known.type.qualified, asked.name);
          const simple = simpleName(asked.name);
          const candidates = (referred.own ? byType.get(referred.own) : byName.get(referred.fqn ?? simple)) ?? [];
          const others = candidates.filter((bean) => bean.id !== id);
          if (others.length === 0) {
            // Not declared in what was read. The platform's and the framework's own types are not reported at all.
            const fqn = referred.fqn ?? (JAVA_LANG.has(simple) ? `java.lang.${simple}` : undefined);
            // Known only through a wildcard import of the platform's, or a type variable: nothing to say.
            const unnamed = fqn === undefined && (simple.length <= 2 || (referred.wild.length > 0 && referred.wild.every((pkg) => PLATFORM.some((prefix) => `${pkg}.`.startsWith(prefix)))));
            if (!referred.own && (unnamed || (fqn !== undefined && PLATFORM.some((prefix) => fqn.startsWith(prefix))))) continue;
            const key = sanitize.key(simple);
            if (key === null) lost(path);
            else links.push({ kind: 'depends', from: id, to: { unresolved: key }, origin: 'found', refs: [where], why: because(referred.own ? 'noDeclaration' : 'typeNotRead') });
            continue;
          }
          const count = others.length;
          const link = (bean: Bean, resolution: Resolution, why?: Said): void => void links.push({ kind: 'depends', from: id, to: bean.id, origin: why ? 'inferred' : 'found', resolution: resolution === 'resolved' && bean.conditional ? 'conditional' : resolution, refs: [where], ...(why ? { why } : {}) });
          if (all) {
            for (const bean of others) link(bean, 'resolved');
            continue;
          }
          if (count === 1) {
            // Its own type, declared once, is what the source says; anything else is the one that fits.
            link(others[0]!, 'resolved', others[0]!.known === referred.own && referred.own !== undefined ? undefined : because('onlyCandidate'));
            continue;
          }
          const qualified = point.qualifier === undefined ? [] : others.filter((bean) => bean.name === point.qualifier || bean.qualifiers.includes(point.qualifier!));
          const qualifier = point.qualifier === undefined ? null : sanitize.name(point.qualifier);
          const primary = others.filter((bean) => bean.primary);
          const named = others.filter((bean) => bean.name === point.name);
          const pointName = sanitize.name(point.name);
          if (qualified.length === 1 && qualifier) link(qualified[0]!, 'resolved', because('byQualifier', qualifier, count));
          else if (point.qualifier === undefined && primary.length === 1) link(primary[0]!, 'resolved', because('byPrimary', count));
          else if (point.qualifier === undefined && named.length === 1 && pointName) link(named[0]!, 'resolved', because('byName', pointName, count));
          else if (others.some((bean) => bean.conditional)) for (const bean of others) link(bean, 'conditional', because('conditionalCandidate', count));
          else for (const bean of others) link(bean, 'ambiguous', because('ambiguous', count));
        }
      }

      /* ---- what it stores ---- */
      const module = app.known.source.module;
      const starters = new Map<string, Located & { path: string }>();
      for (const starter of builds.get(module)?.starters ?? []) {
        const family = starterFamily(starter.value);
        if (family && !starters.has(family)) starters.set(family, starter);
      }
      const migrations = context.listing.paths.some((listed) => listed.startsWith(joinFolder(module, 'src/main/resources/db/migration/')))
        ? WORD.flyway
        : context.listing.paths.some((listed) => listed.startsWith(joinFolder(module, 'src/main/resources/db/changelog/')))
          ? WORD.liquibase
          : undefined;
      for (const family of Object.keys(STORES)) {
        const store = STORES[family]!;
        const set = store.keys.map((key) => [key, app.lookup(key)] as const).find(([, held]) => held !== undefined);
        const starter = starters.get(family);
        // Set only for a profile: the store holds only under it.
        let profiled: { key: string; held: Found; profile: Kept } | undefined;
        if (!set) {
          for (const config of (configs.get(module) ?? []).slice().sort((a, b) => compare(a.path, b.path))) {
            for (const each of config.file.documents) {
              const raw = config.profile ?? PROFILE_KEYS.map((key) => each.settings.get(key)?.value).find((value) => value !== undefined);
              const profile = raw === undefined ? null : sanitize.name(raw);
              const key = store.keys.find((entry) => each.settings.has(entry));
              if (profile && key && !profiled) profiled = { key, held: { value: each.settings.get(key)!.value, path: config.path, line: each.settings.get(key)!.line }, profile };
            }
          }
        }
        const from = set ? { key: set[0], held: set[1]! } : profiled;
        if (!from && !starter) continue;
        const settingKey = sanitize.key(from?.key ?? store.keys[0]!);
        if (settingKey === null) continue;
        // Under a profile, the store holds only when that profile is active, wherever it is then.
        const underProfile = !set && profiled !== undefined;
        const value = from ? resolvePlaceholders(from.held.value, (key) => app.lookup(key)?.value) : null;
        const plain = value && 'text' in value ? value.text : undefined;
        const host = plain === undefined ? null : (sanitize.urlHost(plain) ?? (family === 'jdbc' || family === 'r2dbc' || plain.includes('/') || plain.includes('@') ? null : sanitize.host(plain.split(',')[0]!)));
        // The product: the family's own, or the scheme of the address (`jdbc:postgresql:`), from this reader's list.
        const scheme = (from?.held.value ?? '').slice(0, 64).toLowerCase().match(/^(?:jdbc|r2dbc):(?:tc:|pool:)?([a-z0-9]{1,16}):/);
        const product = store.technology ?? (scheme && Object.hasOwn(PRODUCTS, scheme[1]!) ? PRODUCTS[scheme[1]!] : undefined);
        const starterName = starter ? sanitize.name(starter.value) : null;
        const key = `${app.key}/store:${family}`;
        const why = from ? (profiled && !set ? because('storeFromProfile', settingKey, profiled.profile) : scheme && product ? because('storeFromUrl', settingKey) : because('storeFromSetting', settingKey)) : starterName ? because('storeFromStarter', starterName) : undefined;
        if (!why) continue;
        // It is this application's store: what says so, and the application it is said of.
        const refs = [...(from ? [ref(from.held.path, from.held.line, from.key)] : []), ...(starter ? [ref(starter.path, starter.line, starter.value)] : []), ref(app.known.source.path, app.known.type.line, app.known.type.name)];
        facts.push({
          kind: 'store',
          key,
          name: host?.host ?? settingKey,
          origin: 'inferred',
          resolution: underProfile ? 'conditional' : host ? 'resolved' : 'unresolved',
          refs,
          attrs: { ...(product ? { technology: product } : {}), ...(host?.port === undefined ? {} : { port: host.port }), ...(underProfile ? { profile: profiled!.profile } : {}), ...(migrations && family === 'jdbc' ? { migrations } : {}) },
          why,
        });
        links.push({ kind: 'depends', from: app.id, to: context.factId('store', key), origin: 'inferred', resolution: underProfile ? 'conditional' : 'resolved', refs, why: because('declaredStore') });
      }
    }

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

/** A path a mapping names: text, or what it could not be read past and why. */
type MappedPath = { text: string } | { unresolved: string; cause: 'setting' | 'constant' | 'aliased' };

interface Client {
  key: string;
  id: string;
  name: Kept;
  via: Kept;
  at: FoundRef;
  within: string;
  reached?: Address;
  condition?: Record<string, Kept>;
}

interface Address {
  host?: Kept;
  port?: number;
  resolution: Resolution;
  why?: Said;
  /** Where the address was read, when that is not where the client is declared: a setting, a bean method. */
  read?: FoundRef;
}

/** A value read against an application's default configuration: what it says, why it is open when it is, and the setting it came from. */
interface Settled {
  said: Text;
  cause?: 'setting' | 'constant';
  /** The one setting the whole value is. */
  from?: string;
  /** Where a setting it rests on is set. */
  set?: FoundRef;
}

/** What a call sends, when what it is called on is declared as one of the framework's own senders. */
function sendOf(call: JavaCall, on: (key: string) => boolean): { via: Kept; word: string; destination?: Value } | undefined {
  if (call.name === 'send') {
    if (on('KafkaTemplate') || on('KafkaOperations')) return { via: WORD.kafka, word: 'kafka', ...optional('destination', call.args[0]) };
    if (on('StreamBridge')) return { via: WORD.stream, word: 'stream', ...optional('destination', call.args[0]) };
    return undefined;
  }
  if (call.name === 'convertAndSend') {
    // With a destination first, when there is more than the message.
    if (on('RabbitTemplate') || on('AmqpTemplate')) return { via: WORD.rabbit, word: 'rabbit', ...optional('destination', call.args.length > 1 ? call.args[0] : undefined) };
    if (on('JmsTemplate')) return { via: WORD.jms, word: 'jms', ...optional('destination', call.args.length > 1 ? call.args[0] : undefined) };
    return undefined;
  }
  if (call.name === 'publishEvent' && on('ApplicationEventPublisher')) return { via: WORD.event, word: 'event' };
  return undefined;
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
