import type { Accent, ActorKind, ArtifactKind, BoundaryPreset, CodeLanguage, ComponentKind, DatabaseKind, DraftNodeType, FailureDomainWord, NoteKind, QueueKind, ServiceKind, ViewLevel } from '../document/types';

/** The kind a shape offered by name starts as (`conceptPresets.ts`): "load balancer" is a Service
 *  already set to Load Balancer. Only the field of the preset's own type is read. */
export interface PresetStart {
  serviceKind?: ServiceKind;
  databaseKind?: DatabaseKind;
  queueKind?: QueueKind;
  actorKind?: ActorKind;
  componentKind?: ComponentKind;
  artifactKind?: ArtifactKind;
  boundaryPreset?: BoundaryPreset;
  /** A Boundary picked as an availability zone or a region is said to fail together: that is what the
   *  word means, and it was the word picked. Shown in Details, where it can be taken off. */
  failureDomain?: FailureDomainWord;
}

export interface Preset {
  id: string;
  label: string;
  type: DraftNodeType;
  shortcut: string;
  /** Shown in the shortcut sheet and as the ⌘K result's muted hint. */
  hint: string;
  /** The primitive's architectural definition — one sentence, the toolbar tooltip's main line. */
  description: string;
  /** Secondary "when to use this" guidance for the toolbar tooltip. Omit when the primitive needs
   *  no elaboration (e.g. Text). */
  usageHint?: string;
  accent?: Accent;
  noteKind?: NoteKind;
  language?: CodeLanguage;
  text?: string;
  /**
   * A shape offered *as* a technology (the shape picker's "kafka" → a Queue that is Apache Kafka):
   * the new shape starts with this technology and the kind it implies. The built-in presets
   * never carry one.
   */
  technology?: string;
  /** A shape offered by one of its names ("load balancer", "certificate"): the kind it starts as. */
  start?: PresetStart;
  /** What a Boundary arrives already holding: a messaging cluster comes with its first topic, since
   *  the topic is what the arrows go to. */
  holds?: { type: DraftNodeType; text: string; start?: PresetStart };
  /** The `ToolGlyph` this preset shows, when it is not the one its `id` names. */
  glyph?: string;
}

/**
 * The Arrow, listed among the shapes because that is where somebody looks for one ("arrow", "line",
 * "connector"). It is not a shape and is never placed: it has a tool of its own (`canvas/useArrowTool.ts`).
 */
export const ARROW_TOOL = {
  id: 'arrow',
  label: 'Arrow',
  shortcut: '',
  hint: 'Drag from one shape to another',
  description: 'Connects two shapes: drag from one to the other, or click one and then the other.',
  keywords: ['arrow', 'line', 'connector', 'connection', 'connect', 'link', 'edge', 'relationship', 'association', 'relation', 'wire', 'join'],
} as const;

/** Whether what was typed is a word for an arrow, from its beginning ("conn", "arrows"). */
export function namesArrow(query: string): boolean {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean).map((word) => (word.length > 3 ? word.replace(/s$/, '') : word));
  return words.length > 0 && words.every((word) => ARROW_TOOL.keywords.some((keyword) => keyword.startsWith(word)));
}

/** The toolbar tooltip's content shape — also covers Select, which isn't a `Preset` (it's
 *  `armed === null`, not a node type) but still needs the same tooltip. Kept here so every
 *  primitive's tooltip copy has one home. */
export interface PrimitiveTooltipContent {
  title: string;
  /** Omit for a conventional action (Undo, Export) that needs no teaching — `Tooltip` renders the
   *  compact density when it's absent. Every *primitive* has one. */
  description?: string;
  usageHint?: string;
  /** Space-separated key tokens, one cap each: `Esc`, `S`, `⌘ Z`. */
  shortcut?: string;
}

export function tooltipContentFor(preset: Pick<Preset, 'label' | 'description' | 'usageHint' | 'shortcut'>): PrimitiveTooltipContent {
  return {
    title: preset.label,
    description: preset.description,
    usageHint: preset.usageHint,
    shortcut: preset.shortcut,
  };
}

export const SELECT_TOOLTIP: PrimitiveTooltipContent = {
  title: 'Select',
  description: 'Select, move, resize, and edit elements.',
  shortcut: 'Esc',
};

/**
 * The entire shape vocabulary.
 *
 * It is short on purpose. A developer explaining a system reaches for a handful
 * of things over and over; a palette of three hundred shapes turns "explain the
 * idea" into "choose a shape", which is the failure mode this tool exists to
 * avoid.
 */
