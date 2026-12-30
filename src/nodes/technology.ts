import type { SimpleIcon } from 'simple-icons';
import { artifactGlyphBounds, dataStoreGlyphBounds } from '../document/dataStoreGeometry';
import { clusterProduct } from '../document/boundaryKinds';
import { RAIL_SIZE, markerRail, technologyInRail } from '../document/markerRail';
import { C4_TEXT_TYPES, type DraftNode } from '../document/types';
import catalog from './technologyCatalog/index.json';
import { TECHNOLOGY_PATH_LOADERS } from './technologyCatalog/loaders';

export type TechnologyIcon = Pick<SimpleIcon, 'title' | 'slug' | 'path'>;
export type TechnologyIconSnapshot = ReadonlyMap<string, TechnologyIcon>;
export const TECHNOLOGY_ICON_COUNT = catalog.icons.length;

/** A neutral chip, drawn locally rather than borrowing a brand for an unknown technology. */
export const GENERIC_TECHNOLOGY_ICON: TechnologyIcon = {
  title: 'Custom technology',
  slug: 'generic-technology',
  path: 'M5 4h14v16H5z M7 6v12h10V6z M10 9h4v6h-4z M8 1h2v3H8z M14 1h2v3h-2z M8 20h2v3H8z M14 20h2v3h-2z M2 8h3v2H2z M2 14h3v2H2z M19 8h3v2h-3z M19 14h3v2h-3z',
};

const VERSION_SUFFIX = /\s+v?\d+(?:\.\d+)*(?:\.x)?$/i;
const cleanName = (value: string) => value.trim().toLowerCase().replace(/\s+/g, ' ');
const normalizedName = (value: string) => {
  const name = cleanName(value);
  // Brand names such as PlayStation 5 contain digits of their own, not a version suffix.
  return NAMES.has(name) ? name : name.replace(VERSION_SUFFIX, '');
};

// Names and slugs are small enough to search immediately. Artwork stays in separate local chunks.
const CATALOG = (catalog.icons as [string, string][]).map(([title, slug]): TechnologyIcon => ({ title, slug, path: GENERIC_TECHNOLOGY_ICON.path }));
let bySlug = new Map(CATALOG.map((icon) => [icon.slug, icon]));
/** Contexts retain a stable view of the artwork, so describing the same context stays pure. */
export function technologyIconSnapshot(): TechnologyIconSnapshot { return bySlug; }
const TITLE_COUNTS = new Map<string, number>();
for (const icon of CATALOG) TITLE_COUNTS.set(cleanName(icon.title), (TITLE_COUNTS.get(cleanName(icon.title)) ?? 0) + 1);
// Upstream includes unrelated brands with the same title. Keep both selectable and persist the
// disambiguator as ordinary technology text, rather than silently substituting the other logo.
const displayName = (icon: TechnologyIcon) => TITLE_COUNTS.get(cleanName(icon.title))! > 1 ? `${icon.title} (${icon.slug})` : icon.title;
const ALIASES: readonly (readonly [string, string])[] = [
  ['postgres', 'postgresql'],
  ['mongo', 'mongodb'],
  ['nodejs', 'nodedotjs'],
  ['node', 'nodedotjs'],
  ['js', 'javascript'],
  ['ts', 'typescript'],
  ['golang', 'go'],
  ['cpp', 'cplusplus'],
  ['c plus plus', 'cplusplus'],
  ['dotnet', 'dotnet'],
  ['springboot', 'springboot'],
  ['rabbit mq', 'rabbitmq'],
  ['kafka', 'apachekafka'],
  // Databricks' own products carry its mark. Delta Lake doesn't: the catalog's "Delta" is an airline.
  ['auto loader', 'databricks'],
  ['databricks sql', 'databricks'],
  ['databricks workflows', 'databricks'],
  ['delta live tables', 'databricks'],
  ['lakeflow', 'databricks'],
  ['unity catalog', 'databricks'],
  ['airflow', 'apacheairflow'],
  ['spark', 'apachespark'],
  ['bigquery', 'googlebigquery'],
  ['react.js', 'react'],
  ['reactjs', 'react'],
  ['vue', 'vuedotjs'],
  ['vuejs', 'vuedotjs'],
  ['k8s', 'kubernetes'],
  ['nextjs', 'nextdotjs'],
  ['next', 'nextdotjs'],
  ['nuxt.js', 'nuxt'],
  ['nuxtjs', 'nuxt'],
  ['nest.js', 'nestjs'],
  ['nest', 'nestjs'],
  ['fast api', 'fastapi'],
  ['rails', 'rubyonrails'],
  ['elastic search', 'elasticsearch'],
  ['open search', 'opensearch'],
  ['traefik', 'traefikproxy'],
  ['envoy', 'envoyproxy'],
  ['otel', 'opentelemetry'],
  ['gcp', 'googlecloud'],
  ['google cloud platform', 'googlecloud'],
];
const NAMES = new Map(ALIASES);
for (const icon of CATALOG) {
  if (!NAMES.has(cleanName(icon.title))) NAMES.set(cleanName(icon.title), icon.slug);
  NAMES.set(cleanName(displayName(icon)), icon.slug);
}
for (const icon of CATALOG) NAMES.set(icon.slug, icon.slug);
// Preserve the familiar first matches without restricting which brands can be found.
const COMMON = new Set(['postgresql', 'mongodb', 'nodedotjs', 'python', 'springboot', 'dotnet', 'react', 'rust', 'rabbitmq', 'redis', 'apachekafka', 'mysql', 'kubernetes', 'docker', 'elasticsearch', 'nginx']);
const loaded = new Set<string>();
const pending = new Map<string, Promise<void>>();
const listeners = new Map<string, Set<() => void>>();

