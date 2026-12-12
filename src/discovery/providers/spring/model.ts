/**
 * The Java files of a source held together: which type a name in a file refers to, which
 * annotations a declaration effectively carries, and what a constant says.
 *
 * A name is resolved the way the file itself says how: an import that names it, the package it is
 * in, a type it is declared inside, a wildcard import. Nothing is guessed from a simple name: a
 * class called `KafkaTemplate` in the project's own package is the project's own, and an
 * annotation counts as Spring's only when the file imports it from Spring. A type that is not in
 * the files read is known by the name its import gives it and nothing more.
 */

import type { Annotation, JavaField, JavaFile, JavaType, Value } from './javaDeclarations';

export interface Source {
  path: string;
  file: JavaFile;
  /** The folder its build module is: what comes before `src/main/java`. `''` at the top. */
  module: string;
  /** Imports that name one type, by the simple name they bring in. */
  explicit: Map<string, string>;
  /** Packages imported whole (`a.b.*`), the first few. */
  wild: string[];
  /** Static imports of one member, by the member's name: the type it is a member of. */
  staticMembers: Map<string, string>;
  /** Types whose static members are imported whole. */
  staticWild: string[];
}

export interface Known {
  fqn: string;
  type: JavaType;
  source: Source;
}

/** What a name in a file refers to: a type in the files read, or one known only by name. */
export interface Referred {
  own?: Known;
  /** Its full name, when an import or the name itself gives it. */
  fqn?: string;
  /** The wildcard imports it could have come through, when nothing else says. */
  wild: readonly string[];
}

const MAX_WILD = 32;

export function sourceOf(path: string, module: string, file: JavaFile): Source {
  const explicit = new Map<string, string>();
  const wild: string[] = [];
  const staticMembers = new Map<string, string>();
  const staticWild: string[] = [];
  for (const entry of file.imports) {
    const dot = entry.name.lastIndexOf('.');
    if (entry.isStatic) {
      if (entry.wildcard) {
        if (staticWild.length < MAX_WILD) staticWild.push(entry.name);
      } else if (dot > 0 && !staticMembers.has(entry.name.slice(dot + 1))) staticMembers.set(entry.name.slice(dot + 1), entry.name.slice(0, dot));
    } else if (entry.wildcard) {
      if (wild.length < MAX_WILD) wild.push(entry.name);
    } else if (!explicit.has(entry.name.slice(dot + 1))) explicit.set(entry.name.slice(dot + 1), entry.name);
  }
  return { path, file, module, explicit, wild, staticMembers, staticWild };
}

/** The types of one full name: the first declared, and the first in each file and in each build module. One name declared many times is still looked up in one step. */
interface Named {
  first: Known;
  bySource: Map<Source, Known>;
  byModule: Map<string, Known>;
}

export class TypeIndex {
  private readonly byFqn = new Map<string, Named>();
  private readonly fields = new WeakMap<JavaType, Map<string, JavaField>>();
  private readonly supers = new WeakMap<Known, Known[]>();
  /** By build module, then by package: so an application looks only at the packages it reaches. */
  private readonly byPackage = new Map<string, Map<string, Known[]>>();
  readonly all: Known[] = [];

  add(source: Source): void {
    for (const type of source.file.types) {
      const fqn = source.file.package ? `${source.file.package}.${type.qualified}` : type.qualified;
      const known: Known = { fqn, type, source };
      const held = this.byFqn.get(fqn);
      if (!held) this.byFqn.set(fqn, { first: known, bySource: new Map([[source, known]]), byModule: new Map([[source.module, known]]) });
      else {
        if (!held.bySource.has(source)) held.bySource.set(source, known);
        if (!held.byModule.has(source.module)) held.byModule.set(source.module, known);
      }
      const packages = this.byPackage.get(source.module) ?? new Map<string, Known[]>();
      this.byPackage.set(source.module, packages);
      const beside = packages.get(source.file.package);
      if (beside) beside.push(known);
      else packages.set(source.file.package, [known]);
      this.all.push(known);
    }
  }

  /** The type of that full name, nearest `from`: the same file, then the same build module, then any. */
  find(fqn: string, from?: Source): Known | undefined {
    const held = this.byFqn.get(fqn);
    if (!held) return undefined;
    return (from && (held.bySource.get(from) ?? held.byModule.get(from.module))) ?? held.first;
  }

  /** The packages of a build module that hold a type, each with its types. */
  packagesOf(module: string): ReadonlyMap<string, readonly Known[]> {
    return this.byPackage.get(module) ?? NO_PACKAGES;
  }

