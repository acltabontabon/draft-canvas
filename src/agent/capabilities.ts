/**
 * `get_capabilities`: the vocabulary, compact by default, one topic at a time on request. Built from
 * the same tables the app validates against, so it can never describe a type the app refuses.
 */

import { LIMITS } from '../document/limits';
import { CONNECTOR_KINDS, EDGE_SEMANTICS } from '../document/types';
import { LEVEL_HINTS } from '../depth/level';
import { AgentError } from './errors';
import { AGENT_LIMITS } from './input';
import { READ_LIMITS } from './read';
import { FULL_TOOLS } from './schema';
import { starterIds, type AgentStarter } from './starter';
import { ELEMENT_TYPES, GROUP_KINDS, LINE_STYLE_NAMES, NOTE_FORM_NAMES, NOTE_KIND_NAMES } from './vocabulary';

/**
 * Bumped when the tools' contract changes incompatibly; additions keep it. 2: an update reaches a
 * diagram that isn't open (no NOT_ACTIVE), saved receipts carry file revisions, a duplicate title is
 * refused on create, flows keep their step ids, and `arrange` exists. 4: read_diagram no longer
 * writes the diagram as another tool's text; its `mermaid`, `plantuml` and `c4` formats are gone.
 */
export const CONTRACT_VERSION = 4;

const STARTERS_OFF = 'No starters are downloaded: they come from the optional starters gallery, which the person turns on in Draft Canvas (Starters → Load starters). Compose the diagram from elements instead.';

export const CAPABILITY_TOPICS = ['types', 'relationships', 'c4', 'flows', 'notes', 'sequences', 'starters', 'limits', 'layout', 'readability', 'resilience'] as const;

/** What each topic holds — the whole answer when no topic is asked for, so one call stays small. */
const TOPIC_INDEX: Record<(typeof CAPABILITY_TOPICS)[number], string> = {
  types: 'What each element type and boundary kind means.',
  relationships: 'Semantics, behaviours, one line per direction, reply lines, dead letters, compensation, re-pointing, pinned ends.',
  c4: 'Levels, inside views, moveInside/moveOutside, derived role and scope.',
  flows: 'Flows as presentations: order, steps, highlights, spotlights, variants.',
  notes: 'Notes, code snippets, Markdown labels and their style, attaching and detaching.',
  sequences: 'Native sequence diagrams beside the architecture: Mermaid text in, linked participants, what is and is not drawn.',
  starters: 'Starter names and categories; {starter: id} describes one.',
  limits: 'Per-request and read limits.',
  layout: 'Automatic layout, exact place and route, arrange, previews, evidence.',
  readability: 'How to send a request that reads clearly, and how to read the receipt.',
  resilience: 'Replicas, standbys and peers; roles, sets and who takes over; failure domains; replication and delivery guarantees; the standIn op; reading an outage.',
};

/**
 * `starters` is the gallery the person has downloaded (`src/gallery/`), resolved by the page: the
 * starters are no longer part of the app, so an empty list means the gallery is off or never loaded.
 */