export function technologyIcon(technology: string | undefined, snapshot: TechnologyIconSnapshot = bySlug): TechnologyIcon | undefined {
  if (!technology?.trim()) return undefined;
  const slug = NAMES.get(normalizedName(technology)) ?? leadingProduct(technology);
  return (slug ? snapshot.get(slug) : undefined) ?? GENERIC_TECHNOLOGY_ICON;
}

/**
 * Whether a shape's technology is written on it: it names no product with a logo of its own.
 *
 * Every technology used to be shown as a mark and nothing else, a product's logo or, for anything
 * else, one plain chip. The logo says "PostgreSQL". The chip says only that something was typed:
 * "Kotlin + Ktor", "In-house rules engine" and "COBOL on z/OS" were all the same chip, and the words
 * were in the inspector. Now they are on the shape, where there is a line for them.
 *
 * By the name, never by whether a logo has been loaded yet: a size worked out before the logo
 * arrives has to be the size after.
 */
export function technologyWritten(node: Pick<DraftNode, 'type' | 'technology'> & Partial<Pick<DraftNode, 'text'>>): boolean {
  const technology = node.technology?.trim();
  if (!technology || !(C4_TEXT_TYPES as readonly string[]).includes(node.type)) return false;
  if (NAMES.get(normalizedName(technology)) ?? leadingProduct(technology)) return false;
  // Written only where it says something the name does not: a shape called "SendGrid" (or "SendGrid
  // email") with SendGrid as its technology read "SendGrid [SendGrid]" when an agent tried it.
  return !namesTechnology(node.text, technology);
}

const plainWords = (value: string) => value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Whether `name` already says `technology`, as whole words: "SendGrid email" says "SendGrid". */
function namesTechnology(name: string | undefined, technology: string): boolean {
  const said = plainWords(technology);
  return Boolean(name && said && ` ${plainWords(name)} `.includes(` ${said} `));
}

const VERSION_WORD = /^v?\d+(?:\.\d+)*(?:\.x)?$/i;
const word = (token: string) => token.replace(/^[(\[,;:]+|[)\],;:.]+$/g, '');

/**
 * One known product, named first and given a version, with words about it after: "Spring Boot 3
 * modular monolith (Java 21)", "PostgreSQL 16 (primary)". The slug of that product, or undefined.
 * A version is required, so a name that merely starts with a brand ("Go service") stays custom; and
 * anything after it that is itself a known product ("Spring Boot 3 on Kubernetes") makes it a mixed
 * stack, which never borrows a single logo.
 */
export function leadingProduct(technology: string): string | undefined {
  const tokens = cleanName(technology).split(' ');
  for (let length = Math.min(4, tokens.length - 1); length >= 1; length -= 1) {
    const slug = NAMES.get(tokens.slice(0, length).join(' '));
    if (!slug) continue;
    const rest = tokens.slice(length).map(word).filter(Boolean);
    if (!rest[0] || !VERSION_WORD.test(rest[0])) return undefined;
    const others = rest.slice(1).filter((t) => t.length >= 3 && !VERSION_WORD.test(t));
    const mixed = others.some((t, i) => NAMES.has(t) || (i + 1 < others.length && NAMES.has(`${t} ${others[i + 1]}`)));
    return mixed ? undefined : slug;
  }
  return undefined;
}

/**
 * The catalog name of the product a technology starts with, when it would otherwise show the neutral
 * mark: what an agent should have written ("Spring Boot" for "Spring Boot modular monolith").
 * Undefined when the technology already has its logo or names no known product first.
 */
const OTHER_PRODUCTS = new Set(['react native']);

