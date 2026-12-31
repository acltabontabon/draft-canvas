import { shapeForTechnology } from '../../../document/technologyKind';
import { ALL_PRESETS, type Preset } from '../../../lib/presets';
import { clusterProduct, type ClusterProduct } from '../../../document/boundaryKinds';
import { answersName, clusterProducts, UNLISTED_TECHNOLOGIES } from '../../../lib/products';
import { DATABASE_KIND_OPTION_LABELS, QUEUE_KIND_OPTION_LABELS, SERVICE_KIND_OPTION_LABELS } from '../../../lib/nodeKindLabels';
import { GENERIC_TECHNOLOGY_ICON, technologyIcon, technologySuggestions } from '../../../nodes/technology';

/** How many technologies a search offers: a few good answers, not the catalog. */
const LIMIT = 5;

/**
 * What services are written in and built on: languages, frameworks and runtimes. None of them is a
 * shape of its own — Spring Boot is not a kind of Service the way Kafka is a kind of Queue — but
 * "a Spring Boot service" is the commonest thing a box in a diagram is, so these are offered from
 * the first letters like the technologies above, as a Service built with them. A short, curated
 * list on purpose: the catalog's other three thousand names still need typing in full.
 */
export const SERVICE_STACKS = [
  'Spring Boot', 'Node.js', 'Express', 'NestJS', 'Python', 'Django', 'Flask', 'FastAPI', 'Go', 'Rust', 'Java',
  'Kotlin', 'Ktor', 'Quarkus', '.NET', 'C#', 'Ruby on Rails', 'Ruby', 'PHP', 'Laravel', 'Elixir', 'Scala', 'TypeScript',
  'Deno', 'Bun', 'GraphQL', 'Swift',
];

const slugOf = (name: string) => {
  const icon = technologyIcon(name);
  return icon && icon !== GENERIC_TECHNOLOGY_ICON ? icon.slug : name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
};