export const PRESETS: Preset[] = [
  {
    id: 'text',
    label: 'Text',
    type: 'text',
    shortcut: 'T',
    hint: 'Label with no box',
    description: 'Plain canvas text for labels, headings, or lightweight annotations.',
  },
  {
    id: 'note',
    label: 'Note',
    type: 'note',
    shortcut: 'N',
    hint: 'A remark, question, warning or decision',
    description: 'Capture context that is not part of the architecture itself.',
    usageHint: 'Use for assumptions, decisions, warnings, questions, or meeting notes.',
    noteKind: 'note',
  },
  {
    id: 'code',
    label: 'Code',
    type: 'code',
    shortcut: 'C',
    hint: 'Syntax-highlighted code, config or logs',
    description: 'Show a small technical artifact alongside the architecture.',
    usageHint: 'Useful for payloads, contracts, queries, configuration, or short snippets.',
    language: 'json',
  },
  {
    id: 'boundary',
    label: 'Boundary',
    type: 'group',
    shortcut: 'B',
    hint: 'A labelled container for related elements',
    description: 'Groups elements that share an architectural scope.',
    usageHint:
      'Use for systems, domains, network zones, deployment scopes, or ownership boundaries.',
  },
];

export const DEV_PRESETS: Preset[] = [
  {
    // No `text` here, deliberately — a fresh Service node's label should follow whatever
    // `serviceKind` it's created with (`document/factory.ts`'s `defaultTextFor`), starting as
    // "Service" for Generic but "API"/"Worker"/etc. for anything created pre-typed (e.g. a
    // Quick Connect preset or `insertWorkerOnEdge`). Hardcoding "Service" here would mark the
    // label `textOrigin: 'explicit'` at creation and freeze it forever — see `createNode`.
    id: 'service',
    label: 'Service',
    type: 'service',
    shortcut: 'S',
    hint: 'An application or service',
    description: 'A deployable or independently running capability.',
    usageHint: 'Use for APIs, workers, background processes, or external systems.',
  },
  {
    id: 'database',
    label: 'Data Store',
    type: 'database',
    shortcut: 'D',
    hint: 'A data store',
    description: 'Stores or serves persistent or temporary data.',
    usageHint: 'Use for databases, caches, object stores, indexes, or similar data infrastructure.',
    text: 'Data Store',
  },
  {
    id: 'queue',
    label: 'Queue',
    type: 'queue',
    shortcut: 'Q',
    hint: 'A queue, topic, or event stream',
    description: 'Asynchronous communication infrastructure between parts of the system.',
    usageHint: 'The base primitive for queues, topics, and streams — pick a kind for the specific pattern.',
  },
  {
    // No `text` here either: a fresh Actor starts as "User" from `defaultTextFor` and follows its
    // `actorKind` from there. A hardcoded "User" froze it `textOrigin: 'explicit'`, so picking
    // AI Agent or Device left a person's name on a robot or a phone.
    id: 'actor',
    label: 'Actor',
    type: 'actor',
    shortcut: 'A',
    hint: 'A person, agent or client',
    description: 'A person or external participant interacting with the system.',
    usageHint: 'Use for users, AI agents, operators, clients, organizations, or other external actors.',
  },
  {
    id: 'ellipse',
    label: 'Junction',
    type: 'ellipse',
    shortcut: 'J',
    hint: 'Where connectors branch or converge',
    description: 'A visual routing point for organizing connectors.',
    usageHint: 'Use for fan-in, fan-out, or cleaner paths — not a runtime component.',
  },
  {
    // No `text` here, for the same reason Service's fresh label follows `serviceKind` —
    // `defaultTextFor`'s "Component"/"Module"/"Adapter" table drives a fresh node's label, and a
    // hardcoded "Component" here would freeze it `textOrigin: 'explicit'` at creation.
    id: 'component',
    label: 'Component',
    type: 'component',
    shortcut: 'M',
    hint: 'A logical building block inside a boundary — not independently deployable',
    description: 'A logical part inside a larger system or service.',
    usageHint: "Use instead of Service when it isn’t independently deployable.",
    accent: 'neutral',
  },
  {
    // Not on the rail and without a key: a diagram reaches for one far less often than for the
    // shapes above, and by a more specific name ("config", "certificate") when it does. Those
    // names are `conceptPresets.ts`; this is the family they belong to, listed with the others.
    id: 'artifact',
    label: 'Artifact',
    type: 'artifact',
    shortcut: '',
    hint: 'A file, config, secret, certificate, package, schema, policy or model',
    description: 'Something a system reads, mounts, presents or is built from rather than runs.',
    usageHint: 'Use for config files, secrets and keys, certificates, libraries and images, schemas, policies, or any file that matters to the story.',
  },
  {
    id: 'sequence',
    label: 'Sequence',
    type: 'sequence',
    shortcut: 'L',
    hint: 'Who calls whom, in order',
    description: 'A sequence diagram: participants, and the messages between them from top to bottom.',
    usageHint: 'Add participants, then drag from one lifeline to another. It lays itself out.',
  },
];

export const ALL_PRESETS = [...PRESETS, ...DEV_PRESETS];

/** The built-in preset a preset draws as: itself, or the shape a technology preset is made of. */
export function basePresetFor(preset: Preset): Preset {
  // Boundary is the one built-in whose id is not its type (`group`).
  return ALL_PRESETS.find((entry) => entry.type === preset.type) ?? preset;
}