export function productNamedIn(technology: string | undefined): string | undefined {
  if (!technology?.trim() || technologyIcon(technology) !== GENERIC_TECHNOLOGY_ICON) return undefined;
  const tokens = cleanName(technology).split(' ').map(word);
  // A product of its own whose name starts with another's, with no logo here: naming the shorter one
  // would tell an agent to relabel a React Native app as React.
  if (OTHER_PRODUCTS.has(tokens.slice(0, 2).join(' '))) return undefined;
  for (let length = Math.min(4, tokens.length); length >= 1; length -= 1) {
    const slug = NAMES.get(tokens.slice(0, length).join(' '));
    const icon = slug ? CATALOG.find((entry) => entry.slug === slug) : undefined;
    // A one-letter or two-letter brand ("Go", "R") at the start of a phrase is too often a word.
    if (icon && tokens.slice(0, length).join(' ').length >= 3) return displayName(icon);
  }
  return undefined;
}

/** Unknown/custom technologies need no asset. Imports are deduplicated and failures can be retried. */
export async function loadTechnologyIcon(technology: string | undefined): Promise<TechnologyIcon | undefined> {
  const icon = technologyIcon(technology);
  if (!icon || icon === GENERIC_TECHNOLOGY_ICON || loaded.has(icon.slug)) return icon;
  const group = icon.slug[0]!;
  let request = pending.get(group);
  if (!request) {
    const loader = TECHNOLOGY_PATH_LOADERS[group];
    if (!loader) throw new Error('Technology icon asset is missing.');
    request = loader().then(({ default: paths }) => {
      const next = new Map(bySlug);
      for (const [slug, path] of Object.entries(paths)) {
        const entry = bySlug.get(slug);
        if (!entry || !path) continue;
        next.set(slug, { ...entry, path });
        loaded.add(slug);
      }
      bySlug = next;
      for (const slug of Object.keys(paths)) for (const listener of listeners.get(slug) ?? []) listener();
    }).finally(() => { pending.delete(group); });
    pending.set(group, request);
  }
  await request;
  if (!loaded.has(icon.slug)) throw new Error('Technology icon asset is incomplete.');
  return bySlug.get(icon.slug);
}

export function subscribeTechnologyIcon(technology: string | undefined, listener: () => void): () => void {
  const icon = technologyIcon(technology);
  if (!icon || icon === GENERIC_TECHNOLOGY_ICON) return () => {};
  let subscribers = listeners.get(icon.slug);
  if (!subscribers) { subscribers = new Set(); listeners.set(icon.slug, subscribers); }
  subscribers.add(listener);
  return () => {
    subscribers.delete(listener);
    if (!subscribers.size) listeners.delete(icon.slug);
  };
}

/** Preflight asynchronous image exports so even a never-opened room uses its real logos. */
export async function loadTechnologyIcons(nodes: readonly DraftNode[]): Promise<void> {
  await Promise.all([...technologiesIn(nodes)].map(loadTechnologyIcon));
}

/** Every technology these shapes are drawn with: their own, and those of a sequence's participants. */
export function technologiesIn(nodes: readonly DraftNode[]): Set<string | undefined> {
  const values = new Set<string | undefined>();
  for (const node of nodes) {
    if ((C4_TEXT_TYPES as readonly string[]).includes(node.type)) values.add(node.technology);
    else if (node.type === 'group') values.add(markTechnology(node));
    for (const participant of node.sequence?.participants ?? []) values.add(participant.technology);
  }
  return values;
}

/**
 * Whether one of a name's words starts with this: "DNS" in NextDNS, "sql" in PostgreSQL, "proxy" in
 * HAProxy and in Envoy Proxy. Letters in the middle of a word are nothing anyone was looking for:
 * "FTP" offered Softpedia, "Mobile" DS Automobiles and "REST" New Japan Pro-Wrestling.
 */
function startsAWord(name: string, query: string): boolean {
  const lower = name.toLowerCase();
  for (let at = lower.indexOf(query); at >= 0; at = lower.indexOf(query, at + 1)) {
    const before = name[at - 1] ?? ' ';
    if (!/[\p{L}\p{N}]/u.test(before)) return true;
    const capital = /\p{Lu}/u.test(name[at]!);
    // The last capital of a run opens the next word: the P of HAProxy, and not the V of AVM.
    if (capital && (!/\p{Lu}/u.test(before) || /\p{Ll}/u.test(name[at + 1] ?? ''))) return true;
  }
  return false;
}