const words = (text: string) => text.toLowerCase().split(/[^a-z0-9.+#/]+/).filter(Boolean);

function presetFor(technology: string, slug: string): { preset: Preset; known: boolean } {
  const shape = shapeForTechnology(technology);
  const base = ALL_PRESETS.find((preset) => preset.type === (shape?.type ?? 'service'))!;
  const kind = !shape
    ? undefined
    : shape.type === 'database'
      ? DATABASE_KIND_OPTION_LABELS[shape.databaseKind]
      : shape.type === 'queue'
        ? QUEUE_KIND_OPTION_LABELS[shape.queueKind]
        : SERVICE_KIND_OPTION_LABELS[shape.serviceKind];
  // Two logos share a title ("Spring"): the catalog tells them apart as "Spring (spring)", which
  // the shape has to keep to get the right logo — but nobody needs to read it in a list.
  const product = technology.endsWith(` (${slug})`) ? technology.slice(0, -slug.length - 3) : technology;
  // A product that is a cluster is offered as one too: this one is a single topic or queue in it.
  const holds = shape?.type === 'queue' ? clusterProduct(technology)?.holds : undefined;
  const name = holds ? `${product} ${holds === 'stream' ? 'topic' : 'queue'}` : product;
  return {
    known: shape !== null,
    preset: {
      id: `technology:${slug}`,
      label: name,
      type: base.type,
      shortcut: '',
      hint: kind ? `${base.label} · ${kind}` : `${base.label} · built with ${name}`,
      description: kind
        ? `A ${base.label} for ${name}, set to ${kind}, with its logo.`
        : `A ${base.label} built with ${name}, with its logo.`,
      technology,
    },
  };
}

/** Self-hosted brokers people name when they mean a topic or a queue; a managed service is a cluster first. */
const TOPIC_FIRST = new Set(['Apache Kafka', 'Redpanda', 'RabbitMQ']);

/** The first thing a cluster of a product arrives with, where it is one thing: what it carries, or a connector it runs. */
function firstInside({ holds, runs }: ClusterProduct): { word: string; holds: NonNullable<Preset['holds']> } | undefined {
  if (runs === 'connectors') return { word: 'connector', holds: { type: 'service', text: 'Source Connector', start: { serviceKind: 'worker' } } };
  if (holds === 'stream') return { word: 'topic', holds: { type: 'queue', text: 'Topic', start: { queueKind: 'stream' } } };
  if (holds === 'queue') return { word: 'queue', holds: { type: 'queue', text: 'Queue', start: { queueKind: 'queue' } } };
  return undefined;
}

/**
 * A product that runs as a cluster, as the Boundary it is: Amazon MSK holding its first topic, or
 * Amazon EKS waiting for what runs on it.
 */
function clusterPreset(name: string): Preset {
  const product = clusterProduct(name)!;
  const base = ALL_PRESETS.find((preset) => preset.type === 'group')!;
  const first = firstInside(product);
  return {
    id: `cluster:${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
    label: `${name} ${product.runs ? 'runtime' : 'cluster'}`,
    type: 'group',
    shortcut: '',
    hint: first ? `Boundary · Cluster with a ${first.word}` : 'Boundary · Cluster',
    description: first ? `A cluster of ${name}, holding its first ${first.word}. Add more from the cluster.` : `A cluster of ${name}, for what runs on it.`,
    glyph: base.id,
    technology: name,
    start: { boundaryPreset: 'cluster' },
    ...(first ? { holds: first.holds } : {}),
  };
}

/**
 * The shapes a technology's name stands for — "kafka" is a Queue that is an Apache Kafka stream,
 * "redis" a Data Store that is a cache — as presets the shape picker can arm like any other.
 *
 * Two existing tables do the work, so this adds no vocabulary of its own: the logo catalog knows
 * how a technology is spelled, and `technologyKind.ts` knows which shape and kind one is. Only
 * what that second table knows is offered freely. The catalog is thousands of brands, most of them
 * not something a diagram draws, and guessing a shape for each ("zebra" → a Service built with
 * Zebra Technologies) would bury the real answers. So a technology the table is silent about is
 * offered only when it was named outright, as what a Service is *built with*, said so in the row
 * — and not at all when `guess` is off, which the picker turns off whenever the same word names a
 * shape ("note" is a Note). The exception is `SERVICE_STACKS`: the languages and frameworks a
 * service usually is, which match from their first letters like everything else here.
 *
 * Matching is by the start of a word of the name, or an alias the catalog recognises ("postgres",
 * "k8s"): "contains these letters" finds far too much.
 */
export function technologyShapes(query: string, { guess = true }: { guess?: boolean } = {}): Preset[] {
  const typed = query.trim().toLowerCase();
  if (typed.length < 2) return [];
  const exact = technologyIcon(typed);
  const exactSlug = exact && exact !== GENERIC_TECHNOLOGY_ICON ? exact.slug : undefined;
  const first = words(typed)[0] ?? typed;
  // Every word typed where some name answers to them all ("amazon msk"); otherwise the first, so a
  // query that has gone on past the name ("kafka orders") still finds it.
  const pool = [...technologySuggestions(typed).map(({ value }) => value), ...UNLISTED_TECHNOLOGIES, ...SERVICE_STACKS];
  const whole = pool.some((name) => answersName(name, typed));
  const starts = (name: string) => (whole ? answersName(name, typed) : words(name).some((word) => word.startsWith(first)));

  const known: Preset[] = [];
  let named: Preset | null = null;
  for (const { value, icon } of technologySuggestions(typed)) {
    const isExact = icon.slug === exactSlug;
    if (!isExact && !starts(value)) continue;
    const entry = presetFor(value, icon.slug);
    if (entry.known) known.push(entry.preset);
    else if (isExact && guess && !named) named = entry.preset;
  }
  for (const name of UNLISTED_TECHNOLOGIES) {
    if (!starts(name) || known.some((preset) => preset.technology?.toLowerCase() === name.toLowerCase())) continue;
    known.push(presetFor(name, slugOf(name)).preset);
  }
  const taken = new Set([...known, ...(named ? [named] : [])].map((preset) => preset.label.toLowerCase()));
  const stacks = SERVICE_STACKS.filter((name) => starts(name) && !taken.has(name.toLowerCase())).map((name) => presetFor(name, slugOf(name)).preset);
  // What runs as a cluster is one, and is never also guessed to be a Service "built with" it.
  const asked = /\bcluster$/.test(typed) ? typed.replace(/\s*\bcluster$/, '') : typed;
  const products = asked ? clusterProducts(asked) : [];
  const clusters = products.map(clusterPreset);
  if (named && products.includes(named.technology ?? '')) named = null;
  const [after, before] = [clusters.filter((preset) => TOPIC_FIRST.has(preset.technology!) && asked === typed), clusters.filter((preset) => !TOPIC_FIRST.has(preset.technology!) || asked !== typed)];
  // One named by what was typed leads. A vendor's name alone ("amazon") names none of them, and its
  // clusters must not bury everything else it sells.
  const leads = before.length > 0 && (known.length === 0 || clusters.length <= 2) && !known.some((preset) => TOPIC_FIRST.has(preset.technology ?? ''));
  const shapes = leads ? [...before, ...known, ...after] : known.some((preset) => TOPIC_FIRST.has(preset.technology ?? '')) ? [...known.slice(0, 1), ...after, ...before, ...known.slice(1)] : [...known.slice(0, 3), ...before, ...after, ...known.slice(3)];
  // Named outright, it is what was asked for: ahead of names that merely start the same way. Then
  // what is a shape of its own, then what a Service is built with.
  return [...(named ? [named] : []), ...shapes, ...stacks].slice(0, LIMIT);
}