  /** What `name` refers to where it is written: in `source`, inside the type `enclosing` (its qualified name). */
  refer(source: Source, enclosing: string | undefined, name: string): Referred {
    const pkg = source.file.package;
    const inPackage = (rest: string): string => (pkg ? `${pkg}.${rest}` : rest);
    const dot = name.indexOf('.');
    const first = dot === -1 ? name : name.slice(0, dot);
    const rest = dot === -1 ? '' : name.slice(dot);
    // A type declared inside this one, or inside one it is declared in.
    for (let outer = enclosing; outer; outer = outer.includes('.') ? outer.slice(0, outer.lastIndexOf('.')) : undefined) {
      const nested = this.find(inPackage(`${outer}.${name}`), source);
      if (nested) return { own: nested, fqn: nested.fqn, wild: [] };
      // And the enclosing type itself, by its own name.
      if (outer.slice(outer.lastIndexOf('.') + 1) === first) {
        const self = this.find(inPackage(`${outer}${rest}`), source);
        if (self) return { own: self, fqn: self.fqn, wild: [] };
      }
    }
    const imported = source.explicit.get(first);
    if (imported) {
      const fqn = `${imported}${rest}`;
      const own = this.find(fqn, source);
      return own ? { own, fqn, wild: [] } : { fqn, wild: [] };
    }
    const beside = this.find(inPackage(name), source);
    if (beside) return { own: beside, fqn: beside.fqn, wild: [] };
    for (const wildcard of source.wild) {
      const own = this.find(`${wildcard}.${name}`, source);
      if (own) return { own, fqn: own.fqn, wild: [] };
    }
    if (dot !== -1) {
      const own = this.find(name, source);
      if (own) return { own, fqn: name, wild: [] };
      // Written out in full, package first: a package starts in lower case.
      if (first.toLowerCase() === first) return { fqn: name, wild: [] };
    }
    return { wild: source.wild };
  }

  /** The field of `type` called `name`. */
  field(type: JavaType, name: string): JavaField | undefined {
    let map = this.fields.get(type);
    if (!map) {
      map = new Map();
      for (const field of type.fields) if (!map.has(field.name)) map.set(field.name, field);
      this.fields.set(type, map);
    }
    return map.get(name);
  }

  /** Every type in the files read that `known` extends or implements, however far up: itself first. Bounded. */
  lineage(known: Known): Known[] {
    const held = this.supers.get(known);
    if (held) return held;
    const out: Known[] = [known];
    const seen = new Set<Known>([known]);
    for (let at = 0; at < out.length && out.length < 64; at += 1) {
      const current = out[at]!;
      for (const ref of current.type.supers) {
        const up = this.refer(current.source, current.type.qualified, ref.name).own;
        if (up && !seen.has(up)) {
          seen.add(up);
          out.push(up);
        }
      }
    }
    this.supers.set(known, out);
    return out;
  }
}

const NO_PACKAGES: ReadonlyMap<string, readonly Known[]> = new Map();

/** The last part of a name: `Service` of `org.springframework.stereotype.Service`. */
export const simpleName = (name: string): string => name.slice(name.lastIndexOf('.') + 1);

/** Whether what a name refers to is one of `fqns`, as far as the file says: never a type of the project's own. */
export function isOneOf(referred: Referred, name: string, fqns: readonly string[]): boolean {
  if (referred.own) return false;
  if (referred.fqn !== undefined) return fqns.includes(referred.fqn);
  const simple = simpleName(name);
  return referred.wild.some((pkg) => fqns.includes(`${pkg}.${simple}`));
}

const SPRING = 'org.springframework';
const WEB = `${SPRING}.web.bind.annotation`;
const EXCHANGE = `${SPRING}.web.service.annotation`;
const CONTEXT = `${SPRING}.context.annotation`;
const STEREOTYPE = `${SPRING}.stereotype`;
const CONDITION = `${SPRING}.boot.autoconfigure.condition`;