export function capabilities(args: { topics?: unknown; starter?: unknown; tool?: unknown }, starters: readonly AgentStarter[] = []): Record<string, unknown> {
  if (args.tool !== undefined) {
    const tool = FULL_TOOLS.find((entry) => entry.name === args.tool);
    if (!tool) throw new AgentError('INVALID_INPUT', 'Unknown tool; use a name from tools/list.', { path: '/tool' });
    if (args.topics !== undefined || args.starter !== undefined) throw new AgentError('INVALID_INPUT', 'Request tool schema separately from topics or starter.');
    return { tool: tool.name, description: tool.description, inputSchema: tool.inputSchema };
  }
  // A starter with topics answers both; alone it is just the starter, as it always was.
  if (typeof args.starter === 'string' && Array.isArray(args.topics)) return { ...capabilities({ topics: args.topics }, starters), ...capabilities({ starter: args.starter }, starters) };
  if (typeof args.starter === 'string') {
    const starter = starters.find((s) => s.id === args.starter);
    if (!starter) throw new AgentError('NOT_FOUND', starters.length ? `No starter "${args.starter}".` : STARTERS_OFF);
    const ids = starterIds(starter, '');
    const { file } = starter;
    return {
      starter: {
        id: starter.id,
        name: starter.name,
        description: starter.summary,
        elements: file.nodes.map((n) => ({ key: n.id, type: n.type, label: n.text ?? null, ...(n.parentId ? { group: n.parentId } : {}) })),
        relationships: file.edges.map((e, i) => ({ id: ids.edges[i], from: e.source, to: e.target, ...(e.label ? { label: e.label } : {}) })),
        flows: file.flows.map((f, i) => ({ id: ids.flows[i], title: f.title, steps: f.steps.length })),
        note: 'Ids here are unprefixed; with starter.prefix "p-", element "api" becomes "p-api", as does every id inside its views. The request\'s own ids must differ from all of them.',
      },
    };
  }
  if (!Array.isArray(args.topics)) {
    // No topic: an index of the topics and the words most requests need. Every topic in full was
    // about 16 KB of guidance an agent mostly didn't need for the request at hand.
    return {
      contract: CONTRACT_VERSION,
      topics: TOPIC_INDEX,
      more: 'get_capabilities({topics: [names]}) returns those topics in full.',
      types: Object.keys(ELEMENT_TYPES),
      groupKinds: Object.keys(GROUP_KINDS),
      noteKinds: NOTE_FORM_NAMES,
      lineStyles: LINE_STYLE_NAMES,
      starters: starters.map((s) => s.id),
    };
  }
  const topics = new Set(args.topics.filter((t): t is (typeof CAPABILITY_TOPICS)[number] => (CAPABILITY_TOPICS as readonly unknown[]).includes(t)));
  const want = (topic: (typeof CAPABILITY_TOPICS)[number]) => topics.has(topic);
  const out: Record<string, unknown> = { contract: CONTRACT_VERSION };
  if (want('types')) {
    out.types = Object.fromEntries(Object.entries(ELEMENT_TYPES).map(([k, v]) => [k, v.summary]));
    out.groupKinds = Object.fromEntries(Object.entries(GROUP_KINDS).map(([k, v]) => [k, v.summary]));
    out.noteKinds = NOTE_KIND_NAMES;
  }
  if (want('relationships')) {
    out.relationships = {
      semantics: EDGE_SEMANTICS,
      kinds: CONNECTOR_KINDS,
      rule: 'Leave semantic out to infer it from the two element types (as the editor does). A semantic the pairing does not offer is replaced by the inferred one, with an advisory. One ordinary relationship per direction between two elements; multiple compensates actions may share that direction. No self-loops.',
      options: {
        color: 'One of the accents, like an element.',
        lineStyle: `${LINE_STYLE_NAMES.join(', ')} (stepped is the default).`,
        response: 'The reply line of a synchronous call — a person or a service calling a service, behaviour none or "sync": true draws it without a label, a string labels it ("200 Order"), false or null removes it. Reads report it the same way.',
        deliveryAttempts: 'On a dead-letter route (semantic "deadLetters"): how many attempts come first, 1–50.',
        compensation: 'A recovery is another relationship with semantic "compensates" and compensationFor naming the original relationship id in the same view. compensationName is the business action; label is its operation; compensationProtocol is http, calls or grpc; compensationDescription adds context. compensationVisible false folds its line. create_diagram, update_diagram and read_diagram all support these fields.',
      },
      repoint: 'update set.from / set.to re-points a relationship in place (swap them to reverse it): its id, label, flows and attachments stay, and an inferred meaning is inferred again for what it now connects.',
      databases: 'A connection pooler or database proxy is type database-proxy, between its callers and the database: service → database-proxy → database, one shared by every service that goes through it. Change data capture is another path: database → the connector that reads its change log (semantic cdc; a worker with technology "Debezium", or named as a CDC connector) → the topic it publishes to. It reads the database itself, never through a pooler. The runtime a connector runs in (Kafka Connect, Amazon MSK Connect) is a cluster group around it, only when the person or the source names one; a runtime or a worker alone does not say change data capture.',
      ends: 'Each end is automatic or pinned. An automatic end faces the shape it joins and follows it when a person moves shapes; ends sharing a side spread apart, and lines sharing a corridor get their own tracks. A pinned end keeps its side and point exactly, even when shapes move to face away (the line goes round). Ends the layout draws are automatic wherever the line reads no worse for it (no new bend, crossing or squeezed caption); the receipt lists any it kept pinned (pinned: [{id, end, reason}]). Pin only what the person asks for: route.from/to.',
    };
  }
  if (want('c4')) {
    out.c4 = {
      levels: LEVEL_HINTS,
      fields: 'element.description and element.technology are native C4 fields, drawn on the shape. group kind "system" is a software-system boundary.',
      views: 'A view is the top level or the inside of an element (element.inside), nested up to 3 deep: context → container → component. The focal system of a container view is the element whose inside it is.',
      lookInside: 'Only a service-like element or a (non-port) component has an inside view. To draw one for an element that has none yet, update_diagram with view.inside [its id] and an add op (level optional, e.g. "component"): the first add creates it. read_diagram with view.inside reads one (an empty one says empty: true); include ["views"] outlines every inside view in the file.',
      restructure: '{op:"moveInside", owner, ids} moves shapes one level down into owner; {op:"moveOutside", ids}, sent with view.inside, moves shapes one level up beside the owner, into the owner\'s boundary when it has room. Both keep ids; a connector across the levels meets the owner.',
      roles: 'Reads return c4.role (person, software-system, container, component, unspecified) and c4.scope (internal, external, unspecified), derived from type, level and boundary — never stored, and "unspecified" rather than a guess, with a basis saying why.',
      notSupported: 'No landscape, deployment, dynamic or code views; no relationship technology field (use semantic and label); no shared elements across views.',
    };
  }
  if (want('flows')) {
    out.flows = {
      what: 'A named, ordered walk over existing relationships (each at most once per flow). It plays in presentation mode and shows in the Flows panel.',
      order: 'Only from an order the person or the code gives; never from layout or graph shape. When the order is unclear, draw the structure and ask.',
      several: 'Separate paths (normal processing, a retry, a compensation) are separate flows. One title per view: update an existing flow instead of adding a second one with its name.',
      default: 'There is no stored default or "main" flow. layout.primaryFlow only lays that flow out as the straight main path; presenting picks the selected flow, or the only one.',
      edits: 'update set.steps keeps each step whose relationship stays (its id, caption, note, highlights, the element it goes inside and its pinned view); set.title alone leaves steps untouched.',
      presentation: 'A flow is the presentation. Each step plays its relationship with its caption; highlight lights more elements, boundaries or relationships with it (the Flows panel\'s "+ Selection"); {spotlight: [ids], caption} is a step with no relationship that frames just those — an overview to open with, a boundary, a starting state. Steps read back as update_diagram takes them; a step a person pinned a view on reads pinnedView: true, and pinnedView: false drops it. Presenting itself (and its pacing) is the person\'s, in the app.',
      acrossViews: 'inside: {shape, flow?} on a step sends the presentation into that element\'s inside view when the presenter steps on, to play the named flow of that view (or show the view as a whole), and back out to the next step. The element must be a service or a component of this view; write the inside view and its flow first, in their own request.',
      notes: 'note on a step is what the presenter wants to remember to say. It is part of the diagram: anyone who has the file or a link to it and opens the Flows panel can read it; while presenting it shows only when the presenter turns notes on, on the presenter\'s screen. Write one only when the person asks for speaker notes, never as a place to keep reasoning.',
      buildUp: 'buildUp: true on a flow keeps what each step names unseen until the presentation reaches it; what no step names is there from the start as context. For an explanation that should arrive piece by piece, when the person asks for one.',
      variants: 'variantOf names the flow this one is an alternative telling of (a failure path). One level deep: a link that would chain is left out, with an advisory.',
    };
  }
  // Its own topic: the Markdown catalogue is most of it, and a flow lookup never needs it.
  if (want('notes')) {
    out.notes = {
      kinds: `${NOTE_KIND_NAMES.join(', ')}; or "code" — a code snippet (code + language, shown as code and never run, indentation kept) — or "label", a Text label written in Markdown.`,
      labels: 'A label\'s text is Markdown, drawn on the canvas and in exports: # headings, **bold**, _italic_, ~~strike~~, `inline code`, ==highlight==, [words]{.rose} in a diagram colour, links, - lists, 1. numbered, - [ ] / - [x] tasks, > quotes, > [!NOTE] / [!TIP] / [!IMPORTANT] / [!WARNING] / [!CAUTION] callouts, | tables |, --- dividers and ```lang fenced code``` (highlighted: ts, js, java, sql, json, yaml, xml, bash, http, log, diff). A single newline is a line break. style sets its look — role (body, label, heading, title, technical), font (sans, serif, mono, hand), background (card, marker, banner, in its color), align, bold, italic, color — on a free label only (attach: false, or no about); an attached label is a chip. Use it for a readable legend, a runbook step list, a decision with its trade-offs, an API table or the snippet a box stands for — not to restate what the shapes already say.',
      attached: 'about = an element or a relationship (the default): a native attachment that moves, exports and is removed with its host; edit or remove it by the note id. A full element takes it beside instead, with an advisory. A label attaches to elements only.',
      beside: 'about = an element with attach: false: a free card laid out with it, just before it across the flow and inside its boundary — for a callout meant to be read at a glance (placement only — nothing records the link).',
      inside: 'about = a group: a member of the boundary, at its head. With attach: true, a note or snippet attaches to the boundary itself instead.',
      convert: 'update set.attach: true with about folds a free note, snippet or label onto that host; set.attach: false takes an attachment off as a free card (beside its host, or beside/inside about). The id stays either way.',
    };
  }
  if (want('sequences')) {
    out.sequences = {
      what: 'A sequence is one self-laying-out element on the canvas, beside the architecture: participants with lifelines, messages in order, replies, work in progress, conditions, loops and parallel branches. It is behaviour over time; the architecture stays the shapes and relationships. People edit it in place and present it one message at a time.',
      write: 'sequences: [{id, title, mermaid, links?}] on create_diagram or an add op. mermaid is a Mermaid sequenceDiagram: participant/actor lines (with "as" names), ->> a call, -) asynchronous, -->> a reply, + and - after the arrow for work starting and ending, create/destroy, Note over/left of/right of, box … end, and alt/else, opt, loop, par/and, critical/option, break. Nothing in it is positioned: the app lays it out and sizes it.',
      links: 'links: {participantId: elementId} makes a participant stand for an element of the same view — it takes the element\'s name, kind and technology and follows it from then on. A participant written under an element\'s own id is linked without being listed. Link the participants that are shapes in the diagram; leave the rest free.',
      order: 'Only from an order the person or the code gives, as with flows. A sequence is never derived from the layout or from which relationships exist.',
      edit: 'read_diagram returns each sequence as {id, title, mermaid, links} (mermaid left out with truncated: true when long; include ["fullText"] gives it). update set.mermaid replaces what it holds and keeps the links of participants still written under the same ids; set.title renames it; set.links re-links (null unlinks all); set.place moves it. remove by id. Edit the text a read gave in place: what Mermaid can\'t say (a participant\'s kind, technology and colour, a box\'s colour, a reference read as a "ref:" note, a blank participant or box name read as "Participant" or "Group") stays as it was wherever the text still says what the read said.',
      notDrawn: 'autonumber, rect backgrounds, participant links/properties, two-way arrows and lost messages (-x) are not drawn; a receipt advisory names what was left out. A reply answers the latest unanswered call between the same two participants.',
      versusFlows: 'A flow walks existing relationships and is the presentation of the architecture. Use a sequence when the order, replies, conditions or participants go beyond what the relationships say — a protocol, a saga, an error path.',
    };
  }
  if (want('starters')) {
    out.starters = starters.length ? starters.map((s) => ({ id: s.id, name: s.name, category: s.category })) : STARTERS_OFF;
  }
  if (want('limits')) out.limits = { ...AGENT_LIMITS, read: READ_LIMITS };
  if (want('layout')) {
    out.preview = 'preview_diagram prepares an ephemeral candidate; render_diagram can inspect it by previewId; update_diagram applies it only to its original revision and agent session. Candidates expire after 10 minutes and never enter autosave or undo.';
    out.restructure = '{op:"moveInside", owner, ids}: moves an existing subgraph inward, preserving IDs, attached notes and complete flows. Crossing connectors redirect to owner; ambiguous mixed-view flows are refused, never discarded.';
    out.evidence = 'Elements and relationships accept up to 8 evidence entries: relative path, observed/inferred basis, optional symbol, commit, line and explanation. An entry Draft Canvas read from a source the person connected also carries source (which one), dirty (its tree had uncommitted changes) and via (what read it). Send such an entry back exactly as read to keep them; on a new or changed entry they are left off, and the receipt says so. Source references are author claims, never fetched or proof of conformance.';
    out.layout = {
      direction: ['right', 'down'],
      spacing: ['compact', 'comfortable', 'spacious'],
      create: 'Fully automatic: shapes sized to their text, laid out in layers along the reading direction, connectors right-angled and straight where the layout can line them up, captions given room. A few spacings are tried and the most readable kept; words still crowded are moved along their own line; one that still fails the check (overlap, clipped text, a connector through an element, more crossings than the view can be read through) is refused, with details.recovery saying what to change. An update is refused only for what it brings in or makes worse.',
      update: 'Existing elements stay where they are unless asked (arrange, or set.place), with one exception: a step added between two connected elements (A calls it, it calls B) opens a gap for itself, and what stands past it slides along the reading direction. Nothing is laid out again, position-locked shapes stay, the receipt lists what slid under madeRoom, and layout.makeRoom: false turns it off. Other new elements are placed beside what they connect to, on the end of a row of its targets where there is one; a group grows to hold new members. If nothing fits, LAYOUT_CONSTRAINED carries suggestedOp: the arrange to add.',
      explicit:
        'Optional exact control, in view px (read_diagram include ["geometry"] gives every box, and each relationship\'s sides, path and pins — the offset of each pinned end; an end not there is automatic). An element (on add or create, or set.place on any element, group or note) takes place: {x,y} for its top-left, or {rightOf|leftOf|above|below: id, gap?, align?}, plus width/height (never below its text); a group moves with its contents, a note right beside a shape moves with it, and boundaries grow to hold what moved. A relationship takes route: {from?, to?, via?}: from/to a side (pinned at its middle), {side, offset 0-1} (pinned exactly) or "auto" (unpinned), and [x,y] points it passes through in order (a stepped line adds its right angles; the person can drag them too); set.route null makes both ends automatic and drops the bends. After moving or reordering shapes, reset affected routes or choose suitable sides unless their routes were requested. Use an explicit generous gap when spacing is requested. What is given is kept: overlapping shapes, a shape outside its boundary and clipped text are still refused, but a line or caption problem on something you placed or routed is a warning in the receipt, not a refusal. arrange with connectors tidy drops hand routes; keep leaves them. Prefer the automatic layout, then adjust what the person wants exactly.',
      arrange: '{op:"arrange", scope?, direction?, spacing?, connectors?} re-lays out existing content in place — the whole view or one group — keeping ids, notes and flows; direction defaults to the way the view already reads, and a whole-view arrange turns the other way only when that reads clearly better.',
    };
  }
  if (want('readability')) {
    // What the layout can't fix on its own because it is in the request — each rule with its reason,
    // so an agent can apply the idea to a case the rule doesn't name. Kept in step with `advice.ts`.
    out.readability = {
      order: 'List elements and relationships in reading order, entry point (the person or client) first. The layout breaks every tie by input order, so an order that follows the request path draws it as a line.',
      mainPath: 'Name the main path as a flow and pass it as layout.primaryFlow: it is laid out straight and first, and side paths (retries, failures, dead letters) yield to it.',
      boundaries: 'Group only a real boundary — a system, a domain, a deployment. A boundary is laid out as one block, so a group of external systems called from different places makes their connectors reach around each other; left ungrouped, each external sits beside its caller — hanging across the flow right under (or beside) a hub that calls it from the middle of a boundary, after the boundary when its caller ends the flow.',
      notes: 'Give every note an about. About an element or a relationship it attaches (a chip on it; stored, so a read finds it again); about a boundary, it heads the boundary. attach: false puts it beside the element instead — only for a callout meant to be read at a glance; a note that spans several shapes belongs to their boundary. A note with no about goes after the diagram, far from what it means.',
      size: 'About 15 elements is what one view reads well. Past that, draw one element for a part and put its detail in that element\'s inside view (the next C4 level): a nested domain in a container view is the usual candidate.',
      returns: 'A reply is implied by the request; draw a relationship back only when it is its own interaction (a callback, a notification). Every relationship that runs against the reading direction goes around what lies between.',
      direction: 'Leave layout.direction out unless the person asks — in create_diagram and in arrange alike: both directions are tried and the clearer one kept. "down" suits a person at the top calling one system that calls many externals. An arrange that names a direction keeps it, and an advisory says when the other reads clearly better.',
      outage: 'read_diagram outage: {element: "<element or group id in the view>", allInstances?: true} adds outage {headline, basis, affected: [{id, state}], unaffected, notes: [{kind: effect|shield|question, ids, text, open?, sources?}], flows?: [{id, state: breaks|recovery|unaffected, step?, of, text}]} — what fails if it goes down, what absorbs it, what the drawing leaves open, and for each flow the first step (counted from 1, in the flow\'s own order) that can no longer happen as drawn. Read from the drawing alone: no load, timing or likelihood. A service with replicas loses one instance unless allInstances. outage: {connector: "<relationship id>"} reads a connector down instead (both ends up, nothing travels between them; the same fields). Without element (outage: {}) it returns review: [{id, reaches, flows, affected, open, text}] for every shape whose loss changes something drawn (what reaches a person first; an order, not a severity), connectors (the same for each relationship whose loss does), oneInstanceOfSeveral and nothingElseChanges; read one of them with element or connector for its notes. A note that quotes a product\'s documented default carries sources: the vendor pages it was read from. An open question is the person\'s to decide; propose a change only when asked.',
      impact: 'read_diagram impact: {element: "<element or group id, any view>"} adds impact {basis, reaches: {ids, total}, reachedBy: {ids, total}, contains?, crossings?: [{relation, other, boundaries}], shares?: [{id, with}], flows?, openPoints?} — what a change to it touches, following the connectors as drawn through junctions and linked junctions into other views. Read from the drawing, never measured. For what fails if it stops, use outage.',
      checks: 'read_diagram include: ["checks"] adds checks {basis, counts: {error, warning, info}, findings: [{id, rule, class, severity, ids, view?, message}], more?} — what the drawing itself says is unfinished or tangled, across every view: the review findings, call loops through three or more parts, connectors that lead nowhere. A finding id is stable for the same parts. Evidence is not checked against files here.',
      proposed: 'proposed: true on an element or relationship marks a change someone proposes, drawn in the diagram it would change; it is not what exists. Mark only what the person asks to sketch as proposed, never to hide something. A relationship to or from a proposed element is proposed too, marked or not; an element drawn as existing in any view exists. read_diagram, checks, outage and impact read what exists and list what is proposed apart under proposed: {elements, relationships}; include: ["proposed"] reads the design as it would be. set.proposed: false marks it as existing again. A step\'s show: "existing" presents the design as it is (proposed drawings unseen), "proposed" with the change.',
      context: 'owner: who looks after an element, in a few words, as the person says it ("Payments team"); never a guess and never inferred from code. links: up to 5 {title?, url} web addresses (http or https only) about it, never fetched; shared by every drawing of the element. Why an element exists is its description. On an open point, set.reply: "words" adds a reply after the others, unsigned; read_diagram returns replies [{id, by?, text, at}].',
      classifications: `On an element or a group: what the person says it is, by name: {"Security zone": "CDE", "Compliance scope": "In scope"}. Any names, at most ${LIMITS.maxClassifications}; a name the diagram has keeps its spelling, so read it first and reuse them. Write only what the person, or a source they point you to, declares. Never work one out from a name, a product, a network or a neighbour; a group's is not its members', and no value means anything of itself (NCDE is not out of scope): leave out what nobody said and say it is not classified. set changes the names it is given and keeps the rest; null takes one off, classifications: null all. A read returns them. Shown on the canvas when the person asks for them.`,
      collapsed: 'Groups only, in set: true draws the boundary as one shape that says what it holds, with its connectors ending at it; false opens it. Everything in it stays: the same elements, relationships, flows and reads. For a diagram read from further away; ask before collapsing what the person is working in.',
      replicas: 'Services only: how many instances of it run, when the deployment says (replicas: 3). Drawn as a stack with ×3; an outage read (read_diagram outage) takes one instance down before all of them.',
      link: 'Junctions only: the name of a group. Junctions with the same link are one continuation point drawn in several places ("continues at A"), in one view or across inside views; people jump between them. Use it in place of a connector that would cross the whole diagram: end the line at a junction where it leaves, start it from a junction with the same link where it arrives, and give both the same short label ("A"). It adds no relationship: flows, semantics and outage reads follow drawn connectors only. A group reads as one label: junctions sharing a link in one request need the same label; set.label on any of them renames all of them, in every view; one that joins an existing group (add with link, or set.link) takes the group\'s label. link: null unlinks. read_diagram returns each junction\'s link, and linkedJunctions [{link, label, places: [{id, view}]}] says where every group on the page is drawn; query finds junctions by link too.',
      technology: 'One product as it is called, optionally with a version ("Spring Boot 3", "PostgreSQL 16", "Kafka"): that shows its logo. A mixed stack or a phrase ("Go, gRPC") has no logo: it is written under the shape beside a plain mark, a line deeper, and left as the mark alone in a view too dense for the line. Qualifiers ("modular monolith", "Java 21") go in description. A receipt names any technology that missed its logo, with the update that fixes it.',
      peers: 'Components one caller calls that also call each other (an API\'s components, one of which asks another) are laid out as one row with short hops between them when that reads better than a staircase; nothing to send for it.',
      settle: 'One create (or add) and at most one arrange is the normal path for automatic layout. Re-arranging with another spacing or direction, renaming captions or removing labels does not change what crosses — legibility.crossed names the pairs, and crossings come from which relationships exist. For a layout the person specifies, use place and route to implement it, including all nodes in one row or column. Exact positions need enough space for shapes and captions; overlapping shapes are refused.',
      trunks: 'Three or more labelled connectors leaving one shape (or reaching one) with the same meaning and kind are drawn as one trunk, each branch keeping its own caption — give them the same semantic and kind to bundle, different ones to stay apart. A trunk can share a side with other connectors. The main path never joins a trunk with other connectors; where it fans out itself (an orchestrator calling several services in turn), its own steps share one.',
      feedback: 'The create receipt reports legibility — crossings (legibility.crossed lists which pairs of relationships cross), connectors that detour or cut through a boundary they are not in, connectors no clear line could be drawn for (unresolved) and sides too crowded to give each end its own point (crowded), all by id — and what reads badly although the lines are clean: names wrapped into tall columns (stackedNames), labels or captions cut short or left out for lack of room (hiddenCaptions), boundaries that are mostly header (heavyHeaders), and a view drawn too small to read on a 1440×900 screen (smallOverview, with its scale) — for the top view, and for every inside view under legibility.views (each with its view path); an update receipt reports it for the view it changed, and leads its advisories with what the edit\'s own connectors could change (a crossing, a detour, a pin that can\'t be drawn clear), each with the op that does it. Advisories name what in the request to change, with the update_diagram ops that do it, an inside view\'s prefixed "Inside <path>:". Apply them in the same turn when they make sense, then read the receipt again.',
    };
  }
  if (want('resilience')) {
    // How to draw and read what stands in for what. Every field is what a person or a source said;
    // the rules are the outage walk's own, so an agent reads a diagram as the editor does.
    out.resilience = {
      rule: 'Draw only what the person or the source says. A role is a label, never a behaviour: an element called "primary" holds the work only if succession says so. Do not invent zones, regions, guarantees, replicas or failover. Use neutral names ("Zone A", "Zone B") unless real ones were given. What is unknown stays unsaid: leave the field out, and the outage read asks about it. Sketching a change someone proposes? Mark it proposed.',
      standIn: '{op:"standIn", for:"<element id>" | [ids], as:"replica"|"standby"|"peer", id?, in?, takesOver?, replication?, pathsFrom?} adds one the way the editor\'s own action does, placed and labelled. replica: a copy that is copied to, in no set, taking over nothing (for reading, reporting or distribution) unless takesOver: true. standby: stands in one set with its source, which holds the work; it is next in line. peer: one set, both holding the same work, nothing copied. in: a group id puts it in that boundary at the place its source has in its own; "new" makes a failure domain for it beside its source\'s (or a pair, where its source is in none); "same" puts it beside its source; left out, the first place the drawing offers (another failure domain of the same sort when one is drawn). replication: "sync" | "async" | "none"; left out, a copy is drawn where one applies and whether a write waits is not said. pathsFrom: ids of callers to draw a way from — a path held in reserve (kind "failover") for a replica or a standby, their own route for a peer. Nothing in that list is assumed for you. Several ids in for are placed as one block. Refused, with the reason, where there is no clear place without moving something.',
      fields: 'On an element: standsAs (the role as written: primary, replica, standby, leader, follower, active, passive, or your own word), standsWith (a name you choose: elements sharing it stand in for one another; replication alone never makes a set), succession ("holds" the work the others would take over | "candidate" may take it over | "never": a read-only or reporting copy; absent: nobody said, which is not "holds"), successionOrder (a candidate\'s place in line, from 1; equal or absent means "one of them, the drawing does not say which"), durability on a data store or queue ("durable" | "ephemeral"), recovery (a documented objective in the person\'s words, e.g. "RPO 5 min"; quoted, never interpreted). On a group: failureDomain (zone, region, datacenter, site, rack, host, cluster, or your own word): what fails together inside it; a group without it only groups. On a relationship: kind "failover" (a path held in reserve; condition says when), replicationMode on replicates/syncs/cdc ("sync" | "async"; absent: not said), delivery on a queue, topic or stream handing to what processes it ("at-most-once" | "at-least-once" | "exactly-once").',
      read: 'read_diagram include: ["resilience"] adds resilience {basis, sets: [{id, members: [{id, standsAs?, succession?, successionOrder?, failureDomains: [group ids, innermost first]}], sharedFailureDomain?, inOtherViews?, notSaid?}], failureDomains?, heldInReserve?, copies?: [{id, from, to, replicationMode: "sync"|"async"|"not said"}]}. sharedFailureDomain is the innermost failure domain every member sits in: redundant parts that would be lost together.',
      outage: 'read_diagram outage reads all of this. States: covering (a member already reached keeps taking the work), standing-in (said to be next in line for what is down), rerouted (its work is drawn to go to a stand-in), unsettled (a way round is drawn and the drawing does not settle it: a path with a condition, candidates with no order; neither recovered nor failed). Those that carry on are under standsIn, never affected. outage: {elements: [ids]} takes several elements or groups down at once; a group with failureDomain is a whole zone or region lost. A note with lasts: true is still true once service is back, whatever took over: a copy that had not arrived, work done twice or not at all, state that is gone. Never report an outage as recovered because something stands in: say what the headline says, and what lasts.',
      scenario: 'A flow step can be presented as an outage: down: ["<element or group ids of the view>"] on a step (relationship, spotlight or frame; at most 8; null clears it). While that step is told the view shows what the drawing says follows, read as outage reads it, and the step lights nothing of its own; its caption is shown with the outage headline under it. It is a scenario someone presents: nothing is marked as down, and read_diagram outage is still how to read it. Use it only when the person asks to present a failure; never add it to make a flow look thorough.',
      limits: 'The outage read is of one view. Where what is down stands with something drawn in another view, or is drawn again there, outage says partial: true with notRead: [{of, kind: standsWith|sameElement, ids, view}] and concludes nothing about those, either way: read that view too, and never report a partial reading as a recovery or as its absence. include resilience lists a set\'s members in other views under inOtherViews. Nothing here is runtime evidence: it is what the drawing says would happen.',
    };
  }
  return out;
}