/**
 * Other words people reach for when they mean one of these — what ⌘K's "Add …" commands and the
 * toolbar's shape picker both search, so "cache" finds a Data Store in either place.
 */
export const PRESET_KEYWORDS: Record<string, string[]> = {
  text: ['label', 'caption', 'heading', 'title', 'annotation'],
  note: ['remark', 'question', 'warning', 'decision', 'sticky', 'comment'],
  code: ['snippet', 'json', 'yaml', 'sql', 'log', 'config'],
  boundary: ['container', 'system', 'domain', 'network', 'deployment', 'group', 'frame', 'zone'],
  service: ['api', 'app', 'worker', 'microservice', 'box', 'rectangle', 'block', 'square'],
  database: ['db', 'database', 'sql', 'store', 'cache', 'table'],
  queue: ['topic', 'stream', 'kafka', 'event bus', 'message'],
  actor: ['user', 'person', 'client', 'device', 'agent', 'bot'],
  ellipse: ['junction', 'branch', 'merge', 'circle'],
  // Deliberately no 'module'/'adapter' typed alone here — 'module' would compete with
  // Architecture Starters' own "Modular Monolith" alias ('modules') for the same query, and
  // "typing 'adapter' creates a Component *already set to* kind Adapter" would need `createAt`/
  // `createAtPointer` to thread a starting sub-kind through node creation, which nothing in the
  // app does today for any kind-bearing type (Service included) — out of scope for adding one new
  // node type. A user reaches Module/Adapter by adding a Component, then picking its kind in the
  // inspector, same as every other kind-bearing shape.
  component: ['building block', 'internal', 'logical component'],
  artifact: ['file', 'document', 'config', 'secret', 'key', 'certificate', 'package', 'library', 'schema', 'contract', 'policy', 'model'],
  sequence: ['sequence diagram', 'lifeline', 'participant', 'message', 'interaction', 'uml', 'call flow', 'timeline'],
};

/** Whether what was typed is exactly one of a shape's other names: "box" is a Service, whoever else is called Box. */
export function goesBy(preset: Preset, query: string): boolean {
  return (PRESET_KEYWORDS[preset.id] ?? []).includes(query.trim().toLowerCase());
}

/**
 * The shapes a search for `query` means, best first: a name that starts with it, then a name that
 * contains it, then anything else said about the shape (its other names, what it is for). Every
 * word of the query has to be found; an empty query is the whole vocabulary, in its own order.
 */
export function searchPresets(query: string): Preset[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return ALL_PRESETS;
  const ranked: { preset: Preset; rank: number; order: number }[] = [];
  ALL_PRESETS.forEach((preset, order) => {
    const name = preset.label.toLowerCase();
    const rest = [preset.hint, preset.description, preset.usageHint ?? '', ...(PRESET_KEYWORDS[preset.id] ?? [])].join(' ').toLowerCase();
    if (!words.every((word) => name.includes(word) || rest.includes(word))) return;
    const first = words[0]!;
    const rank = name.startsWith(first) ? 0 : name.includes(first) ? 1 : (PRESET_KEYWORDS[preset.id] ?? []).some((keyword) => keyword.startsWith(first)) ? 2 : 3;
    ranked.push({ preset, rank, order });
  });
  return ranked.sort((a, b) => a.rank - b.rank || a.order - b.order).map((entry) => entry.preset);
}

/**
 * The Quick Connect creation menu's option list — plain data, not JSX, so a
 * later pass can add keyboard navigation or reorder it to surface a recently
 * used type first without touching how each option renders.
 */
export const QUICK_CONNECT_PRESETS: Preset[] = [
  DEV_PRESETS.find((preset) => preset.id === 'service')!,
  DEV_PRESETS.find((preset) => preset.id === 'database')!,
  DEV_PRESETS.find((preset) => preset.id === 'queue')!,
  DEV_PRESETS.find((preset) => preset.id === 'actor')!,
];

const preset = (id: string): Preset => DEV_PRESETS.find((entry) => entry.id === id)!;

/**
 * The same menu, ordered for the altitude the view is drawn at.
 *
 * Only the order changes, and only where the view has actually been told what it is: the full set
 * stays on offer everywhere, because a data store in a system overview is a choice someone is
 * allowed to make. What a known level buys is that the first thing under the cursor is usually the
 * thing you wanted — people and systems in an overview, parts and adapters inside a component.
 */
export function quickConnectPresets(level: ViewLevel | undefined): Preset[] {
  switch (level) {
    case 'context':
      return [preset('actor'), preset('service'), preset('database'), preset('queue')];
    case 'component':
      return [preset('component'), preset('database'), preset('service'), preset('queue')];
    default:
      return QUICK_CONNECT_PRESETS;
  }
}

export function presetForShortcut(key: string): Preset | undefined {
  const upper = key.toUpperCase();
  return ALL_PRESETS.find((preset) => preset.shortcut === upper);
}