/** The annotations this reader knows, by simple name, each with the full names it has. */
export const ANNOTATIONS: Readonly<Record<string, readonly string[]>> = {
  SpringBootApplication: [`${SPRING}.boot.autoconfigure.SpringBootApplication`],
  SpringBootConfiguration: [`${SPRING}.boot.SpringBootConfiguration`],
  EnableAutoConfiguration: [`${SPRING}.boot.autoconfigure.EnableAutoConfiguration`],
  ComponentScan: [`${CONTEXT}.ComponentScan`],
  Configuration: [`${CONTEXT}.Configuration`],
  Bean: [`${CONTEXT}.Bean`],
  Import: [`${CONTEXT}.Import`],
  Primary: [`${CONTEXT}.Primary`],
  Profile: [`${CONTEXT}.Profile`],
  Conditional: [`${CONTEXT}.Conditional`],
  Component: [`${STEREOTYPE}.Component`],
  Service: [`${STEREOTYPE}.Service`],
  Repository: [`${STEREOTYPE}.Repository`],
  Controller: [`${STEREOTYPE}.Controller`],
  RestController: [`${WEB}.RestController`],
  RequestMapping: [`${WEB}.RequestMapping`],
  GetMapping: [`${WEB}.GetMapping`],
  PostMapping: [`${WEB}.PostMapping`],
  PutMapping: [`${WEB}.PutMapping`],
  DeleteMapping: [`${WEB}.DeleteMapping`],
  PatchMapping: [`${WEB}.PatchMapping`],
  Autowired: [`${SPRING}.beans.factory.annotation.Autowired`],
  Qualifier: [`${SPRING}.beans.factory.annotation.Qualifier`],
  Value: [`${SPRING}.beans.factory.annotation.Value`],
  Inject: ['jakarta.inject.Inject', 'javax.inject.Inject'],
  KafkaListener: [`${SPRING}.kafka.annotation.KafkaListener`],
  RabbitListener: [`${SPRING}.amqp.rabbit.annotation.RabbitListener`],
  JmsListener: [`${SPRING}.jms.annotation.JmsListener`],
  SqsListener: ['io.awspring.cloud.sqs.annotation.SqsListener', 'io.awspring.cloud.messaging.listener.annotation.SqsListener', `${SPRING}.cloud.aws.messaging.listener.annotation.SqsListener`],
  EventListener: [`${SPRING}.context.event.EventListener`],
  TransactionalEventListener: [`${SPRING}.transaction.event.TransactionalEventListener`],
  ApplicationModuleListener: [`${SPRING}.modulith.events.ApplicationModuleListener`, `${SPRING}.modulith.ApplicationModuleListener`],
  Scheduled: [`${SPRING}.scheduling.annotation.Scheduled`],
  // The second is the name it had before Spring Cloud OpenFeign: an upgrade across it changes an import, not what is declared.
  FeignClient: [`${SPRING}.cloud.openfeign.FeignClient`, `${SPRING}.cloud.netflix.feign.FeignClient`],
  HttpExchange: [`${EXCHANGE}.HttpExchange`],
  GetExchange: [`${EXCHANGE}.GetExchange`],
  PostExchange: [`${EXCHANGE}.PostExchange`],
  PutExchange: [`${EXCHANGE}.PutExchange`],
  DeleteExchange: [`${EXCHANGE}.DeleteExchange`],
  PatchExchange: [`${EXCHANGE}.PatchExchange`],
  Transactional: [`${SPRING}.transaction.annotation.Transactional`, 'jakarta.transaction.Transactional', 'javax.transaction.Transactional'],
  ApplicationModule: [`${SPRING}.modulith.ApplicationModule`],
  RequiredArgsConstructor: ['lombok.RequiredArgsConstructor'],
  AllArgsConstructor: ['lombok.AllArgsConstructor'],
  Generated: ['javax.annotation.processing.Generated', 'jakarta.annotation.Generated', 'javax.annotation.Generated'],
  AliasFor: [`${SPRING}.core.annotation.AliasFor`],
  NoRepositoryBean: [`${SPRING}.data.repository.NoRepositoryBean`],
};

/** Types of the framework this reader looks for where they are used, by simple name. */
export const TYPES: Readonly<Record<string, readonly string[]>> = {
  KafkaTemplate: [`${SPRING}.kafka.core.KafkaTemplate`],
  KafkaOperations: [`${SPRING}.kafka.core.KafkaOperations`],
  StreamBridge: [`${SPRING}.cloud.stream.function.StreamBridge`],
  RabbitTemplate: [`${SPRING}.amqp.rabbit.core.RabbitTemplate`],
  AmqpTemplate: [`${SPRING}.amqp.core.AmqpTemplate`],
  JmsTemplate: [`${SPRING}.jms.core.JmsTemplate`],
  ApplicationEventPublisher: [`${SPRING}.context.ApplicationEventPublisher`],
  RestTemplate: [`${SPRING}.web.client.RestTemplate`],
  RestTemplateBuilder: [`${SPRING}.boot.web.client.RestTemplateBuilder`],
  RestClient: [`${SPRING}.web.client.RestClient`],
  WebClient: [`${SPRING}.web.reactive.function.client.WebClient`],
};

/** One of the annotations in `ANNOTATIONS` as a declaration carries it: written on it, or through an annotation of the project's own. */
export interface Effective {
  /** The simple name it is known by: `RestController`. A `ConditionalOn…` annotation is `Conditional`. */
  key: string;
  annotation: Annotation;
  /** The file it is written in: its arguments are read as that file reads them. */
  at: Source;
  /** The type its arguments are read inside, when it is written on an annotation type. */
  inside?: string;
  /** Written on the declaration itself, not reached through another annotation. */
  direct: boolean;
  /** Reached through an annotation that was given arguments and passes them on (`@AliasFor`): what they set is not followed. */
  aliased: boolean;
}