/** Exact names/slugs and known aliases are recognized; mixed stacks never borrow a single logo. */
export function technologySuggestions(value: string): { value: string; icon: TechnologyIcon }[] {
  const query = normalizedName(value);
  const version = NAMES.has(cleanName(value)) ? '' : value.trim().match(VERSION_SUFFIX)?.[0] ?? '';
  const matches = new Map<string, number>();
  for (const [name, slug] of NAMES) {
    if (!name.includes(query)) continue;
    const rank = name === query ? 0 : name.startsWith(query) ? 1 : startsAWord(name, query) || startsAWord(bySlug.get(slug)?.title ?? '', query) ? 2 : null;
    if (rank !== null) matches.set(slug, Math.min(rank, matches.get(slug) ?? Infinity));
  }
  return CATALOG.filter((icon) => matches.has(icon.slug))
    .sort((a, b) => matches.get(a.slug)! - matches.get(b.slug)! || Number(COMMON.has(b.slug)) - Number(COMMON.has(a.slug)))
    .slice(0, 6)
    .map((icon) => ({ value: displayName(icon) + version, icon: bySlug.get(icon.slug)! }));
}

/**
 * Whether what was typed can only mean this product, so Enter may write it out in full: a name it
 * goes by, or the start of one everybody knows ("post 16"). Anything looser is the person's own
 * word, however close the list comes to it: Java has no logo here, and "Java 21" became JavaScript 21.
 */
export function meansTechnology(typed: string, icon: TechnologyIcon): boolean {
  const name = normalizedName(typed);
  if (NAMES.get(name) === icon.slug) return true;
  return name.length >= 3 && COMMON.has(icon.slug) && [...NAMES].some(([known, slug]) => slug === icon.slug && known.startsWith(name));
}

export function nodeTechnologyIcon(node: DraftNode, snapshot: TechnologyIconSnapshot = bySlug): TechnologyIcon | undefined {
  return (C4_TEXT_TYPES as readonly string[]).includes(node.type) ? technologyIcon(node.technology, snapshot) : undefined;
}

/**
 * The technology whose artwork a shape wears. Its own, except on a Boundary whose product has no
 * logo in the catalogue and runs one that does: Amazon MSK wears Kafka's, with its own name written
 * beside it. Only a Boundary: a shape keeps the plain mark it always had.
 */
export function markTechnology(node: Pick<DraftNode, 'type' | 'technology'>): string | undefined {
  return node.type === 'group' ? (clusterProduct(node.technology)?.logo ?? node.technology) : node.technology;
}

/** The logo a Boundary wears in its header in place of its kind's mark, when its product has one. */
export function boundaryLogo(node: Pick<DraftNode, 'type' | 'technology'>, snapshot: TechnologyIconSnapshot = bySlug): TechnologyIcon | undefined {
  if (node.type !== 'group' || !node.technology) return undefined;
  const icon = technologyIcon(markTechnology(node), snapshot);
  return icon === GENERIC_TECHNOLOGY_ICON ? undefined : icon;
}

/** Whether a Boundary's product is written after its title: unless the title already says it. */
export function boundaryProductWritten(node: Pick<DraftNode, 'text' | 'technology'>): string | undefined {
  const technology = node.technology?.trim();
  return technology && !namesTechnology(node.text, technology) ? technology : undefined;
}

export const TECHNOLOGY_MARK_SIZE = RAIL_SIZE;

/**
 * Where a glyph carries its technology mark: off its top-right corner, out to the right and up past
 * its top. It stood beside the glyph's right edge, level with its upper connection point, and every
 * connector into that side drew its arrowhead through the logo. Off the corner it is clear of the
 * right side's points (the first is a quarter of the way down) and of the top's (the last is inside
 * the glyph's shoulder).
 */
const GLYPH_MARK_OUT = 6;
const GLYPH_MARK_UP = TECHNOLOGY_MARK_SIZE - 6;

/** Node-local visual extent only. The mark never changes sizing, handles or routing obstacles.
 * Data Stores, Artifacts and the Services and Components drawn as a glyph attach it to their glyph;
 * every other architecture shape carries it at the corner end of its marker rail, above the
 * top-right corner (`document/markerRail.ts`). It used to sit beside the right edge, on top of the
 * label of any connector leaving that side. */
export function technologyMarkBounds(node: DraftNode, snapshot: TechnologyIconSnapshot = bySlug): { x: number; y: number; width: number; height: number } | undefined {
  if (!nodeTechnologyIcon(node, snapshot)) return undefined;
  // The same test the rail makes, so a mark drawn here never leaves its slot there empty.
  if (technologyInRail(node)) {
    const at = markerRail(node, { technology: true }).technology!;
    return { x: at.x, y: at.y, width: TECHNOLOGY_MARK_SIZE, height: TECHNOLOGY_MARK_SIZE };
  }
  const glyph = node.type === 'artifact' ? artifactGlyphBounds({ ...node, x: 0, y: 0 }) : dataStoreGlyphBounds({ ...node, x: 0, y: 0 });
  return { x: glyph.right + GLYPH_MARK_OUT, y: glyph.top - GLYPH_MARK_UP, width: TECHNOLOGY_MARK_SIZE, height: TECHNOLOGY_MARK_SIZE };
}