/**
 * The known annotations among `annotations`, with the ones an annotation of the project's own
 * stands for (`@ApiController` for `@RestController` and `@RequestMapping("/api")`). Composed
 * annotations are followed a few levels, each once.
 */
export function effective(index: TypeIndex, source: Source, enclosing: string | undefined, annotations: readonly Annotation[], depth = 0, seen: Set<string> = new Set()): Effective[] {
  const out: Effective[] = [];
  for (const annotation of annotations) {
    const referred = index.refer(source, enclosing, annotation.name);
    const composed = referred.own;
    if (composed) {
      if (composed.type.kind !== 'annotation' || depth >= 4 || seen.has(composed.fqn)) continue;
      seen.add(composed.fqn);
      const passesOn = annotation.args.size > 0 && composed.type.methods.some((method) => method.annotations.some((entry) => isOneOf(index.refer(composed.source, composed.type.qualified, entry.name), entry.name, ANNOTATIONS.AliasFor!)));
      for (const inner of effective(index, composed.source, composed.type.qualified, composed.type.annotations, depth + 1, seen)) out.push({ ...inner, direct: false, aliased: inner.aliased || passesOn });
      continue;
    }
    const simple = simpleName(annotation.name);
    const known = Object.hasOwn(ANNOTATIONS, simple) ? ANNOTATIONS[simple] : undefined;
    if (known && isOneOf(referred, annotation.name, known)) out.push({ key: simple, annotation, at: source, ...(enclosing === undefined ? {} : { inside: enclosing }), direct: depth === 0, aliased: false });
    else if (simple.startsWith('ConditionalOn') && isOneOf(referred, annotation.name, [`${CONDITION}.${simple}`])) out.push({ key: 'Conditional', annotation, at: source, ...(enclosing === undefined ? {} : { inside: enclosing }), direct: depth === 0, aliased: false });
  }
  return out;
}

/** A value read as text: what it says, the name of what it could not be read past, or `null` when it is not text at all. */
export type Text = { text: string } | { unresolved: string } | null;

/**
 * What `value` says where it is written: a string, a constant that is a string in the files read,
 * or strings and such constants joined. A constant that is not found, or is not a plain string,
 * is answered as its name.
 */
export function textOf(index: TypeIndex, source: Source, enclosing: string | undefined, value: Value | undefined, depth = 0): Text {
  if (!value) return null;
  if (value.is === 'string') return { text: value.value };
  if (value.is === 'name') {
    const constant = depth < 4 ? constantOf(index, source, enclosing, value.name, depth) : null;
    return constant ?? { unresolved: value.name };
  }
  if (value.is === 'concat') {
    let text = '';
    for (const part of value.parts) {
      const piece = textOf(index, source, enclosing, part, depth);
      if (piece === null || 'unresolved' in piece) return piece;
      text += piece.text;
      if (text.length > 400) return null;
    }
    return { text };
  }
  return null;
}

/** What the constant `name` says, when it is a `static final` (or an interface's) field set to text in the files read. */
function constantOf(index: TypeIndex, source: Source, enclosing: string | undefined, name: string, depth: number): Text {
  const dot = name.lastIndexOf('.');
  /** What the field of that name says; `null` when it is there and is not a constant set to text; `undefined` when there is no such field. */
  const read = (owner: Known | undefined, member: string): Text | undefined => {
    if (!owner) return undefined;
    for (const known of index.lineage(owner)) {
      const field = index.field(known.type, member);
      if (!field) continue;
      const fixed = known.type.kind === 'interface' || known.type.kind === 'annotation' || (field.modifiers.includes('static') && field.modifiers.includes('final'));
      if (!fixed || !field.value) return null;
      return textOf(index, known.source, known.type.qualified, field.value, depth + 1);
    }
    return undefined;
  };
  if (dot !== -1) return read(index.refer(source, enclosing, name.slice(0, dot)).own, name.slice(dot + 1)) ?? null;
  // Its own type and the types that one is declared in. The nearest field of the name is the one
  // meant: one that is not a constant ends the search, and nothing further out is taken for it.
  const pkg = source.file.package;
  for (let outer = enclosing; outer; outer = outer.includes('.') ? outer.slice(0, outer.lastIndexOf('.')) : undefined) {
    const found = read(index.find(pkg ? `${pkg}.${outer}` : outer, source), name);
    if (found !== undefined) return found;
  }
  const owner = source.staticMembers.get(name);
  if (owner) return read(index.find(owner, source), name) ?? null;
  for (const wildcard of source.staticWild) {
    const found = read(index.find(wildcard, source), name);
    if (found !== undefined) return found;
  }
  return null;
}

/** The values of an annotation's argument as a list: an array's items, or the one value. */
export function listOf(value: Value | undefined): Value[] {
  if (!value) return [];
  return value.is === 'array' ? value.items : [value];
}
