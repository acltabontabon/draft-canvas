import { clusterHolds, technologyRead } from '../document/boundaryKinds';
import { linkedCompensations } from '../document/compensation';
import { categoryOf, type NodeCategory } from '../document/connectorSemantics';
import { displayNameFor } from '../document/factory';
import { countsInstances } from '../document/replicas';
import { copiesData, failureDomainNoun, sharedFailureDomain } from '../document/standing';
import { FAILURE_DOMAIN_WORDS, type DraftEdge, type DraftFlow, type DraftNode, type EdgeSemantic, type ReplicationMode } from '../document/types';
import { stronglyConnected } from './analyze';
import { boundaryRoleOf, trafficRoleOf } from './eligibility';
import { outageFact, sourceOf, type OutageFact, type OutageSource } from './technology';
import type { TrafficAnalysis, TrafficInteraction } from './types';

/**
 * Take one thing down and read what follows — from the drawing alone.
 *
 * No rates, no likelihoods: only what the shapes and connectors already say. A caller that waits on
 * the shape fails with it; a queue in front of it holds; a queue in front of something *failing*
 * redelivers and, where one is drawn, dead-letters; a store nothing writes to any more goes stale;
 * whatever only it fed goes quiet. What a shape is decides how it reads: a Service drawn with
 * several instances loses one before it loses all, a cache is fallen through rather than waited on,
 * a topic keeps events or doesn't according to the product it is drawn as, and a Boundary taken
 * down takes everything inside it. A connector can be taken down in a shape's place: both of its
 * ends stay up, and the same rules are applied to that one route.
 *
 * A flow is the drawing's own account of one journey through it, so the outage is read against each:
 * the first step that can no longer happen as drawn, or that it carries on.
 *
 * A failure also catches work half-done. A shape that fails on one step may already have written,
 * published or commanded on another, and a queue that redelivers runs that work again. Which came
 * first is drawn only where a flow orders the two connectors; without one the reading says "if",
 * never "has". A recovery action drawn for the earlier step is the drawn answer.
 *
 * Where the drawing stops short of an answer (no fallback, no dead-letter route, no replay, a
 * single instance) the result is a question for the person — with the edit that would answer it
 * when one exists — never a guess.
 *
 * What stands in is read the same way, from what someone said (`document/standing.ts`) and never
 * from a role word. Shapes that share a set stand in for one another: a caller that already reaches
 * another member for the same operation carries on there, a path held in reserve comes into use
 * when it leads to a member that still runs, and a member said to be next in line is drawn to take
 * over from one said to hold the work. Each is only as settled as the drawing makes it: a path
 * with a condition, several candidates with no order, or a member nobody said anything of leaves
 * the outcome open, which is its own answer and neither a recovery nor a failure. A stand-in that
 * is down, or that waits on what is down, stands in for nothing. And what was lost with the shape
 * is not given back by what takes over from it: copies that had not arrived, messages taken and
 * not finished, state that was only ever in memory are said apart (`lasts`), and stay said.
 *
 * Imports `document/` only: no React, store, canvas or DOM.
 */

/**
 * `down`: taken down. `failing`: waits on something down or failing, with no fallback drawn.
 * `degraded`: affected, but not wholly — a fallback is drawn, only one of its routes or instances
 * is hit, or the drawing doesn't say. `holding`: messaging whose consumer is down; messages wait.
 * `retrying`: messaging whose consumer is failing; deliveries come back. `catching`: where a drawn
 * fallback or dead-letter route now leads. `stale`: a store still read but no longer written.
 * `quiet`: nothing reaches it any more. `unaffected`: carries on as before.
 */
export type OutageState =
  | 'down'
  | 'failing'
  | 'degraded'
  | 'holding'
  | 'retrying'
  | 'catching'
  | 'stale'
  | 'quiet'
  | 'unaffected'
  /** Stands with what is down and takes its work over a route already drawn to it. */
  | 'covering'
  /** Said to be next in line for what is down, which was said to hold the work. */
  | 'standing-in'
  /** Its work is drawn to go to a stand-in, over a path held in reserve. */
  | 'rerouted'
  /** A way round is drawn, and the drawing does not settle whether it is taken: a condition nobody
   *  said is met, candidates with no order, a member nothing was said of. Neither recovered nor failed. */
  | 'unsettled';

/** The notes this walk has always written that stay true once what is down is back. */
const LASTING: ReadonlySet<string> = new Set(['half-done', 'repeats', 'missed', 'undelivered', 'cannot-publish', 'unheard', 'no-replay']);

/** The states that say work carries on somewhere else: never counted as something the outage harms. */
const CALM: ReadonlySet<OutageState> = new Set<OutageState>(['covering', 'standing-in', 'rerouted']);

/** Whether a state is one the outage harms, or leaves open: not down itself, not carrying on. */
export function isAffected(state: OutageState): boolean {
  return state !== 'unaffected' && state !== 'down' && !CALM.has(state);
}

/** `failing`: a call or delivery that now fails. `stopped`: nothing travels it. `recovery`: a
 *  fallback or dead-letter route the outage brings into use. */
export type OutageEdgeState =
  | 'failing'
  | 'stopped'
  | 'recovery'
  /** It led to what is down, and its work is drawn to go to a stand-in instead. */
  | 'rerouted';

/** An edit that would answer a question — applied by the editor as one ordinary, undoable step. */
export type OutageFix =
  | { kind: 'dead-letter'; queue: string }
  | { kind: 'replay'; from: string; to: string }
  | { kind: 'instances'; node: string }
  /** Say that `node` holds the work the candidates in its set would take over. */
  | { kind: 'holds'; node: string }
  /** Say that `node` can take over from `holder`, which holds the work. */
  | { kind: 'takeover'; node: string; holder: string }
  /** Draw a path held in reserve from `from` to `to`, carrying what the connector `like` does. */
  | { kind: 'failover-path'; from: string; to: string; like?: string };

export interface OutageNote {
  /** Stable for the same outage: `${kind}:${subject ids}`. */
  id: string;
  /** `effect`: what happens. `shield`: what stops it spreading. `question`: what the drawing leaves open. */
  tone: 'effect' | 'shield' | 'question';
  /** A few words to write beside `focus`. */
  note: string;
  /** One or two plain sentences, in the diagram's own names. */
  text: string;
  focus: string[];
  /** For a question: how it would read as an open point on `focus[0]`. */
  ask?: string;
  fix?: OutageFix;
  /** Where a product's documented behaviour quoted in `text` was read from. */
  sources?: OutageSource[];
  /**
   * Still true once what is down is back, or something has taken over from it: data that may not
   * have been copied, work done twice or not at all, state that is gone. Service returning never
   * clears one of these, so a reading lists them apart.
   */
  lasts?: true;
}

/**
 * What the outage does to one flow drawn over this graph. `breaks`: a step runs over a connector
 * that carries nothing, touches something down, or fails on this journey — a call into a shape
 * that is only failing breaks the flow when the flow says nothing further about that shape, or
 * when one of the steps it shows from there breaks too. `recovery`: no step breaks, and one runs
 * over a fallback or dead-letter route the outage brings into use. `unaffected`: it carries on.
 *
 * A step is counted in the flow's own order, which is the only order the drawing gives. Nothing
 * here says a later step depends on an earlier one — only which steps cannot happen as drawn.
 */
export interface OutageFlow {
  id: string;
  title: string;
  state: 'breaks' | 'recovery' | 'unaffected';
  /** The first step that cannot happen as drawn, counted from 1. Only when it breaks. */
  step?: number;
  /** How many steps the flow has. */
  of: number;
  /** A few words: "breaks at step 3 of 5". */
  note: string;
  /** One plain sentence, in the diagram's own names. */
  text: string;
}

/** What is taken down: a shape, or a Boundary and everything in it. `whole` takes every instance of
 *  a Service drawn with several; without it, one of them. With `connector`, `id` names a connector
 *  instead: both of its ends stay up, and nothing travels between them. */
export interface OutageTarget {
  id: string;
  whole?: boolean;
  connector?: boolean;
  /** More shapes and Boundaries down at the same time. Never beside `connector`. */
  also?: readonly string[];
}

export interface Outage {
  target: string;
  /** Everything taken down: `target`, then what was taken down with it. */
  targets: string[];
  /** Set when the target is a connector: the shapes that can no longer reach each other across it.
   *  One at each end, unless it is a trunk several routes share on the way into or out of a junction. */
  connector?: { from: string[]; to: string[] };
  /** The runtime shapes that are down: the target, or what its Boundary holds. None for a connector. */
  lost: string[];
  /** Set when only one of a Service's instances is down. */
  instances?: { down: number; of: number };
  headline: string;
  /** Every runtime shape that takes part, with what the outage does to it. */
  nodes: Map<string, OutageState>;
  /** Connectors the outage changes; absent means it carries on as drawn. */
  edges: Map<string, OutageEdgeState>;
  /** In the order the consequence travels: failures, then what absorbs them, then what goes quiet. */
  notes: OutageNote[];
  /** Every flow of this graph that runs over a connector, in the order they are listed. */
  flows: OutageFlow[];
  /**
   * What this reading could not read, because it is drawn in another view: parts something down
   * stands with, and other drawings of it. Absent when everything it rests on is in this view.
   * Where it is set, nothing here says those parts take over, and nothing says they do not.
   */
  elsewhere?: OutageElsewhere[];
}

/** Something a shape of the view read is tied to, drawn in another view (`resilience/sets.ts`). */
export interface OutageElsewhere {
  /** The shape of this view it is about. */
  of: string;
  /** `set`: parts it stands with. `drawing`: the same part, drawn again. */
  kind: 'set' | 'drawing';
  /** What is drawn there. */
  nodes: readonly DraftNode[];
  /** The view they are drawn in: owner ids from the document inward, `[]` for the top. */
  path: readonly string[];
  /** The shapes that own that view, outermost first. */
  owners: readonly DraftNode[];
}

/** Whoever makes this interaction holds its request open until it returns — inside a loop too: a
 *  call round one waits on its answer like any other. It used to be passed over there, so taking
 *  down what a loop of calls waits on failed none of the callers in it. */
export function waitsOn(interaction: TrafficInteraction): boolean {
  return (interaction.class === 'request' || interaction.class === 'data') && interaction.sync;
}

/**
 * Whether work travels an interaction in an outage walk: every route the analysis counts paths
 * over, and every route inside a loop that work enters. The analysis counts a loop once and gives
 * the routes inside it no paths of their own, because how often a loop repeats is what a drawing
 * doesn't say; but work goes round it all the same. The walk once followed counted routes only, so
 * whatever was reached only round a loop read as quiet whatever was taken down.
 */
export function carriesWork(analysis: TrafficAnalysis, interaction: TrafficInteraction): boolean {
  return interaction.paths.possible > 0 || (interaction.loop && (analysis.nodes.get(interaction.from)?.paths.possible ?? 0) > 0);
}

function runs(node: DraftNode): boolean {
  const role = node.type === 'group' ? boundaryRoleOf(node) : trafficRoleOf(node);
  return role === 'compute' || role === 'messaging' || role === 'data';
}

/** The runtime shapes a target stands for: itself, or its Boundary's edge and everything that runs inside.
 *  `Graph.lostBy` gives the same answer from an index, for the many targets of a review. */
export function lostBy(nodes: readonly DraftNode[], id: string): string[] {
  const target = nodes.find((node) => node.id === id);
  if (!target) return [];
  if (target.type !== 'group') return runs(target) ? [id] : [];
  const parents = new Map(nodes.map((node) => [node.id, node.parentId]));
  return nodes
    .filter((node) => {
      if (!runs(node)) return false;
      // The Boundary goes with what is in it, so whoever was drawn to its edge feels it too. Which
      // of these the drawing takes in at all is the analysis's to say.
      if (node.id === id) return true;
      // Bounded by the node count, so a malformed parent loop ends.
      for (let at = node.parentId, steps = 0; at && steps <= nodes.length; at = parents.get(at), steps += 1) if (at === id) return true;
      return false;
    })
    .map((node) => node.id);
}

/** Whether a shape is the kind of thing an outage can be read from, before any analysis. */
export function mayTakeDown(nodes: readonly DraftNode[], id: string): boolean {
  // An empty network is a frame; an empty messaging cluster still is one.
  const ids = lostBy(nodes, id);
  if (ids.length === 0) return false;
  const byId = new Map(nodes.map((node) => [node.id, node]));
  return ids.some((lost) => {
    const node = byId.get(lost)!;
    return node.type !== 'group' || boundaryRoleOf(node) === 'messaging';
  });
}

/** Whether taking this down says anything: something that runs and takes part in the drawing. */
export function canTakeDown(analysis: TrafficAnalysis, nodes: readonly DraftNode[], id: string): boolean {
  return lostBy(nodes, id).some((lost) => analysis.nodes.has(lost));
}

/** A shape as an outage names it. An unnamed dead-letter queue would otherwise read as its kind's
 *  default, "Queue". */
export function outageNameOf(node: DraftNode | undefined): string {
  if (!node) return 'Untitled';
  if (node.deliveryRole === 'dead-letter' && !node.text?.trim()) return 'the dead-letter queue';
  return displayNameFor(node) || 'Untitled';
}

/**
 * A shape as an outage names it, told apart from the others it stands with: a primary and its
 * standby are often both called "Orders DB", and a sentence that named both the same would say
 * nothing. Where another shape shares its name, the role it is labelled with is said after it. A
 * label, as written: nothing is read from the word.
 */
function namedApart(node: DraftNode | undefined, nodes: readonly DraftNode[]): string {
  const base = outageNameOf(node);
  if (!node?.standsAs) return base;
  // In its set or out of it: a replica that only copies is called what it copies as often as a
  // standby is, and "Orders DB copies to Orders DB" names neither.
  const shared = nodes.some((other) => other !== node && other.type !== 'group' && outageNameOf(other) === base);
  return shared ? `${base} (${node.standsAs})` : base;
}

/**
 * Every shape's name as `namedApart` gives it, for a reading that names them all (a review, what
 * lies elsewhere): one pass to count the names, so a large view is not compared against itself
 * once per shape.
 */
export function namesApart(nodes: readonly DraftNode[]): Map<string, string> {
  const bases = nodes.map(outageNameOf);
  const counts = new Map<string, number>();
  nodes.forEach((node, index) => {
    if (node.type !== 'group') counts.set(bases[index]!, (counts.get(bases[index]!) ?? 0) + 1);
  });
  const names = new Map<string, string>();
  nodes.forEach((node, index) => {
    const base = bases[index]!;
    // The same rule as `namedApart`: another shape, not a Boundary, under the same name.
    const others = (counts.get(base) ?? 0) - (node.type === 'group' ? 0 : 1);
    names.set(node.id, node.standsAs && others > 0 ? `${base} (${node.standsAs})` : base);
  });
  return names;
}

/** A note's `sources`, when it quotes that sentence of a product fact: spread into the note. */
function cited(fact: OutageFact | null | undefined, sentence: 'holding' | 'down'): { sources?: OutageSource[] } {
  const sources = sourceOf(fact, sentence);
  return sources ? { sources } : {};
}

const WRITES = new Set<EdgeSemantic>(['writes', 'readsWrites', 'indexes', 'ingests', 'invalidates']);
const READS = new Set<EdgeSemantic>(['reads', 'readsWrites', 'query', 'searches', 'watches']);
const QUEUES = new Set<NodeCategory>(['queue', 'deadLetter']);

export function outageOf(
  analysis: TrafficAnalysis,
  nodes: readonly DraftNode[],
  edges: readonly DraftEdge[],
  target: OutageTarget,
  flows: readonly DraftFlow[] = [],
  /** What the view's shapes are tied to in other views, where the caller has the whole file. */
  around: readonly OutageElsewhere[] = NOTHING_AROUND,
): Outage | null {
  const graph = graphOf(analysis, nodes, edges);
  const outage = readOutage(graph, flowStepsOf(flows, graph.edgeById), target, null);
  return outage && around.length > 0 ? withElsewhere(outage, nodes, around) : outage;
}

const NOTHING_AROUND: readonly OutageElsewhere[] = Object.freeze([]);

/** "the view inside Payments", or "the top view": where something else is drawn. */
export function viewNameOf(elsewhere: Pick<OutageElsewhere, 'owners'>): string {
  const owner = elsewhere.owners[elsewhere.owners.length - 1];
  return owner ? `the view inside ${outageNameOf(owner)}` : 'the top view';
}

/**
 * The same reading, saying what it did not read. A walk reads one view: connectors never cross
 * views, so nothing drawn here can take work to a stand-in drawn in another, and nothing drawn
 * there is seen. So the states stand as this view draws them, and the reading says, in its
 * headline and beside what is down, that part of what it stands with was not read. It never
 * concludes that the part elsewhere takes over, and never that it does not: a note that said
 * "so nothing does" of the members here no longer says it.
 */
function withElsewhere(outage: Outage, nodes: readonly DraftNode[], around: readonly OutageElsewhere[]): Outage {
  const lost = new Set(outage.lost);
  const elsewhere = around.filter((item) => lost.has(item.of));
  if (elsewhere.length === 0) return outage;
  const byId = new Map(nodes.map((node) => [node.id, node]));
  // Told apart among everything these sentences name, here and elsewhere: a standby drawn in
  // another view is as often called what its primary is, and "Orders DB also stands with Orders DB"
  // says nothing. Each shape is counted once: two members down that stand with the same one
  // elsewhere both list it, and counted twice it was told apart from itself ("Orders replica
  // (standby)" with no other Orders replica anywhere).
  const shapes = new Map<string, DraftNode>();
  for (const node of [...nodes, ...elsewhere.flatMap((item) => item.nodes)]) if (!shapes.has(node.id)) shapes.set(node.id, node);
  const named = namesApart([...shapes.values()]);
  const apart = (node: DraftNode) => named.get(node.id) ?? outageNameOf(node);
  const name = (id: string) => named.get(id) ?? outageNameOf(byId.get(id));
  const notes: OutageNote[] = [];
  const sentences: string[] = [];
  for (const id of outage.lost) {
    const sets = elsewhere.filter((item) => item.of === id && item.kind === 'set');
    const drawings = elsewhere.filter((item) => item.of === id && item.kind === 'drawing');
    if (sets.length > 0) {
      const names = sets.flatMap((item) => item.nodes.map(apart));
      const where = sets.length === 1 ? viewNameOf(sets[0]!) : 'other views';
      notes.push({
        id: `elsewhere:${id}`,
        tone: 'effect',
        note: 'stands with one in another view',
        text: `${name(id)} also stands with ${listOf(names)}, drawn in ${where}. This reading is of one view, so nothing here says what ${names.length === 1 ? 'it does' : 'they do'} while ${name(id)} is down.`,
        focus: [id],
      });
      sentences.push(`${listOf(names)}, drawn in ${where}, ${names.length === 1 ? 'stands' : 'stand'} with ${name(id)} and ${names.length === 1 ? 'is' : 'are'} not read here.`);
    } else if (drawings.length > 0) {
      sentences.push(`${name(id)} is drawn in ${drawings.length === 1 ? viewNameOf(drawings[0]!) : `${drawings.length} other views`} too, and what reaches it there is not read here.`);
    }
  }
  const settled = (note: OutageNote): OutageNote =>
    note.id.startsWith('never:') && elsewhere.some((item) => item.kind === 'set' && note.id === `never:${item.of}`) && note.text.endsWith(', so nothing does.')
      ? { ...note, note: 'never takes over', text: `${note.text.slice(0, -', so nothing does.'.length)}.` }
      : note;
  return {
    ...outage,
    // One sentence in the headline, however much lies elsewhere: the notes and the list say the rest.
    headline: sentences.length > 0 ? `${outage.headline} ${sentences[0]}` : outage.headline,
    notes: [...outage.notes.map(settled), ...notes],
    elsewhere,
  };
}

/** What a review keeps of a reading (`review.ts`): what the outage changes, never what carries on. */
export interface OutageGlance {
  target: string;
  connector?: { from: string[]; to: string[] };
  instances?: { down: number; of: number };
  /** Shapes it changes, other than what is down. */
  affected: number;
  /** People at the start of a chain that fails with it, in the order the reading meets them. */
  reaches: string[];
  /** Flows with a step that can no longer happen as drawn. */
  breaks: { id: string; title: string }[];
  /** Questions the drawing leaves open about it. */
  questions: number;
  /** Shapes that stand in for what is down, where any do: its loss is taken up, as drawn. */
  cover?: string[];
}

/** A whole reading, kept to what a review reads of it. */
export function glanceOf(outage: Outage, analysis: TrafficAnalysis): OutageGlance {
  let affected = 0;
  const reaches: string[] = [];
  const cover: string[] = [];
  for (const [id, state] of outage.nodes) {
    if (state === 'covering' || state === 'standing-in') cover.push(id);
    if (!isAffected(state)) continue;
    affected += 1;
    if (state === 'failing' && analysis.nodes.get(id)?.role === 'origin') reaches.push(id);
  }
  return {
    target: outage.target,
    ...(outage.connector ? { connector: outage.connector } : {}),
    ...(outage.instances ? { instances: outage.instances } : {}),
    affected,
    reaches,
    breaks: outage.flows.filter((flow) => flow.state === 'breaks').map((flow) => ({ id: flow.id, title: flow.title })),
    questions: outage.notes.filter((note) => note.tone === 'question').length,
    ...(cover.length > 0 ? { cover } : {}),
  };
}

/**
 * The outage of each shape and connector of one graph, as a review takes them down in turn.
 *
 * Each is `outageOf`'s reading of that one target, kept to what a review reads of it
 * (`glanceOf`). What does not depend on the target (the drawing's indexes, how far work reaches
 * with nothing down) is worked out once here rather than once per reading, and each reading
 * visits only what its own outage changes. A review used to read the whole graph for every shape
 * and connector, so it grew with the square of the diagram.
 */
export function outageReadings(
  analysis: TrafficAnalysis,
  nodes: readonly DraftNode[],
  edges: readonly DraftEdge[],
  flows: readonly DraftFlow[] = [],
): { lostBy: (id: string) => string[]; read: (target: OutageTarget) => OutageGlance | null } {
  const graph = graphOf(analysis, nodes, edges);
  const told = flowStepsOf(flows, graph.edgeById);
  const reach = reachOf(graph, told);
  return { lostBy: graph.lostBy, read: (target) => readOutage(graph, told, target, reach) };
}

type EdgeStates = Pick<ReadonlyMap<string, OutageEdgeState>, 'get'>;

/** Whether an interaction writes, or reads, by its connectors' semantics. */
function writesOver(item: TrafficInteraction, edgeById: ReadonlyMap<string, DraftEdge>): boolean {
  return item.edgeIds.some((id) => {
    const semantic = edgeById.get(id)?.semantic;
    return !semantic || WRITES.has(semantic);
  });
}

function readsOver(item: TrafficInteraction, edgeById: ReadonlyMap<string, DraftEdge>): boolean {
  return item.edgeIds.some((id) => {
    const semantic = edgeById.get(id)?.semantic;
    return !semantic || READS.has(semantic);
  });
}

/** What was said of the set of one thing that is down: who is left, and in which place. */
interface StandIn {
  /** It was said to hold the work the others would take over. */
  holds: boolean;
  /** The candidates still running that are first in line: one, or several with nothing to tell them apart. */
  next: string[];
  /** Candidates that are down as well. */
  fallen: string[];
  /** Members still running that were said to hold the same work. */
  peers: string[];
  /** Members still running of which nothing was said. */
  unsaid: string[];
  /** Members still running said never to take over. */
  never: string[];
}

/** One route's work taken somewhere else: by a member already reached, or over a path held in reserve. */
interface Cover {
  item: TrafficInteraction;
  /** What the route led to. */
  lost: string;
  /** What stands in for it. */
  to: string;
  /** The route the work is drawn to take instead. */
  route: TrafficInteraction;
  /** Over a path held in reserve, rather than a route already carrying work. */
  path: boolean;
  /** The drawing settles it: nothing about it is conditional or left unsaid. */
  settled: boolean;
  /** Taken back: what stood in turned out to be failing too. */
  void: boolean;
}

/** What every reading of one graph shares: indexes of the drawing, and of how work travels it. */
interface Graph {
  analysis: TrafficAnalysis;
  nodes: readonly DraftNode[];
  edges: readonly DraftEdge[];
  drawn: ReadonlyMap<string, DraftNode>;
  edgeById: ReadonlyMap<string, DraftEdge>;
  /** The interactions that carry work (`carriesWork`), in the analysis's order, and by where they
   *  arrive and leave. */
  baseline: readonly TrafficInteraction[];
  works: ReadonlySet<TrafficInteraction>;
  into: ReadonlyMap<string, TrafficInteraction[]>;
  outOf: ReadonlyMap<string, TrafficInteraction[]>;
  /** A drawn way out of a failure, by the shape it leaves: a fallback, a dead-letter route. */
  escapes: ReadonlyMap<string, TrafficInteraction[]>;
  /** Retries by caller, and failure routes by where they lead. */
  retriesFrom: (id: string) => readonly TrafficInteraction[];
  failuresInto: (id: string) => readonly TrafficInteraction[];
  /** The interactions a connector is part of, in the analysis's order. */
  carrying: (edgeId: string) => readonly TrafficInteraction[];
  /** Where an interaction comes in the analysis, so a few gathered from an index keep its order. */
  orderOf: (item: TrafficInteraction) => number;
  /** Shapes a route carrying work of its own leaves: a dead-letter queue with a replay drawn. */
  replays: (id: string) => boolean;
  lostBy: (id: string) => string[];
  /** A shape as an outage names it, remembered: a review names the same shapes again and again. */
  name: (id: string) => string;
  /** The set of stand-ins a runtime shape belongs to, and a set's runtime members as drawn. */
  setOf: (id: string) => string | undefined;
  membersOf: (set: string) => readonly string[];
  /** Paths held in reserve, by the shape they leave. */
  failovers: (id: string) => readonly TrafficInteraction[];
  /** Connectors that copy data into a shape, and out of one. */
  copiesInto: (id: string) => readonly Copy[];
  copiesOutOf: (id: string) => readonly Copy[];
}

/** One connector that copies data from a store or broker to another, as drawn. */
interface Copy {
  from: string;
  to: string;
  /** Whether a write waits for the copy; absent when nobody said. */
  mode?: ReplicationMode;
}

function graphOf(analysis: TrafficAnalysis, nodes: readonly DraftNode[], edges: readonly DraftEdge[]): Graph {
  const drawn = new Map(nodes.map((node) => [node.id, node]));
  const names = new Map<string, string>();
  const baseline = analysis.interactions.filter((item) => carriesWork(analysis, item));
  // Compensation undoes finished work; it is not somewhere a failing call can go instead.
  const compensating = new Set(edges.filter((edge) => edge.semantic === 'compensates').map((edge) => edge.id));
  // Indexed the first time they are asked for: one reading of a shape needs none of them.
  let carried: Map<string, TrafficInteraction[]> | null = null;
  let order: Map<TrafficInteraction, number> | null = null;
  let replaying: Set<string> | null = null;
  let retries: Map<string, TrafficInteraction[]> | null = null;
  let failures: Map<string, TrafficInteraction[]> | null = null;
  let sets: Map<string, string[]> | null = null;
  let reserve: Map<string, TrafficInteraction[]> | null = null;
  let copies: { into: Map<string, Copy[]>; outOf: Map<string, Copy[]> } | null = null;
  const members = () => {
    sets = new Map();
    for (const node of nodes) {
      if (!node.standsWith || !analysis.nodes.has(node.id)) continue;
      const list = sets.get(node.standsWith);
      if (list) list.push(node.id);
      else sets.set(node.standsWith, [node.id]);
    }
    return sets;
  };
  const copying = () => {
    const into = new Map<string, Copy[]>();
    const outOf = new Map<string, Copy[]>();
    for (const edge of edges) {
      if (!edge.directed || !copiesData(edge) || !analysis.nodes.has(edge.source) || !analysis.nodes.has(edge.target)) continue;
      const copy: Copy = { from: edge.source, to: edge.target, ...(edge.replicationMode ? { mode: edge.replicationMode } : {}) };
      into.set(copy.to, [...(into.get(copy.to) ?? []), copy]);
      outOf.set(copy.from, [...(outOf.get(copy.from) ?? []), copy]);
    }
    return (copies = { into, outOf });
  };
  const index = () => {
    carried = new Map();
    order = new Map();
    for (const [at, item] of analysis.interactions.entries()) {
      order.set(item, at);
      for (const id of item.edgeIds) {
        const list = carried.get(id);
        if (!list) carried.set(id, [item]);
        else if (list[list.length - 1] !== item) list.push(item);
      }
    }
    return { carried, order };
  };
  return {
    analysis,
    nodes,
    edges,
    drawn,
    edgeById: new Map(edges.map((edge) => [edge.id, edge])),
    baseline,
    works: new Set(baseline),
    into: group(baseline, (item) => item.to),
    outOf: group(baseline, (item) => item.from),
    escapes: group(
      analysis.interactions.filter((item) => item.class === 'failure' && !item.edgeIds.some((id) => compensating.has(id))),
      (item) => item.from,
    ),
    retriesFrom: (id) => (retries ??= group(analysis.interactions.filter((item) => item.class === 'retry'), (item) => item.from)).get(id) ?? [],
    failuresInto: (id) => (failures ??= group(analysis.interactions.filter((item) => item.class === 'failure'), (item) => item.to)).get(id) ?? [],
    carrying: (edgeId) => (carried ?? index().carried).get(edgeId) ?? [],
    orderOf: (item) => (order ?? index().order).get(item)!,
    replays: (id) => (replaying ??= new Set(analysis.interactions.filter((item) => !!item.workload).map((item) => item.from))).has(id),
    lostBy: insideOf(nodes, drawn),
    name: (id) => {
      let known = names.get(id);
      if (known === undefined) names.set(id, (known = namedApart(drawn.get(id), nodes)));
      return known;
    },
    setOf: (id) => {
      const set = drawn.get(id)?.standsWith;
      return set && analysis.nodes.has(id) ? set : undefined;
    },
    membersOf: (set) => (sets ?? members()).get(set) ?? [],
    failovers: (id) => (reserve ??= group(analysis.interactions.filter((item) => item.class === 'failover'), (item) => item.from)).get(id) ?? [],
    copiesInto: (id) => (copies ?? copying()).into.get(id) ?? [],
    copiesOutOf: (id) => (copies ?? copying()).outOf.get(id) ?? [],
  };
}

/**
 * `lostBy`, answered from an index of what runs inside each Boundary, built the first time a
 * Boundary is asked about. The same shapes in the same order: a shape is inside a Boundary when the
 * Boundary is among its ancestors, and a malformed parent loop ends where it repeats.
 */
function insideOf(nodes: readonly DraftNode[], drawn: ReadonlyMap<string, DraftNode>): (id: string) => string[] {
  // `lostBy` finds its target with `find`: the first of two shapes with one id, where `drawn` keeps the last.
  let first: ReadonlyMap<string, DraftNode> = drawn;
  if (drawn.size !== nodes.length) {
    const map = new Map<string, DraftNode>();
    for (const node of nodes) if (!map.has(node.id)) map.set(node.id, node);
    first = map;
  }
  let inside: Map<string, string[]> | null = null;
  const build = () => {
    const index = new Map<string, string[]>();
    const parents = new Map(nodes.map((node) => [node.id, node.parentId]));
    for (const node of nodes) {
      if (!runs(node)) continue;
      if (node.type === 'group') {
        const own = index.get(node.id);
        if (own) own.push(node.id);
        else index.set(node.id, [node.id]);
      }
      const seen = new Set<string>();
      for (let at = node.parentId; at && !seen.has(at); at = parents.get(at)) {
        seen.add(at);
        const list = index.get(at);
        if (list) list.push(node.id);
        else index.set(at, [node.id]);
      }
    }
    return index;
  };
  return (id) => {
    const target = first.get(id);
    if (!target) return [];
    if (target.type !== 'group') return runs(target) ? [id] : [];
    inside ??= build();
    return inside.get(id)?.slice() ?? [];
  };
}

/**
 * How far work travels with nothing down: what each reading of a review starts from, so it need
 * only work out what its own outage changes. Work reaches the reached shapes part by part: a loop
 * is one part (what reaches one of its shapes reaches them all, round the loop), every other shape
 * a part of its own, and work only ever runs on from a part to a later one. So a part stays reached
 * while any route still arrives at it from a part that is, unless something inside it is down or
 * severed; that part alone is walked again.
 */
interface Reach {
  /** Reached from an entry point, with nothing down. */
  reached: ReadonlySet<string>;
  /** Each reached shape's part, numbered so work only runs to a later one, and each part's shapes. */
  part: ReadonlyMap<string, number>;
  members: readonly (readonly string[])[];
  /** How many routes carrying work arrive at each part from reached shapes outside it. */
  arrivals: readonly number[];
  /** Shapes that take part but no route walked from an entry point arrives at: quiet in every
   *  reading that says nothing else of them. */
  unreached: ReadonlySet<string>;
  /** Stores step 5 would find stale with nothing down: every writer unreached, a reader not. */
  stale: ReadonlySet<string>;
  entries: ReadonlySet<string>;
  /** Where each route that carries work comes among them: step 5 marks them in this order. */
  routeOrder: ReadonlyMap<TrafficInteraction, number>;
  /** Whether each flow breaks with nothing down (on what the unreached shapes stop), and which
   *  flows a connector or a shape is part of: a reading reads again only the flows it touches. */
  breaks: readonly boolean[];
  flowsOver: ReadonlyMap<string, number[]>;
  flowsAt: ReadonlyMap<string, number[]>;
}

function reachOf(graph: Graph, flows: readonly FlowSteps[]): Reach {
  const { analysis, baseline, outOf, into, edgeById } = graph;
  const reached = new Set<string>();
  const pending = [...analysis.entries];
  for (let head = 0; head < pending.length; head += 1) {
    const at = pending[head]!;
    if (reached.has(at)) continue;
    reached.add(at);
    for (const item of outOf.get(at) ?? []) pending.push(item.to);
  }
  const { components, componentOf: part } = stronglyConnected([...reached], outOf);
  const arrivals = components.map(() => 0);
  for (const item of baseline) {
    if (!reached.has(item.from)) continue;
    const to = part.get(item.to)!;
    if (part.get(item.from) !== to) arrivals[to]! += 1;
  }
  const unreached = new Set<string>();
  for (const id of analysis.nodes.keys()) if (takesPartIn(analysis, id) && !reached.has(id)) unreached.add(id);
  const stale = new Set<string>();
  for (const node of analysis.nodes.values()) {
    if (node.role !== 'data' || !takesPartIn(analysis, node.id) || unreached.has(node.id)) continue;
    const arrivals = (into.get(node.id) ?? []).filter((item) => item.class === 'data');
    const writing = arrivals.filter((item) => writesOver(item, edgeById));
    if (
      writing.length > 0 &&
      arrivals.some((item) => readsOver(item, edgeById) && !unreached.has(item.from)) &&
      writing.every((item) => unreached.has(item.from))
    ) stale.add(node.id);
  }
  // With nothing down, step 5 stops what leaves an unreached shape, and nothing else.
  const stopped = new Set<string>();
  for (const id of unreached) for (const item of outOf.get(id) ?? []) for (const edgeId of item.edgeIds) stopped.add(edgeId);
  const still = { get: (id: string) => (stopped.has(id) ? ('stopped' as const) : undefined) };
  const breaks = flows.map((flow) => flowBreaks(flow, still, new Set()));
  const flowsOver = new Map<string, number[]>();
  const flowsAt = new Map<string, number[]>();
  const add = (map: Map<string, number[]>, id: string, index: number) => {
    const list = map.get(id);
    if (!list) map.set(id, [index]);
    else if (list[list.length - 1] !== index) list.push(index);
  };
  flows.forEach((flow, index) => {
    for (const edge of flow.steps.flat()) {
      add(flowsOver, edge.id, index);
      add(flowsAt, edge.source, index);
      add(flowsAt, edge.target, index);
    }
    for (const step of flow.flow.steps) for (const id of step.extraNodeIds ?? []) add(flowsAt, id, index);
  });
  return {
    reached,
    part,
    members: components.map((component) => component.members),
    arrivals,
    unreached,
    stale,
    entries: new Set(analysis.entries),
    routeOrder: new Map(baseline.map((item, index) => [item, index])),
    breaks,
    flowsOver,
    flowsAt,
  };
}

/**
 * Of what work reached with nothing down, what an outage leaves it no longer reaching: the shapes
 * step 5's walk from the entry points does not arrive at, worked out from what is down and what is
 * severed, part by part (`Reach`). A part that nothing still reached arrives at fades whole; a part
 * with something down or severed inside it is walked again from what still arrives at it. Parts are
 * read in order, smallest first, so each is read once everything before it is settled.
 */
function fadedBy(
  reach: Reach,
  graph: Graph,
  down: ReadonlySet<string>,
  cut: ReadonlySet<TrafficInteraction>,
  gone: (item: TrafficInteraction) => boolean,
): Set<string> {
  const { into, outOf, works } = graph;
  const faded = new Set<string>();
  const lostArrivals = new Map<number, number>();
  const broken = new Set<number>();
  const queued = new Set<number>();
  const heap: number[] = [];
  const queue = (part: number) => {
    if (queued.has(part)) return;
    queued.add(part);
    heap.push(part);
    for (let at = heap.length - 1; at > 0; ) {
      const up = (at - 1) >> 1;
      if (heap[up]! <= heap[at]!) break;
      [heap[up], heap[at]] = [heap[at]!, heap[up]!];
      at = up;
    }
  };
  const next = () => {
    const smallest = heap[0]!;
    const last = heap.pop()!;
    if (heap.length > 0) {
      heap[0] = last;
      for (let at = 0; ; ) {
        let low = at;
        for (const child of [2 * at + 1, 2 * at + 2]) if (child < heap.length && heap[child]! < heap[low]!) low = child;
        if (low === at) break;
        [heap[low], heap[at]] = [heap[at]!, heap[low]!];
        at = low;
      }
    }
    return smallest;
  };
  const arrivesNoMore = (part: number) => {
    lostArrivals.set(part, (lostArrivals.get(part) ?? 0) + 1);
    queue(part);
  };
  for (const id of down) {
    const part = reach.part.get(id);
    if (part === undefined) continue;
    broken.add(part);
    queue(part);
  }
  // A severed route that carried work: lost to the part it arrived at, or a break inside a loop.
  for (const item of cut) {
    if (!works.has(item) || !reach.reached.has(item.from)) continue;
    const to = reach.part.get(item.to)!;
    if (reach.part.get(item.from) !== to) arrivesNoMore(to);
    else {
      broken.add(to);
      queue(to);
    }
  }
  while (heap.length > 0) {
    const part = next();
    const members = reach.members[part]!;
    let fading: readonly string[] = members;
    if (!broken.has(part)) {
      // Whole, it is reached while anything still reached arrives at it, or it starts work itself.
      if (reach.arrivals[part]! - (lostArrivals.get(part) ?? 0) > 0 || members.some((id) => reach.entries.has(id))) continue;
    } else {
      // Something inside is down or severed: walked again from what still arrives at it.
      const inside = new Set<string>();
      const walk = members.filter(
        (id) => !down.has(id) && (reach.entries.has(id) || (into.get(id) ?? []).some((item) => reach.part.get(item.from) !== part && !faded.has(item.from) && !gone(item))),
      );
      for (let head = 0; head < walk.length; head += 1) {
        const at = walk[head]!;
        if (inside.has(at)) continue;
        inside.add(at);
        for (const item of outOf.get(at) ?? []) if (reach.part.get(item.to) === part && !gone(item)) walk.push(item.to);
      }
      fading = members.filter((id) => !inside.has(id));
    }
    for (const id of fading) faded.add(id);
    for (const id of fading) {
      for (const item of outOf.get(id) ?? []) {
        const to = reach.part.get(item.to)!;
        if (to !== part && !cut.has(item)) arrivesNoMore(to);
      }
    }
  }
  return faded;
}

/** A shape that runs and that work reaches, or that starts it. */
function takesPartIn(analysis: TrafficAnalysis, id: string): boolean {
  const node = analysis.nodes.get(id);
  return !!node && node.role !== 'excluded' && node.role !== 'junction' && (node.isEntry || node.paths.possible > 0);
}

/**
 * One reading: the whole of it, or with `reach` (a review's) the glance a review keeps of it, for
 * which only what the outage changes is visited.
 */
function readOutage(graph: Graph, flows: readonly FlowSteps[], target: OutageTarget, reach: null): Outage | null;
function readOutage(graph: Graph, flows: readonly FlowSteps[], target: OutageTarget, reach: Reach): OutageGlance | null;
function readOutage(graph: Graph, flows: readonly FlowSteps[], target: OutageTarget, reach: Reach | null): Outage | OutageGlance | null {
  const { analysis, nodes, edges, drawn, edgeById, baseline, into, outOf, escapes } = graph;
  /** Work travels this route: counted by the analysis, or inside a loop work enters. */
  const carries = (item: TrafficInteraction) => graph.works.has(item);
  // A connector down is a partition: both ends run, and the work that travelled it does not. It is
  // read by the same rules as a shape down, applied to that one route instead of to everything
  // that reaches a shape.
  const severed = target.connector ? edgeById.get(target.id) : undefined;
  // A review takes every connector down, so it indexes them; one reading looks once.
  const cut = new Set(!severed ? [] : reach ? graph.carrying(severed.id) : analysis.interactions.filter((item) => item.edgeIds.includes(severed.id)));
  const targetNode = target.connector ? undefined : drawn.get(target.id);
  // More than one thing down at once: the shapes and Boundaries named beside the first. What each
  // stands for is lost together, so a stand-in that is among them stands in for nothing.
  const others = target.connector ? [] : (target.also ?? []).filter((id, index, all) => id !== target.id && all.indexOf(id) === index && drawn.has(id));
  const targets = [target.id, ...others];
  const lost = targetNode ? [...new Set(targets.flatMap((id) => graph.lostBy(id)))].filter((id) => analysis.nodes.has(id)) : [];
  // A dead-letter or fallback route carries nothing until something fails, and can still be severed.
  if (target.connector ? ![...cut].some((item) => carries(item) || item.class === 'failure') : !targetNode || lost.length === 0) return null;
  const down = new Set(lost);
  const many = others.length > 0;
  /** This route no longer arrives: what it leads to is down, or the connector it runs over is. */
  const gone = (item: TrafficInteraction) => down.has(item.to) || cut.has(item);

  // Remembered either way: a review names the same shapes again and again, and telling two
  // stand-ins of one name apart reads the rest of their set.
  const name = graph.name;
  const roleOf = (id: string) => analysis.nodes.get(id)?.role;
  /** What its product documents: a topic's is its cluster's where it names none, and a cluster is
   *  read as what it holds. */
  const factOf = (id: string) => {
    const node = drawn.get(id);
    return node ? outageFact({ type: clusterHolds(node) ? 'queue' : node.type, technology: technologyRead(node, drawn) }) : null;
  };
  const categoryAt = (id: string) => {
    const node = drawn.get(id);
    return node ? categoryOf(node) : undefined;
  };
  /** The network between two sides, which is on the way and nothing more. It does not fail because
   *  what it leads to did, so the failure goes through it to whoever sent the work. */
  const between = (id: string) => categoryAt(id) === 'internet';
  // The far ends of the work the connector carried, which may lie past a junction it runs into.
  const ends = severed ? { from: [...new Set([...cut].map((item) => item.from))], to: [...new Set([...cut].map((item) => item.to))] } : undefined;
  const fromName = ends ? listOf(ends.from.map(name)) : '';
  const toName = ends ? listOf(ends.to.map(name)) : '';
  // A trunk leads to several shapes, and the sentences about its far end have to agree with that.
  const far = ends && ends.to.length > 1 ? { it: 'them', they: 'they', gets: 'get', its: 'their' } : { it: 'it', they: 'it', gets: 'gets', its: 'its' };
  const targetName = ends ? `the connection from ${fromName} to ${toName}` : listOf(targets.map(name));
  /** What is down, as a sentence names it: a shape by its name, a Boundary by what is inside it. */
  const outPart = (id: string) => (drawn.get(id)?.type === 'group' ? `everything in ${name(id)}` : name(id));
  const outName = ends ? targetName : listOf(targets.map(outPart));
  /** "is" for one thing down and "are" for several: the sentences about it have to agree. */
  const be = many ? 'are' : 'is';
  /** How a shape that work can no longer reach is spoken of: it is down, or it is only cut off. */
  const away = (id: string) => (severed ? `${name(id)} can't be reached` : `${name(id)} is down`);
  const meanwhile = severed ? "while it couldn't be reached" : 'while it was down';

  const state = new Map<string, OutageState>();
  const edgeState = new Map<string, OutageEdgeState>();
  const notes: OutageNote[] = [];
  const takesPart = (id: string) => takesPartIn(analysis, id);
  const finish = (headline: string, instances?: Outage['instances']): Outage => ({
    target: target.id,
    targets,
    ...(ends ? { connector: ends } : {}),
    lost,
    ...(instances ? { instances } : {}),
    headline,
    nodes: state,
    edges: edgeState,
    notes,
    // One instance of several changes nothing drawn, so no flow meets anything that is down.
    flows: flowsThrough(flows, edgeState, instances ? new Set() : down, name, `${outName} ${be} down`),
  });
  /** What a review keeps of the reading, which `finish` would give in full: `breaks` says which
   *  flows break, by their place in the list. */
  const glance = (affected: number, breaks: (index: number) => boolean, asked = 0, instances?: Outage['instances']): OutageGlance => ({
    target: target.id,
    ...(ends ? { connector: ends } : {}),
    ...(instances ? { instances } : {}),
    affected,
    reaches: [...state].filter(([id, value]) => value === 'failing' && roleOf(id) === 'origin').map(([id]) => id),
    breaks: flows.filter((_, index) => breaks(index)).map(({ flow, title }) => ({ id: flow.id, title })),
    questions: notes.filter((note) => note.tone === 'question').length + asked,
    ...standingCover(),
  });
  /** The shapes that stand in, as a glance lists them: in the order the reading met them. */
  const standingCover = (): { cover?: string[] } => {
    const cover = [...state].filter(([, value]) => value === 'covering' || value === 'standing-in').map(([id]) => id);
    return cover.length > 0 ? { cover } : {};
  };

  // A Service drawn with several instances loses one before it loses all of them.
  const instanceCount = targetNode?.type === 'service' && !many ? (targetNode.replicas ?? 1) : 1;
  if (instanceCount >= 2 && !target.whole) {
    // Everything else carries on, which a review's reading leaves unsaid.
    if (!reach) for (const node of analysis.nodes.values()) if (takesPart(node.id)) state.set(node.id, 'unaffected');
    state.set(target.id, 'degraded');
    const left = instanceCount - 1;
    const others = left === 1 ? 'the other keeps' : `the other ${left} keep`;
    const feeds = (into.get(target.id) ?? []).filter((item) => item.class === 'deliver').map((item) => item.from);
    // What the rest can take is a capacity, which the drawing never holds: it used to say "slower,
    // not stopped" and "with less room than before".
    const all = `Nothing drawn says whether ${left === 1 ? 'it' : 'they'} can take all the work.`;
    notes.push({
      id: `instances:${target.id}`,
      tone: 'shield',
      note: `${left} of ${instanceCount} still running`,
      text: feeds.length > 0
        ? `${targetName} is drawn with ${instanceCount} instances, so ${others} taking work from ${listOf(feeds.map(name))}. ${all}`
        : `${targetName} is drawn with ${instanceCount} instances, so ${others} answering. ${all}`,
      focus: [target.id],
    });
    const instances = { down: 1, of: instanceCount };
    // Only the Service itself reads otherwise.
    if (reach) return glance(state.size, (index) => flowBreaks(flows[index]!, edgeState, new Set()), 0, instances);
    return finish(`One of ${instanceCount} ${targetName} instances is down. Everything drawn carries on.`, instances);
  }

  for (const id of lost) state.set(id, 'down');
  const mark = (item: TrafficInteraction, value: OutageEdgeState) => {
    for (const id of item.edgeIds) if (edgeState.get(id) !== 'recovery') edgeState.set(id, value);
  };
  const unmark = (item: TrafficInteraction, value: OutageEdgeState) => {
    for (const id of item.edgeIds) if (edgeState.get(id) === value) edgeState.delete(id);
  };
  const semanticsOf = (item: TrafficInteraction) => item.edgeIds.map((id) => edgeById.get(id)?.semantic);
  // An unlabelled data connector may be either; a labelled one says which.
  const writes = (item: TrafficInteraction) => writesOver(item, edgeById);
  const reads = (item: TrafficInteraction) => readsOver(item, edgeById);

  // 0. What stands in for each thing that is down, read from what was said of its set before
  //    anything is walked: who is left, who was said to be next in line, and who was said never to
  //    be. Nothing here is taken from a role word.
  const placeOf = (id: string) => drawn.get(id)?.succession;
  const standing = new Map<string, StandIn>();
  for (const id of lost) {
    const set = graph.setOf(id);
    const mates = set ? graph.membersOf(set).filter((other) => other !== id) : [];
    if (mates.length === 0) continue;
    const live = mates.filter((other) => !down.has(other));
    const candidates = live.filter((other) => placeOf(other) === 'candidate');
    // Candidates with a place come before those without; the first place is the lowest said.
    const placed = candidates.filter((other) => drawn.get(other)?.successionOrder !== undefined);
    const first = placed.length > 0 ? Math.min(...placed.map((other) => drawn.get(other)!.successionOrder!)) : undefined;
    standing.set(id, {
      holds: placeOf(id) === 'holds',
      next: first === undefined ? candidates : placed.filter((other) => drawn.get(other)!.successionOrder === first),
      fallen: mates.filter((other) => down.has(other) && placeOf(other) === 'candidate'),
      peers: live.filter((other) => placeOf(other) === 'holds'),
      unsaid: live.filter((other) => placeOf(other) === undefined),
      never: live.filter((other) => placeOf(other) === 'never'),
    });
  }
  /** The one shape drawn to take over from `id`: said to be next in line, alone, for a holder. */
  const heirOf = (id: string): string | undefined => {
    const stand = standing.get(id);
    return stand?.holds && stand.next.length === 1 ? stand.next[0] : undefined;
  };
  /** Whether the drawing settles that `to` takes `id`'s work: it holds the same work, or is its heir. */
  const settledFor = (id: string, to: string) => placeOf(to) === 'holds' || heirOf(id) === to;
  /** Where a path held in reserve is tried first: a peer that holds the work, then whoever is next in line. */
  const rankFor = (id: string, to: string) => (placeOf(to) === 'holds' ? 0 : heirOf(id) === to ? 1 : standing.get(id)?.next.includes(to) ? 2 : placeOf(to) === 'candidate' ? 3 : 4);
  /** Whether `route` carries what `lostRoute` did: the same kind of work, and of data, at least the same operations. */
  const sameOperation = (lostRoute: TrafficInteraction, route: TrafficInteraction) =>
    lostRoute.class !== 'data' || ((!writes(lostRoute) || writes(route)) && (!reads(lostRoute) || reads(route)));
  const covers: Cover[] = [];
  /**
   * What takes the work of a route that no longer arrives, when what it led to stands with others:
   * a member its caller already reaches for the same operation, else a path held in reserve to a
   * member that still runs. A member that is down, or failing with it, stands in for nothing.
   */
  const standInFor = (item: TrafficInteraction): Pick<Cover, 'to' | 'route' | 'path' | 'settled'> | undefined => {
    const set = graph.setOf(item.to);
    if (!set) return undefined;
    const usable = (to: string) => to !== item.to && !down.has(to) && state.get(to) !== 'failing' && graph.setOf(to) === set;
    for (const route of outOf.get(item.from) ?? []) {
      if (route !== item && route.class === item.class && !gone(route) && usable(route.to) && sameOperation(item, route)) return { to: route.to, route, path: false, settled: true };
    }
    const paths = graph.failovers(item.from).filter((route) => !cut.has(route) && usable(route.to) && placeOf(route.to) !== 'never' && sameOperation(item, route));
    if (paths.length === 0) return undefined;
    const route = paths.reduce((best, next) => (rankFor(item.to, next.to) < rankFor(item.to, best.to) ? next : best));
    // A path with a condition is drawn, not taken: nothing says the condition is met.
    return { to: route.to, route, path: true, settled: route.certainty !== 'possible' && settledFor(item.to, route.to) };
  };
  /** Takes a route's work to its stand-in, where it has one. `true` when it did. */
  const stoodIn = (item: TrafficInteraction, otherwise: OutageEdgeState): boolean => {
    const stand = standInFor(item);
    if (!stand) return false;
    covers.push({ item, lost: item.to, ...stand, void: false });
    // Settled, the work is drawn to go elsewhere. Unsettled, the way round is only drawn: as it
    // stands the route still does not arrive.
    mark(item, stand.settled ? 'rerouted' : otherwise);
    if (stand.path && stand.settled) mark(stand.route, 'recovery');
    return true;
  };

  // 1. Whoever waits on it fails with it, hop by hop, until a fallback or a partial route stops it.
  const direct: string[] = [];
  const directOn = new Map<string, TrafficInteraction>();
  const further: string[] = [];
  const people: string[] = [];
  const partial: string[] = [];
  /** Networks that lead to more than one place, some of them no longer reached. */
  const thinned = new Set<string>();
  const fellBack: { from: string; to: string[] }[] = [];
  const failed = [...lost];
  /** What has failed so far, as the walk finds it: the same shapes as `failed`, for asking. */
  const failing = new Set(failed);
  /** The networks right in front of what is gone: whoever is on their other side meets it directly. */
  const through = new Set<string>();
  const meets = (item: TrafficInteraction) => gone(item) || through.has(item.to);
  /** What the work of `item` was for, seen through any network on the way: what is gone or failing
   *  on the other side, or where it goes itself. */
  const farEnd = (item: TrafficInteraction): string => {
    let id = item.to;
    for (const seen = new Set<string>(); between(id) && !down.has(id) && !seen.has(id); ) {
      seen.add(id);
      const next = (outOf.get(id) ?? []).find((route) => gone(route) || failing.has(route.to));
      if (!next) break;
      id = next.to;
    }
    return id;
  };
  /** The work put into a network, by whoever put it there: seen through any other before it. */
  const sentInto = (network: string): TrafficInteraction[] => {
    const networks = [network];
    const routes: TrafficInteraction[] = [];
    for (let at = 0; at < networks.length; at += 1) {
      for (const item of into.get(networks[at]!) ?? []) {
        if (cut.has(item) || down.has(item.from)) continue;
        if (!between(item.from)) routes.push(item);
        else if (!networks.includes(item.from)) networks.push(item.from);
      }
    }
    return routes;
  };
  /** Whether another of the ways a caller's work is spread over still arrives at something that runs. */
  const elsewhere = (item: TrafficInteraction) =>
    (outOf.get(item.from) ?? []).some((other) => other !== item && (other.class === item.class || between(item.from)) && !gone(other) && !failing.has(other.to));
  /** Routes that leave their caller running, if nothing else fails it: a cache in front of the thing
   *  itself, a route taken on a condition, one of several its work is spread over. Read once every
   *  other failure is known: read as they were met, one of them hid that its caller fails outright. */
  const soft: TrafficInteraction[] = [];
  const isMiss = (item: TrafficInteraction) => gone(item) && categoryAt(item.to) === 'cache';
  const fail = (item: TrafficInteraction) => {
    const caller = item.from;
    failed.push(caller);
    failing.add(caller);
    if (between(caller)) {
      if (meets(item)) through.add(caller);
      return;
    }
    state.set(caller, 'failing');
    if (roleOf(caller) === 'origin') people.push(caller);
    else if (meets(item)) {
      direct.push(caller);
      directOn.set(caller, item);
    } else further.push(caller);
  };
  /** One route that waits on something now failing: its caller fails with it, or is shielded. */
  const wait = (item: TrafficInteraction) => {
    if (!waitsOn(item) || state.has(item.from) || failing.has(item.from)) return;
    // What it led to is gone, and something stands in for that: the caller is said nothing of
    // here, so another route of its own can still fail it.
    if (gone(item) && stoodIn(item, 'failing')) return;
    mark(item, 'failing');
    const caller = item.from;
    // A fallback that leads to something down is no way out.
    const fallback = roleOf(caller) === 'messaging' ? [] : (escapes.get(caller) ?? []).filter((route) => !cut.has(route) && !down.has(route.to));
    if (fallback.length > 0) {
      state.set(caller, 'degraded');
      for (const route of fallback) {
        mark(route, 'recovery');
        if (!state.has(route.to)) state.set(route.to, 'catching');
      }
      fellBack.push({ from: caller, to: [...new Set(fallback.map((route) => route.to))] });
      return;
    }
    // A cache is in front of something, not the thing itself: without it a read is a miss. And where
    // only some of its work goes this way the rest gets through, while there is a rest. A route taken
    // on a condition says so itself; one of several a gateway, a Junction or a shared queue spreads
    // work over is partial only while another of them still arrives somewhere that runs.
    if (isMiss(item) || (item.certainty === 'possible' && (item.uncertainty === 'conditional' || elsewhere(item)))) soft.push(item);
    else fail(item);
  };
  let walked = 0;
  const spread = () => {
    for (; walked < failed.length; walked += 1) for (const item of into.get(failed[walked]!) ?? []) if (!cut.has(item)) wait(item);
  };
  for (const item of cut) if (carries(item)) wait(item);
  spread();
  // A stand-in that turns out to be failing itself (it waits on the same thing) stands in for
  // nothing: what it covered is read again without it, and whatever fails for that travels on.
  // Failures only ever grow, so this ends.
  for (let again = true; again; ) {
    again = false;
    for (const cover of covers) {
      if (cover.void || state.get(cover.to) !== 'failing') continue;
      cover.void = true;
      unmark(cover.item, 'rerouted');
      unmark(cover.item, 'failing');
      if (cover.path && cover.settled) unmark(cover.route, 'recovery');
      wait(cover.item);
      again = true;
    }
    spread();
    // Every other way out of a split has failed too by now, so nothing of its work gets through.
    for (const item of soft) {
      if (state.has(item.from) || failing.has(item.from) || isMiss(item) || item.uncertainty === 'conditional' || elsewhere(item)) continue;
      fail(item);
      again = true;
    }
    spread();
  }
  /** "Only one of the routes … leads", or some of them where more than one way out of a split is lost. */
  const lostWays = (splits: readonly string[], out: string) =>
    splits.some((id) => (outOf.get(id) ?? []).filter((route) => gone(route) || failing.has(route.to)).length > 1)
      ? `Some of the routes ${out} lead`
      : `Only one of the routes ${out} leads`;
  /** Whoever sends over a network that still leads somewhere, but not everywhere it did: the network
   *  itself is only on the way, and the drawing doesn't say what was going where. */
  const partlyThrough = (network: string) => {
    const senders = [...new Set(sentInto(network).map((item) => item.from))].filter((id) => !state.has(id));
    if (senders.length === 0) return;
    for (const id of senders) state.set(id, 'degraded');
    notes.push({
      id: `partial-through:${network}:${senders.join(',')}`,
      tone: 'effect',
      note: 'some requests fail',
      text: `${lostWays([network], `through ${name(network)}`)} to ${ends ? toName : outName}, so some of what ${listOf(senders.map(name))} ${senders.length === 1 ? 'sends' : 'send'} over it doesn't arrive. The drawing doesn't say ${senders.length === 1 ? 'what share that is' : 'whose that is'}.`,
      focus: senders,
    });
  };
  for (const item of soft) {
    const caller = item.from;
    if (state.has(caller) || failing.has(caller)) continue;
    if (!isMiss(item)) {
      if (between(caller)) thinned.add(caller);
      else {
        state.set(caller, 'degraded');
        partial.push(caller);
      }
      continue;
    }
    state.set(caller, 'degraded');
    const at = item.to;
    const source = (outOf.get(caller) ?? []).find((other) => other.class === 'data' && !gone(other) && categoryAt(other.to) !== 'cache' && reads(other))?.to;
    // What a product does when it restarts says nothing about a cache that never went down.
    const fact = severed ? null : factOf(at);
    notes.push({
      id: `cache-miss:${caller}:${at}`,
      tone: 'question',
      note: source ? `every read falls to ${name(source)}?` : 'every read is a miss — then what?',
      text: `${name(caller)} reads ${name(at)}. Nothing drawn says whether it ${source ? `falls through to ${name(source)}, which would then take every read,` : 'falls through to the source'} or fails.${fact?.down ? ` ${fact.down}` : ''}`,
      focus: [caller],
      ask: source ? `Does ${name(caller)} fall through to ${name(source)} when ${away(at)}, and can ${name(source)} take every read?` : `What does ${name(caller)} do when ${away(at)}?`,
      ...cited(fact, 'down'),
    });
  }
  // A caller that fails on something whose stand-in still runs, with nothing drawn to take it there.
  const stranded: { caller: string; lost: string; to: string; item: TrafficInteraction }[] = [];
  for (const caller of direct) {
    const item = directOn.get(caller)!;
    const to = heirOf(item.to) ?? standing.get(item.to)?.peers.find((peer) => !failing.has(peer));
    if (to !== undefined && !failing.has(to) && !severed) stranded.push({ caller, lost: item.to, to, item });
  }
  const strandedCallers = new Set(stranded.map((entry) => entry.caller));
  const bare = direct.filter((caller) => !strandedCallers.has(caller));
  if (direct.length > 0) {
    const outside = lost.length === 1 && (categoryAt(lost[0]!) === 'external' || between(lost[0]!));
    if (bare.length > 0) notes.push({
      id: `no-fallback:${bare.join(',')}`,
      tone: 'question',
      note: 'calls fail — no fallback drawn',
      text: `${listOf(bare.map(name))} ${bare.length === 1 ? 'waits' : 'wait'} on ${ends ? `${toName} and can't reach ${far.it}` : outName}, and nothing drawn says what happens instead.${outside ? ` ${targetName} is outside your system, so its recovery isn't yours to speed up.` : ''}`,
      focus: bare,
      ask: ends ? `What should ${name(bare[0]!)} do while it can't reach ${toName}?` : `What should ${name(bare[0]!)} do while ${targetName} ${be} down?`,
    });
    // The retries the failing callers make, in the order the analysis lists them.
    const hammering = direct
      .flatMap((caller) => graph.retriesFrom(caller))
      .filter((item) => gone(item) || (!!ends && ends.from.includes(item.from) && ends.to.includes(item.to)))
      .sort((a, b) => graph.orderOf(a) - graph.orderOf(b));
    if (hammering.length > 0) {
      for (const item of hammering) mark(item, 'failing');
      const callers = [...new Set(hammering.map((item) => item.from))];
      notes.push({
        id: `retries:${callers.join(',')}`,
        tone: 'effect',
        note: 'retries pile onto it',
        text: ends
          ? `${listOf(callers.map(name))} ${callers.length === 1 ? 'retries' : 'retry'} as drawn, so once ${far.they} can be reached again ${toName} ${far.gets} ${far.its} normal work plus every retry that queued up meanwhile.`
          : `${listOf(callers.map(name))} ${callers.length === 1 ? 'retries' : 'retry'} as drawn, so ${targetName} ${many ? 'come back to their' : 'comes back to its'} normal work plus every retry that queued up meanwhile.`,
        focus: callers,
      });
    }
  }
  if (further.length > 0) {
    notes.push({
      id: `chain:${further.join(',')}`,
      tone: 'effect',
      note: further.length === 1 ? 'fails with it' : 'fail with it',
      text: `${listOf(further.map(name))} ${further.length === 1 ? 'waits' : 'wait'} on something that is failing, so the failure travels back up the chain.`,
      focus: further,
    });
  }
  for (const { from, to } of fellBack) {
    notes.push({
      id: `fallback:${from}`,
      tone: 'shield',
      note: `falls back to ${listOf(to.map(name))}`,
      text: `${name(from)} has a fallback drawn, so the failure stops here.`,
      focus: [from],
    });
  }
  // What stands in, as far as the drawing settles it.
  const both = (a: string, b: string) => {
    const shared = sharedFailureDomain(drawn.get(a)!, drawn.get(b)!, drawn);
    return shared ? ` Both sit in ${name(shared.id)}.` : '';
  };
  /** How `to` stands toward `id`, in words: it holds the same work, or is drawn to take over. */
  const standsAs = (id: string, to: string) => (placeOf(to) === 'holds' ? `${name(to)} is drawn as holding the same work` : `${name(to)} is drawn to take over from ${name(id)}`);
  /** Why a path held in reserve does not settle anything, and the edit that would where there is one. */
  const unsettledBy = (cover: Cover): { why: string; fix?: OutageFix } => {
    if (cover.route.certainty === 'possible') {
      const condition = cover.route.edgeIds.map((id) => edgeById.get(id)?.condition?.trim()).find((value) => !!value);
      return { why: condition ? `The path is drawn for when “${condition}”, and nothing drawn says that is met.` : 'The path is drawn as taken only sometimes, and nothing drawn says when.' };
    }
    const stand = standing.get(cover.lost);
    if (placeOf(cover.to) === 'candidate' && stand && !stand.holds) {
      return { why: `${name(cover.to)} is drawn as able to take over, but nothing drawn says ${name(cover.lost)} is what it takes over from.`, fix: { kind: 'holds', node: cover.lost } };
    }
    if (placeOf(cover.to) === 'candidate' && stand && stand.next.length > 1) {
      return { why: `${listOf(stand.next.map(name))} are drawn as able to take over from ${name(cover.lost)}, and nothing drawn says which does.` };
    }
    return { why: `Nothing drawn says ${name(cover.to)} takes over from ${name(cover.lost)}.`, fix: { kind: 'takeover', node: cover.to, holder: cover.lost } };
  };
  const noteCovers = (list: readonly Cover[]) => {
    const groups = new Map<string, Cover[]>();
    for (const cover of list) {
      if (cover.void) continue;
      const key = `${cover.path ? (cover.settled ? 'path' : 'open') : 'peer'}:${cover.to}:${cover.lost}`;
      groups.set(key, [...(groups.get(key) ?? []), cover]);
    }
    for (const [key, group] of groups) {
      const { to, lost: gone } = group[0]!;
      const callers = [...new Set(group.map((cover) => cover.item.from))];
      const who = listOf(callers.map(name));
      if (!group[0]!.path) {
        notes.push({
          id: `covers:${key}`,
          tone: 'shield',
          note: `${name(to)} keeps taking it`,
          text: `${who} already ${callers.length === 1 ? 'reaches' : 'reach'} ${name(to)}, which stands with ${name(gone)}, so that work carries on there. Nothing drawn says whether it can take all the work.${both(gone, to)}`,
          focus: [to],
        });
      } else if (group[0]!.settled) {
        notes.push({
          id: `rerouted:${key}:${callers.join(',')}`,
          tone: 'shield',
          note: `goes to ${name(to)} instead`,
          text: `${who} ${callers.length === 1 ? 'has' : 'have'} a path held in reserve to ${name(to)}, and ${standsAs(gone, to)}, so that work goes there while ${away(gone)}.${both(gone, to)}`,
          focus: callers,
        });
      } else {
        const { why, fix } = unsettledBy(group[0]!);
        notes.push({
          id: `unsettled:${key}:${callers.join(',')}`,
          tone: 'question',
          note: `may go to ${name(to)} — not settled`,
          text: `${who} ${callers.length === 1 ? 'has' : 'have'} a path held in reserve to ${name(to)}. ${why}`,
          focus: callers,
          ask: `Does the work of ${name(callers[0]!)} reach ${name(to)} when ${away(gone)}?`,
          ...(fix ? { fix } : {}),
        });
      }
    }
  };
  noteCovers(covers);
  const noted = covers.length;
  for (const { caller, lost: gone, to, item } of stranded) {
    notes.push({
      id: `no-path:${caller}:${to}`,
      tone: 'question',
      note: 'no path to its stand-in drawn',
      text: `${name(caller)} waits on ${name(gone)}. ${standsAs(gone, to)}, but nothing drawn takes the work of ${name(caller)} to it.${both(gone, to)}`,
      focus: [caller],
      ask: `How does ${name(caller)} reach ${name(to)} when ${away(gone)}?`,
      fix: { kind: 'failover-path', from: caller, to, ...(item.edgeIds[0] ? { like: item.edgeIds[0] } : {}) },
    });
  }
  // What was said of each set, for what is down: who takes over, who cannot, and what nobody said.
  for (const [id, stand] of standing) {
    const heir = heirOf(id);
    const usedBy = covers.some((cover) => !cover.void && cover.lost === id);
    if (stand.holds) {
      if (heir !== undefined) {
        notes.push(failing.has(heir)
          ? {
              id: `takeover-fails:${heir}:${id}`,
              tone: 'effect',
              note: 'its stand-in fails too',
              text: `${name(heir)} is drawn to take over from ${name(id)}, but it waits on something that is failing as well.`,
              focus: [heir],
            }
          : {
              id: `takeover:${heir}:${id}`,
              tone: 'shield',
              note: `drawn to take over from ${name(id)}`,
              text: `${name(heir)} is drawn to take over from ${name(id)}.${both(id, heir)}`,
              focus: [heir],
            });
      } else if (stand.next.length > 1) {
        notes.push({
          id: `takeover-which:${id}`,
          tone: 'question',
          note: 'one of them takes over — which?',
          text: `${listOf(stand.next.map(name))} are drawn as able to take over from ${name(id)}, and nothing drawn says which does.`,
          focus: stand.next.slice(0, 4),
          ask: `Which of ${listOf(stand.next.map(name))} takes over from ${name(id)} first?`,
        });
      } else if (stand.fallen.length > 0) {
        notes.push({
          id: `takeover-down:${id}`,
          tone: 'effect',
          note: 'nothing left to take over',
          text: `${listOf(stand.fallen.map(name))} ${stand.fallen.length === 1 ? 'is' : 'are'} drawn to take over from ${name(id)}, and ${stand.fallen.length === 1 ? 'is' : 'are'} down too.`,
          focus: [id],
        });
      } else if (stand.unsaid.length > 0 && !usedBy && stand.peers.length === 0) {
        notes.push({
          id: `no-heir:${id}`,
          tone: 'question',
          note: 'stands with it — takes over?',
          text: `${name(id)} stands with ${listOf(stand.unsaid.map(name))}, but nothing drawn says ${stand.unsaid.length === 1 ? 'it takes' : 'one of them takes'} over.`,
          focus: [id],
          ask: `Does ${name(stand.unsaid[0]!)} take over when ${away(id)}?`,
          ...(stand.unsaid.length === 1 ? { fix: { kind: 'takeover' as const, node: stand.unsaid[0]!, holder: id } } : {}),
        });
      } else if (stand.never.length > 0 && !usedBy && stand.peers.length === 0 && stand.unsaid.length === 0) {
        notes.push({
          id: `never:${id}`,
          tone: 'effect',
          note: 'nothing drawn to take over',
          text: `${listOf(stand.never.map(name))} ${stand.never.length === 1 ? 'stands' : 'stand'} with ${name(id)} and ${stand.never.length === 1 ? 'is' : 'are'} drawn as never taking over, so nothing does.`,
          focus: [id],
        });
      }
      continue;
    }
    if (placeOf(id) === undefined && stand.next.length > 0) {
      notes.push({
        id: `holds:${id}`,
        tone: 'question',
        note: 'takes over from this?',
        text: `${listOf(stand.next.map(name))} ${stand.next.length === 1 ? 'is' : 'are'} drawn as able to take over, but nothing drawn says ${name(id)} is what ${stand.next.length === 1 ? 'it takes' : 'they take'} over from.`,
        focus: [id],
        ask: `Does ${name(id)} hold the work ${listOf(stand.next.map(name))} would take over?`,
        fix: { kind: 'holds', node: id },
      });
      continue;
    }
    if (placeOf(id) === undefined && stand.unsaid.length > 0 && stand.peers.length === 0 && !usedBy) {
      notes.push({
        id: `set-unsaid:${id}`,
        tone: 'question',
        note: 'stands with others — then what?',
        text: `${name(id)} stands with ${listOf(stand.unsaid.map(name))}. Nothing drawn says what happens when one is lost.`,
        focus: [id],
        ask: `What takes over when ${away(id)}?`,
        ...(stand.unsaid.length === 1 ? { fix: { kind: 'takeover' as const, node: stand.unsaid[0]!, holder: id } } : {}),
      });
      continue;
    }
    // What stood by is what went down: whatever it stood by for has nothing in line now.
    if (placeOf(id) === 'candidate' && stand.peers.length > 0 && stand.next.length === 0) {
      notes.push({
        id: `exposed:${stand.peers.join(',')}:${id}`,
        tone: 'effect',
        note: 'nothing stands by now',
        text: `${name(id)} was drawn to take over from ${listOf(stand.peers.map(name))}. While it is down nothing is.`,
        focus: stand.peers.slice(0, 4),
      });
    }
  }
  if (partial.length > 0) {
    notes.push({
      id: `partial:${partial.join(',')}`,
      tone: 'effect',
      note: 'some requests fail',
      text: `${lostWays(partial, `out of ${listOf(partial.map(name))}`)} to ${outName}; the rest get through. The drawing doesn't say what share that is.`,
      focus: partial,
    });
  }
  for (const network of thinned) partlyThrough(network);
  if (people.length > 0) {
    notes.push({
      id: `people:${people.join(',')}`,
      tone: 'effect',
      note: people.length === 1 ? 'sees the failure' : 'see the failure',
      text: `${listOf(people.map(name))} ${people.length === 1 ? 'is' : 'are'} at the start of a chain that waits on ${ends ? `${toName}, which ${fromName} can't reach` : outName}.`,
      focus: people,
    });
  }

  // 2. Messaging in front of the outage absorbs it: it holds for a consumer that is down, and
  //    redelivers to one that is failing — into a dead-letter queue where one is drawn.
  /** A delivery read once, the first time its queue is met: who hands to whom, and what the
   *  product the queue is drawn as is documented to do with a message meanwhile. */
  const delivery = (item: TrafficInteraction) => {
    if (item.class !== 'deliver' || state.has(item.from)) return null;
    const fact = factOf(item.from);
    return { queue: item.from, consumer: farEnd(item), category: categoryAt(item.from), fact, said: fact?.holding ? ` ${fact.holding}` : '', cite: cited(fact, 'holding') };
  };
  /** What a hand-off promises, where someone said: the first of its connectors that says. */
  const deliveryOf = (item: TrafficInteraction) => item.edgeIds.map((id) => edgeById.get(id)?.delivery).find((value) => value !== undefined);
  /** Messaging that can't hand a message over: its consumer is down, or cut off from it. */
  const held = (item: TrafficInteraction) => {
    const read = delivery(item);
    if (!read) return;
    const { queue, consumer, category, fact, said, cite } = read;
    // Another consumer stands in for the one that is gone: what was being handed to it goes there.
    if (stoodIn(item, 'stopped')) return;
    mark(item, 'stopped');
    // Messaging feeding messaging (a topic into a queue that is down) has no stated behaviour.
    // Nor has a topic whose messages went over a network that is down itself.
    if (roleOf(consumer) === 'messaging' || (category === 'topic' && between(consumer))) {
      state.set(queue, 'degraded');
      notes.push({
        id: `undelivered:${queue}`,
        tone: 'question',
        note: "can't deliver — held or lost?",
        text: `${name(queue)} hands messages ${between(consumer) ? 'over' : 'to'} ${name(consumer)}. Nothing drawn says whether they wait or are dropped.${said}`,
        focus: [queue],
        ask: `What happens to messages ${name(queue)} can't deliver while ${away(consumer)}?`,
        ...cite,
      });
      return;
    }
    // A work queue hands each message to one consumer, so another consumer still drains it.
    const others = (outOf.get(queue) ?? []).filter((other) => other.class === 'deliver' && !cut.has(other) && !failing.has(other.to)).map((other) => other.to);
    if (category !== undefined && QUEUES.has(category) && others.length > 0) {
      notes.push({
        id: `shared:${queue}`,
        tone: 'shield',
        note: `${listOf(others.map(name))} ${others.length === 1 ? 'keeps' : 'keep'} draining it`,
        text: `${name(queue)} hands each message to one consumer, so ${listOf(others.map(name))} ${others.length === 1 ? 'takes' : 'take'} what ${name(consumer)} would have.`,
        focus: [queue],
      });
      return;
    }
    // A queue or a stream keeps what arrives. A topic does only if the product it is drawn as does.
    const keeps = category === 'topic' ? fact?.retains : true;
    if (keeps !== true) {
      state.set(queue, 'degraded');
      notes.push({
        id: `missed:${queue}:${consumer}`,
        tone: 'question',
        note: keeps === false ? 'events are dropped meanwhile' : 'keeps events for it, or drops them?',
        text: `${name(consumer)} subscribes to ${name(queue)} directly, with no queue of its own in between.${said || " Nothing drawn says whether a topic keeps what a subscriber wasn't there for."}`,
        focus: [queue],
        ask: `How does ${name(consumer)} catch up on what ${name(queue)} published ${meanwhile}?`,
        ...cite,
      });
      return;
    }
    state.set(queue, 'holding');
    const burst = [...new Set((outOf.get(consumer) ?? []).filter(waitsOn).map((next) => next.to))];
    // Without a product there is no documented retention to state, and "until it's back" would
    // promise the queue outlasts any outage. Every queue and log has a limit; say it isn't drawn.
    const limit = said || " Nothing drawn says how long or how much it keeps; past that, messages are lost or producers are turned away.";
    notes.push({
      id: `holding:${queue}`,
      tone: 'shield',
      note: `${category === 'queue' || category === 'deadLetter' ? 'holds messages' : 'keeps the log'} while it's ${severed ? 'cut off' : 'down'}`,
      text: `${name(queue)} keeps what arrives while ${away(consumer)}, so nothing upstream waits on it.${limit} When ${severed ? 'the connection' : 'it'} returns the backlog arrives at once${burst.length > 0 ? `, and ${listOf(burst.map(name))} ${burst.length === 1 ? 'takes' : 'take'} it with it` : ''}.`,
      focus: [queue],
      ...cite,
    });
  };
  /** Messaging whose consumer is up but failing: every message comes back. */
  const redelivered = (item: TrafficInteraction) => {
    const read = delivery(item);
    if (!read) return;
    const { queue, consumer, category, said, cite } = read;
    mark(item, 'failing');
    // Drawn as handed out once and not again: nothing comes back to the queue to be retried.
    if (deliveryOf(item) === 'at-most-once') {
      state.set(queue, 'degraded');
      notes.push({
        id: `not-again:${queue}:${consumer}`,
        tone: 'effect',
        note: 'not handed out again',
        text: `${name(consumer)} can't finish its work, and ${name(queue)} is drawn at-most-once, so what it was handed is not handed out again.`,
        focus: [queue],
        lasts: true,
      });
      return;
    }
    state.set(queue, 'retrying');
    const deadLetters = (escapes.get(queue) ?? []).filter((route) => !cut.has(route));
    if (deadLetters.length === 0) {
      notes.push({
        id: `redelivers:${queue}`,
        tone: 'question',
        note: 'keeps redelivering — no dead-letter drawn',
        text: `${name(consumer)} can't finish its work, so ${name(queue)} gets every message back. Nothing drawn says where they go after that.${said}`,
        focus: [queue],
        ask: `What happens to messages ${name(consumer)} keeps failing while ${targetName} ${be} down?`,
        ...(category === 'queue' ? { fix: { kind: 'dead-letter' as const, queue } } : {}),
        ...cite,
      });
      return;
    }
    const attempts = deadLetters.flatMap((route) => route.edgeIds.map((id) => edgeById.get(id)?.deliveryAttempts)).find((count) => count !== undefined);
    notes.push({
      id: `dead-letters:${queue}`,
      tone: 'effect',
      note: attempts ? `dead-letters after ${attempts} ${attempts === 1 ? 'attempt' : 'attempts'}` : 'retries, then dead-letters',
      text: `${name(consumer)} can't finish its work, so ${name(queue)} redelivers and then sets the message aside, as drawn.${said}`,
      focus: [queue],
      ...cite,
    });
    for (const route of deadLetters) {
      mark(route, 'recovery');
      const dlq = route.to;
      if (state.has(dlq)) continue;
      state.set(dlq, 'catching');
      notes.push(graph.replays(dlq)
        ? {
            id: `replay:${dlq}`,
            tone: 'shield',
            note: "replay from here once it's back",
            text: `Failed messages wait in ${name(dlq)}, and a replay route is drawn out of it.`,
            focus: [dlq],
          }
        : {
            id: `no-replay:${dlq}`,
            tone: 'question',
            note: 'messages stay here — no replay drawn',
            text: `Failed messages end up in ${name(dlq)}. Nothing drawn brings them back once ${targetName} ${be} back.`,
            focus: [dlq],
            ask: `How are messages in ${name(dlq)} replayed once ${targetName} ${be} back?`,
            fix: { kind: 'replay', from: dlq, to: queue },
          });
    }
  };
  for (const item of cut) if (carries(item)) held(item);
  for (const consumer of failed) {
    if (roleOf(consumer) === 'origin') continue;
    for (const item of into.get(consumer) ?? []) {
      if (cut.has(item)) continue;
      if (down.has(consumer) || through.has(consumer)) held(item);
      else redelivered(item);
    }
  }

  // 3. Work a failure catches half-done. Only what the drawing says changes something counts: a
  //    labelled write, a publish, a command, or a call someone drew a recovery action for. A plain
  //    call may be a question asked, and an unlabelled data connector may be a read.
  const lasting = (item: TrafficInteraction) =>
    carries(item) &&
    !gone(item) &&
    state.get(item.to) !== 'failing' &&
    state.get(item.to) !== 'down' &&
    (item.class === 'publish' ||
      (item.class === 'data' && semanticsOf(item).some((semantic) => !!semantic && WRITES.has(semantic))) ||
      (item.class === 'request' && (semanticsOf(item).includes('command') || item.edgeIds.some((id) => linkedCompensations(edges, id).length > 0))));
  const doing = (item: TrafficInteraction) => `${item.class === 'publish' ? 'publishes to' : item.class === 'data' ? 'writes to' : 'calls'} ${name(item.to)}`;
  /**
   * What `from` does that lasts, and is not shown to come after the step that breaks. `flow` names
   * the flow that puts it before; without one the order is not drawn, and the reading must say so.
   */
  const halfDone = (from: string, breaking: readonly TrafficInteraction[]) => {
    const found: { item: TrafficInteraction; flow?: string }[] = [];
    // Where each flow first shows the step that breaks, worked out once for all `from` does.
    const theirs: (number | undefined)[] = [];
    for (const item of outOf.get(from) ?? []) {
      if (breaking.includes(item) || !lasting(item)) continue;
      let before: string | undefined;
      let after = false;
      for (let index = 0; index < flows.length; index += 1) {
        const flow = flows[index]!;
        const mine = stepOf(flow, item);
        if (mine === Infinity) continue;
        const breaks = (theirs[index] ??= Math.min(Infinity, ...breaking.map((other) => stepOf(flow, other))));
        if (breaks === Infinity || mine === breaks) continue;
        if (mine < breaks) before ??= flow.title;
        else after = true;
      }
      // Every flow that shows both puts it after the break: it never happens, so nothing is half-done.
      if (after && !before) continue;
      found.push({ item, ...(before ? { flow: before } : {}) });
    }
    return found;
  };
  /** The recovery actions drawn for a step, where they can still be carried out. */
  const undoing = (item: TrafficInteraction) =>
    item.edgeIds.flatMap((id) => linkedCompensations(edges, id)).filter((edge) => !down.has(edge.target) && !down.has(edge.source) && edge.id !== severed?.id);

  // A shape that fails on one step may have finished another. A queue that redelivers runs that
  // work again; with no queue, the question is what undoes it.
  for (const caller of failed) {
    if (down.has(caller) || between(caller) || roleOf(caller) !== 'compute') continue;
    const breaking = (outOf.get(caller) ?? []).filter((item) => waitsOn(item) && (gone(item) || state.get(item.to) === 'failing' || (between(item.to) && failing.has(item.to))));
    if (breaking.length === 0) continue;
    const done = halfDone(caller, breaking);
    if (done.length === 0) continue;
    const broke = listOf([...new Set(breaking.map((item) => name(farEnd(item))))]);
    // "Has happened" only where a flow orders every step named; otherwise the note says "if".
    const ordered = done.every((entry) => entry.flow) ? done[0]!.flow : undefined;
    const did = listOf(done.map((entry) => doing(entry.item)));
    const redelivering = (into.get(caller) ?? []).find((item) => item.class === 'deliver' && state.get(item.from) === 'retrying')?.from;
    if (redelivering) {
      notes.push({
        id: `repeats:${caller}`,
        tone: 'question',
        note: 'runs again on each redelivery',
        text: ordered
          ? `${name(redelivering)} hands ${name(caller)} the same message again each time it fails. In ${ordered}, ${name(caller)} ${did} before the step that waits on ${broke}, so that is repeated on every delivery.`
          : `${name(redelivering)} hands ${name(caller)} the same message again each time it fails. ${name(caller)} also ${did}; if that comes before the step that waits on ${broke}, it is repeated on every delivery. The drawing doesn't say which comes first.`,
        focus: [caller],
        ask: `Is ${name(caller)} safe to run more than once on the same message?`,
      });
      continue;
    }
    const open = done.filter((entry) => undoing(entry.item).length === 0);
    if (open.length === 0) {
      const actions = done.flatMap((entry) => undoing(entry.item));
      for (const edge of actions) if (!edgeState.has(edge.id)) edgeState.set(edge.id, 'recovery');
      const named = [...new Set(actions.map((edge) => edge.compensationName?.trim() || edge.label?.trim()).filter((value): value is string => !!value))];
      notes.push({
        id: `undone:${caller}`,
        tone: 'shield',
        note: 'a recovery action is drawn',
        text: `${name(caller)} also ${did}, and ${named.length > 0 ? `${listOf(named)} ${named.length === 1 ? 'is' : 'are'}` : 'a recovery action is'} drawn to counteract it if the step that waits on ${broke} fails afterwards.`,
        focus: [caller],
      });
      continue;
    }
    const left = listOf(open.map((entry) => doing(entry.item)));
    const known = open.every((entry) => entry.flow) ? open[0]!.flow : undefined;
    notes.push({
      id: `half-done:${caller}`,
      tone: 'question',
      note: 'half-done — what undoes it?',
      text: known
        ? `In ${known}, ${name(caller)} ${left} before the step that waits on ${broke}, so that has already happened when that step fails. Nothing drawn undoes it.`
        : `${name(caller)} also ${left}. If that comes before the step that waits on ${broke}, it has already happened when that step fails; the drawing doesn't say which comes first, or what undoes it.`,
      focus: [caller],
      ask: `What undoes what ${name(caller)} has already done when the step that waits on ${broke} fails?`,
    });
  }

  // 4. Messaging that is down, or cut off, takes its producers' hand-off with it, and a
  //    dead-letter queue that can't be reached leaves failures with nowhere to go. Neither has a
  //    drawn answer.
  const refused = (id: string, all: TrafficInteraction[], fact?: OutageFact | null) => {
    // A network hands on what others put into it: they are who can no longer publish, and only some
    // of what they send is for here when it leads elsewhere too.
    const handed = all.flatMap((item) => {
      if (!between(item.from)) return [item];
      mark(item, 'failing');
      if (!elsewhere(item)) return sentInto(item.from);
      partlyThrough(item.from);
      return [];
    });
    // What a publisher hands to a broker that stands with another goes to that one, where it is drawn to.
    const publishing = handed.filter((item) => state.has(item.from) || !stoodIn(item, 'failing'));
    const publishers = [...new Set(publishing.filter((item) => !state.has(item.from)).map((item) => item.from))];
    for (const item of publishing) mark(item, 'failing');
    for (const publisher of publishers) state.set(publisher, 'degraded');
    if (publishers.length === 0) return;
    // A publisher that also writes somewhere has two records to keep in step, and one just failed.
    const apart = publishers.flatMap((publisher) =>
      halfDone(publisher, publishing.filter((item) => item.from === publisher))
        .filter((entry) => entry.item.class !== 'publish' && undoing(entry.item).length === 0)
        .map((entry) => `${name(publisher)} also ${doing(entry.item)}${entry.flow ? `, before this in ${entry.flow}` : ''}`),
    );
    const split = apart.length === 0 ? '' : ` ${listOf(apart)}; nothing drawn keeps ${apart.length === 1 ? 'that' : 'those'} and the message in step.`;
    notes.push({
      id: `cannot-publish:${publishers.join(',')}`,
      tone: 'question',
      note: "can't publish — then what?",
      text: `${listOf(publishers.map(name))} ${publishers.length === 1 ? 'hands' : 'hand'} work to ${name(id)}. Nothing drawn says what becomes of a message it can't ${severed ? 'get there' : 'accept'}.${split}${fact?.down ? ` ${fact.down}` : ''}`,
      focus: publishers,
      ask: `What does ${name(publishers[0]!)} do with a message it can't publish to ${name(id)}?`,
      ...cited(fact, 'down'),
    });
  };
  const stranding = (id: string, routes: readonly TrafficInteraction[]) => {
    const stranded = [...new Set(routes.filter((item) => !down.has(item.from)).map((item) => item.from))];
    if (stranded.length === 0) return;
    for (const item of routes) mark(item, 'failing');
    notes.push({
      id: `nowhere:${stranded.join(',')}`,
      tone: 'question',
      note: 'failures have nowhere to go',
      text: `${listOf(stranded.map(name))} ${stranded.length === 1 ? 'sends' : 'send'} what fails to ${name(id)}.`,
      focus: stranded,
      ask: `Where do failed messages from ${name(stranded[0]!)} go while ${away(id)}?`,
    });
  };
  for (const id of lost) {
    if (roleOf(id) !== 'messaging') continue;
    refused(id, (into.get(id) ?? []).filter((item) => item.class === 'publish'), factOf(id));
    stranding(id, graph.failuresInto(id));
  }
  // What a broker does when it restarts says nothing about one that never went down.
  for (const id of ends?.to ?? []) {
    refused(id, [...cut].filter((item) => item.to === id && item.class === 'publish' && carries(item)));
    stranding(id, [...cut].filter((item) => item.to === id && item.class === 'failure'));
  }
  // A call nobody waits on fails without anyone hearing of it: the caller carries on, and the
  // drawing is silent on the calls themselves. True of a shape that is down as of a severed route.
  const unanswered = [...(severed ? cut : lost.flatMap((id) => into.get(id) ?? [])), ...[...through].flatMap((id) => into.get(id) ?? [])].filter(
    (item) => item.class === 'request' && !item.sync && carries(item) && !state.has(item.from) && !between(item.from),
  );
  for (const [to, calls] of group(unanswered, farEnd)) {
    const callers = [...new Set(calls.map((item) => item.from))];
    for (const item of calls) mark(item, 'failing');
    for (const caller of callers) state.set(caller, 'degraded');
    notes.push({
      id: `unheard:${callers.join(',')}:${to}`,
      tone: 'question',
      note: "calls don't arrive — then what?",
      text: `${listOf(callers.map(name))} ${callers.length === 1 ? "doesn't" : "don't"} wait on ${name(to)}, so ${callers.length === 1 ? 'it carries' : 'they carry'} on. Nothing drawn says what becomes of the calls that don't arrive.`,
      focus: callers,
      ask: `What happens to calls from ${name(callers[0]!)} that don't reach ${name(to)}?`,
    });
  }

  // What the steps after the first found standing in.
  noteCovers(covers.slice(noted));
  // Who stands in is written last, and only where nothing above said otherwise: every rule above
  // reads a shape by whether anything has been said of it, so a stand-in named any earlier would
  // have been passed over by the rule that should have read it (a queue next in line that is also
  // holding, a stand-in that fails on something of its own).
  for (const cover of covers) {
    if (cover.void) continue;
    if (!state.has(cover.to)) state.set(cover.to, heirOf(cover.lost) === cover.to ? 'standing-in' : 'covering');
    if (cover.path && !state.has(cover.item.from)) state.set(cover.item.from, cover.settled ? 'rerouted' : 'unsettled');
  }
  for (const id of standing.keys()) {
    const heir = heirOf(id);
    if (heir !== undefined && !state.has(heir)) state.set(heir, 'standing-in');
  }

  // What was lost with what is down, and is not given back by what stands in for it. Service
  // carrying on somewhere else says nothing about the data that had not been copied there, the
  // messages that were taken and not finished, or the state that was only ever in memory, so each
  // is said apart and marked as lasting. Each sentence says what its own field says and no more:
  // a copy that waits says nothing of the transaction around it, a hand-off drawn exactly-once
  // nothing of what is done with the message after, durable nothing of what was in flight.
  const tookOver = new Map<string, string[]>();
  const stoodFor = (gone: string, to: string) => {
    const list = tookOver.get(gone);
    if (!list) tookOver.set(gone, [to]);
    else if (!list.includes(to)) list.push(to);
  };
  for (const cover of covers) if (!cover.void) stoodFor(cover.lost, cover.to);
  for (const id of standing.keys()) {
    const heir = heirOf(id);
    if (heir !== undefined && !failing.has(heir)) stoodFor(id, heir);
  }
  const keeps = (id: string) => roleOf(id) === 'data' || roleOf(id) === 'messaging';
  for (const [gone, list] of tookOver) {
    if (!keeps(gone)) continue;
    for (const to of list) {
      if (!keeps(to)) continue;
      const copy = graph.copiesInto(to).find((entry) => entry.from === gone);
      if (!copy) {
        if (roleOf(gone) !== 'data' || roleOf(to) !== 'data') continue;
        notes.push({
          id: `no-copy:${to}:${gone}`,
          tone: 'question',
          note: 'has what it held?',
          text: `${name(to)} stands in for ${name(gone)}, and nothing drawn copies what ${name(gone)} held to it.`,
          focus: [to],
          ask: `How does ${name(to)} get what ${name(gone)} held?`,
          lasts: true,
        });
      } else if (copy.mode === 'async') {
        notes.push({
          id: `copied-async:${to}:${gone}`,
          tone: 'effect',
          note: 'copied asynchronously',
          text: `${name(gone)} copies to ${name(to)} asynchronously, as drawn, so nothing drawn says the last writes reached ${name(to)}.`,
          focus: [to],
          lasts: true,
        });
      } else if (copy.mode === 'sync') {
        notes.push({
          id: `copied-sync:${to}:${gone}`,
          tone: 'shield',
          note: 'copied synchronously',
          text: `${name(gone)} copies to ${name(to)} synchronously, as drawn: a write waits for its copy. Nothing drawn says what becomes of a write that was in flight.`,
          focus: [to],
          lasts: true,
        });
      } else {
        notes.push({
          id: `copied:${to}:${gone}`,
          tone: 'question',
          note: 'waits for the copy?',
          text: `${name(gone)} copies to ${name(to)}, and nothing drawn says whether a write waits for the copy.`,
          focus: [to],
          ask: `Does a write to ${name(gone)} wait until ${name(to)} has it?`,
          lasts: true,
        });
      }
    }
  }
  // A hand-off taken over by another consumer: what the one that is gone had taken and not finished.
  for (const cover of covers) {
    if (cover.void || cover.item.class !== 'deliver') continue;
    const queue = cover.item.from;
    const promised = deliveryOf(cover.item) ?? deliveryOf(cover.route);
    const key = `${cover.to}:${cover.lost}`;
    if (promised === 'at-least-once') {
      notes.push({
        id: `again:${key}`,
        tone: 'question',
        note: 'may get it again',
        text: `${name(queue)} hands ${name(cover.to)} what ${name(cover.lost)} had taken and not finished, drawn at-least-once, so that work may be done twice.`,
        focus: [cover.to],
        ask: `Is ${name(cover.to)} safe to do again what ${name(cover.lost)} had started?`,
        lasts: true,
      });
    } else if (promised === 'at-most-once') {
      notes.push({
        id: `dropped:${key}`,
        tone: 'effect',
        note: 'not handed out again',
        text: `${name(queue)} is drawn at-most-once: what ${name(cover.lost)} had taken and not finished is not handed to ${name(cover.to)}.`,
        focus: [cover.to],
        lasts: true,
      });
    } else if (promised === 'exactly-once') {
      notes.push({
        id: `once:${key}`,
        tone: 'shield',
        note: 'exactly-once, as drawn',
        text: `${name(queue)} hands messages on exactly-once, as drawn for that hand-off. What ${name(cover.to)} does with one afterwards is not covered by that.`,
        focus: [cover.to],
        lasts: true,
      });
    } else {
      notes.push({
        id: `handed-again:${key}`,
        tone: 'question',
        note: 'handed out again?',
        text: `${name(cover.to)} takes what ${name(queue)} was handing ${name(cover.lost)}. Nothing drawn says whether what ${name(cover.lost)} had taken and not finished is handed out again.`,
        focus: [cover.to],
        ask: `Does ${name(cover.to)} get what ${name(cover.lost)} had taken and not finished?`,
        lasts: true,
      });
    }
  }
  if (!severed) {
    for (const id of lost) {
      if (!keeps(id)) continue;
      // A copy fed only by what is down holds what it had: unless it stands in, it is read as stale.
      for (const copy of graph.copiesOutOf(id)) {
        const behind = copy.to;
        if (down.has(behind) || state.has(behind) || graph.copiesInto(behind).some((other) => !down.has(other.from))) continue;
        state.set(behind, 'stale');
        notes.push({
          id: `behind:${behind}:${id}`,
          tone: 'effect',
          note: 'stops being copied to',
          text: `${name(id)} is what copies to ${name(behind)}, so ${name(behind)} holds what it had when ${name(id)} went down.`,
          focus: [behind],
          lasts: true,
        });
      }
      const durability = drawn.get(id)?.durability;
      if (durability === 'durable') {
        notes.push({
          id: `kept:${id}`,
          tone: 'shield',
          note: 'keeps what it accepted',
          text: `${name(id)} is drawn as durable: it keeps what it had accepted. Nothing drawn says what was in flight is kept.`,
          focus: [id],
          lasts: true,
        });
      } else if (durability === 'ephemeral') {
        notes.push({
          id: `gone:${id}`,
          tone: 'effect',
          note: 'what it held is gone',
          text: `${name(id)} is drawn as ephemeral: what it held is gone when it returns.`,
          focus: [id],
          lasts: true,
        });
      }
    }
    // An objective someone wrote down, for what is down and what stands in for it: quoted, never read.
    for (const id of [...lost, ...[...tookOver.values()].flat().filter((to, index, all) => all.indexOf(to) === index)]) {
      const recovery = drawn.get(id)?.recovery;
      if (!recovery) continue;
      notes.push({
        id: `documented:${id}`,
        tone: 'shield',
        note: 'recovery is documented',
        text: `Documented for ${name(id)}: “${recovery}”.`,
        focus: [id],
        lasts: true,
      });
    }
  }
  // What the walk has always said of work caught half-done, missed or unheard outlasts the outage too.
  for (const note of notes) if (!note.lasts && LASTING.has(note.id.slice(0, note.id.indexOf(':')))) note.lasts = true;

  // Step 6's question about a single instance, asked once what the outage affects is counted. A
  // shape that stands with others is asked about them instead, above.
  const single = (affected: number) =>
    lost.length === 1 && targetNode?.type === 'service' && targetNode.serviceKind !== 'external' && countsInstances(targetNode) && instanceCount === 1 && affected > 0 && !standing.has(target.id);

  // A review's reading stops here. What steps 5 and 6 would add, it works out from `reach` — how
  // far work reached with nothing down — visiting only what this outage changes.
  if (reach) {
    // What is no longer reached, from what is down and from the severed connector.
    const faded = fadedBy(reach, graph, down, cut, gone);
    // Quiet, as step 5 reads it: takes part, nothing above said otherwise, and is not reached.
    const isQuiet = (id: string) => (reach.unreached.has(id) || faded.has(id)) && !state.has(id) && takesPart(id);
    const silent = (id: string) => down.has(id) || isQuiet(id);
    /** Step 5's test for a store that goes stale, asked of one store. */
    const stale = (id: string) => {
      if (analysis.nodes.get(id)?.role !== 'data' || state.has(id) || !takesPart(id) || isQuiet(id)) return false;
      const arrivals = (into.get(id) ?? []).filter((item) => item.class === 'data');
      const writing = arrivals.filter(writes);
      return (
        writing.length > 0 &&
        arrivals.some((item) => reads(item) && !silent(item.from) && !cut.has(item)) &&
        writing.every((item) => silent(item.from) || cut.has(item))
      );
    };
    // Only these are silent (down or quiet) where they were not with nothing down, or the other way
    // round: what is down, what fades, and an unreached shape the steps above said something of.
    // Everything else reads as it did with nothing down.
    const spoken = [...state.keys()].filter((id) => reach.unreached.has(id));
    const moved = [...lost, ...faded, ...spoken];
    const quiet = reach.unreached.size - spoken.length + [...faded].filter(isQuiet).length;
    // A store reads as it does with nothing down unless it changed, or something that writes or
    // reads it changed, or a route into it was severed.
    const changed = new Set<string>(state.keys());
    for (const id of faded) changed.add(id);
    for (const id of moved) for (const item of outOf.get(id) ?? []) if (item.class === 'data') changed.add(item.to);
    for (const item of cut) if (carries(item) && item.class === 'data') changed.add(item.to);
    let stores = reach.stale.size;
    for (const id of changed) stores += Number(stale(id)) - Number(reach.stale.has(id));
    const affected = [...state.values()].filter(isAffected).length + quiet + stores;
    // So too a connector, and a flow unless one of its connectors or shapes changed.
    const reread = new Set<number>();
    if (flows.length > 0) {
      const touch = (edgeId: string) => {
        for (const index of reach.flowsOver.get(edgeId) ?? []) reread.add(index);
      };
      for (const id of edgeState.keys()) touch(id);
      for (const id of moved) for (const item of outOf.get(id) ?? []) for (const edgeId of item.edgeIds) touch(edgeId);
      for (const item of cut) for (const edgeId of item.edgeIds) touch(edgeId);
      for (const id of down) for (const index of reach.flowsAt.get(id) ?? []) reread.add(index);
    }
    // Step 5 marks a route stopped when it leaves what is down or quiet, or runs over the severed
    // connector and nothing above said anything of it — asked in the order the routes come, since
    // a route marked first has then been said something of.
    const stopped = new Map<TrafficInteraction, boolean>();
    const earlier = (item: TrafficInteraction, other: TrafficInteraction) => carries(other) && reach.routeOrder.get(other)! < reach.routeOrder.get(item)!;
    const stops = (item: TrafficInteraction): boolean => {
      if (!carries(item)) return false;
      const known = stopped.get(item);
      if (known !== undefined) return known;
      const value =
        down.has(item.from) ||
        isQuiet(item.from) ||
        (cut.has(item) && item.edgeIds.every((id) => !edgeState.has(id) && !graph.carrying(id).some((other) => earlier(item, other) && stops(other))));
      stopped.set(item, value);
      return value;
    };
    // What step 5 leaves on a connector, asked only of the ones a flow read again goes over.
    const settled = new Map<string, OutageEdgeState | undefined>();
    const afterwards: EdgeStates = {
      get: (id: string) => {
        if (settled.has(id)) return settled.get(id);
        const said = edgeState.get(id);
        const value = said !== 'recovery' && graph.carrying(id).some(stops) ? 'stopped' : said;
        settled.set(id, value);
        return value;
      },
    };
    const breaks = (index: number) => (reread.has(index) ? flowBreaks(flows[index]!, afterwards, down) : reach.breaks[index]!);
    return glance(affected, breaks, Number(single(affected)));
  }

  // 5. Whatever work only reached through it goes quiet, and a store that is still read but no
  //    longer written goes stale.
  const reached = new Set<string>();
  const pending = analysis.entries.filter((id) => !down.has(id));
  for (let head = 0; head < pending.length; head += 1) {
    const at = pending[head]!;
    if (reached.has(at)) continue;
    reached.add(at);
    for (const item of outOf.get(at) ?? []) if (!gone(item)) pending.push(item.to);
  }
  const quiet: string[] = [];
  for (const node of analysis.nodes.values()) {
    if (state.has(node.id) || !takesPart(node.id)) continue;
    if (reached.has(node.id)) state.set(node.id, 'unaffected');
    else {
      state.set(node.id, 'quiet');
      quiet.push(node.id);
    }
  }
  for (const item of baseline) {
    const from = state.get(item.from);
    // Whatever the rules above left unsaid about the severed connector: nothing travels it.
    if (from === 'down' || from === 'quiet' || (cut.has(item) && !item.edgeIds.some((id) => edgeState.has(id)))) mark(item, 'stopped');
  }
  const silent = (id: string) => state.get(id) === 'down' || state.get(id) === 'quiet';
  for (const node of analysis.nodes.values()) {
    if (node.role !== 'data' || state.get(node.id) !== 'unaffected') continue;
    const arrivals = (into.get(node.id) ?? []).filter((item) => item.class === 'data');
    const writing = arrivals.filter(writes);
    const writers = [...new Set(writing.map((item) => item.from))];
    const readers = [...new Set(arrivals.filter((item) => reads(item) && !silent(item.from) && !cut.has(item)).map((item) => item.from))];
    // A writer that runs but can no longer reach the store writes nothing to it either.
    if (writers.length === 0 || readers.length === 0 || !writing.every((item) => silent(item.from) || cut.has(item))) continue;
    state.set(node.id, 'stale');
    notes.push({
      id: `stale:${node.id}`,
      tone: 'effect',
      note: 'goes stale',
      text: `${listOf(writers.map(name))} ${writers.length === 1 ? 'is' : 'are'} what ${writers.length === 1 ? 'writes' : 'write'} to ${name(node.id)}, so ${listOf(readers.map(name))} ${readers.length === 1 ? 'keeps' : 'keep'} reading what was there when ${outName} went down.`,
      focus: [node.id],
      lasts: true,
    });
  }
  if (quiet.length > 0) {
    const stores = quiet.every((id) => roleOf(id) === 'data');
    // A store nobody reaches is no longer updated only if something wrote to it; one that was
    // only read is simply no longer read.
    const written = quiet.some((id) => (into.get(id) ?? []).some((item) => item.class === 'data' && writes(item)));
    const scheduled = lost.length === 1 && categoryAt(lost[0]!) === 'scheduler';
    notes.push({
      id: `quiet:${quiet.join(',')}`,
      tone: 'effect',
      note: stores ? (written ? 'stops being updated' : 'is no longer read') : scheduled ? 'never starts' : 'nothing arrives',
      text: `Everything that reaches ${listOf(quiet.map(name))} comes through ${outName}.`,
      focus: quiet.slice(0, 4),
    });
  }

  // 6. One instance drawn, and something depends on it.
  const affected = [...state.values()].filter(isAffected).length;
  if (single(affected)) {
    notes.push({
      id: `single:${target.id}`,
      tone: 'question',
      note: 'one instance drawn',
      text: `${targetName} is drawn as a single instance, so nothing takes over when it goes.`,
      focus: [target.id],
      ask: `Should ${targetName} run more than one instance?`,
      fix: { kind: 'instances', node: target.id },
    });
  }

  // Named in the order they were drawn, which is the order the diagram is read in.
  // A Boundary is never said to carry on: something inside it may be what is down, and an arrow to
  // its edge doesn't say what answers.
  let unsaid = false;
  for (const node of nodes) if (node.type === 'group' && state.get(node.id) === 'unaffected') unsaid = state.delete(node.id);
  // Nor is whoever is drawn only to that edge: which part it needs is not drawn, so it is said to be unknown.
  const partlyLost = new Set<string>();
  for (const id of lost) {
    for (let at = drawn.get(id)?.parentId, steps = 0; at && steps <= nodes.length; at = drawn.get(at)?.parentId, steps += 1) if (!state.has(at)) partlyLost.add(at);
  }
  const vague = new Map<string, string>();
  if (partlyLost.size > 0) {
    for (const edge of edges) {
      for (const [end, other] of [[edge.source, edge.target], [edge.target, edge.source]] as const) {
        if (!partlyLost.has(end) || state.get(other) !== 'unaffected') continue;
        state.delete(other);
        vague.set(other, end);
        unsaid = true;
      }
    }
  }
  const carriesOn = nodes.filter((node) => state.get(node.id) === 'unaffected').map((node) => node.id);
  // The network carries on whatever becomes of what it leads to, so it is the last thing worth naming.
  const unaffected = [...carriesOn.filter((id) => !between(id)), ...carriesOn.filter(between)];
  // Named apart from what merely carries on: something drawn takes the work of what is down.
  const stoodBy = nodes.filter((node) => state.get(node.id) === 'covering' || state.get(node.id) === 'standing-in').map((node) => node.id);
  const rest = stoodBy.length > 0
    ? affected === 0
      ? `${listOf(stoodBy.map(name), 2)} ${stoodBy.length === 1 ? 'stands' : 'stand'} in, as drawn.`
      : `${listOf(stoodBy.map(name), 2)} ${stoodBy.length === 1 ? 'is' : 'are'} drawn to stand in; not everything drawn is settled by that.`
    : unaffected.length === 0 && unsaid
      ? affected === 0 ? `Nothing else drawn depends on ${many ? 'them' : 'it'}.` : ''
    : unaffected.length === 0
      ? `Nothing drawn carries on without ${many ? 'them' : 'it'}.`
      : affected === 0
        ? `Nothing else drawn depends on ${many ? 'them' : 'it'}.`
        : `${listOf(unaffected.map(name), 2)} ${unaffected.length === 1 ? 'carries' : 'carry'} on.`;
  // A Boundary someone marked as failing together is named for what it is: a zone lost whole is
  // one event, where a plain Boundary taken down is several shapes that happen to share a frame.
  const scope = targetNode?.type === 'group' && !many ? targetNode.failureDomain : undefined;
  const subject = ends
    ? `${fromName} can't reach ${toName}.`
    : many
      ? `${outName.charAt(0).toUpperCase()}${outName.slice(1)} are down.`
      : targetNode?.type === 'group'
        ? scope && (FAILURE_DOMAIN_WORDS as readonly string[]).includes(scope)
          ? `${targetName}, the whole ${failureDomainNoun(scope)}, is down.`
          : `Everything in ${targetName} is down.`
        : instanceCount >= 2
          ? `All ${instanceCount} ${targetName} instances are down.`
          : `${targetName} is down.`;
  // Said only where something stands in: there, "it carries on" is true of the service and says
  // nothing of the data and the work, and a reader would take one for the other.
  const open = stoodBy.length > 0 ? notes.filter((note) => note.lasts).length : 0;
  const still = open === 0 ? '' : ` ${open === 1 ? 'One thing stays' : `${open} things stay`} open about the data and the work, whatever stands in.`;
  const wholes = [...new Set(vague.values())];
  const unknown = vague.size === 0 ? '' : ` ${listOf([...vague.keys()].map(name), 2)} ${vague.size === 1 ? 'is' : 'are'} drawn to ${listOf(wholes.map(name), 2)} as a whole, so whether ${vague.size === 1 ? 'it needs' : 'they need'} this is not drawn.`;
  return finish(`${subject} ${rest}${unknown}${still}`.trim());
}

/** The walk as plain sentences — what a screen reader hears, and what an agent is handed. */
export function outageSummary(outage: Outage): string[] {
  const carryOn = outage.flows.filter((flow) => flow.state === 'unaffected').map((flow) => flow.title);
  return [
    outage.headline,
    ...outage.notes.map((note) => (note.tone === 'question' && note.ask ? `${note.text} Open: ${note.ask}` : note.text)),
    ...outage.flows.filter((flow) => flow.state !== 'unaffected').map((flow) => flow.text),
    ...(carryOn.length > 0 ? [`The ${listOf(carryOn)} ${carryOn.length === 1 ? 'flow carries' : 'flows carry'} on.`] : []),
  ];
}

/** A flow as the connectors of this graph its steps name: read once, then against each outage. */
interface FlowSteps {
  flow: DraftFlow;
  title: string;
  /** Each step's connectors that are in this graph. */
  steps: DraftEdge[][];
  /** The flow's connectors by the shape they leave. */
  leaving: Map<string, DraftEdge[]>;
  /** The step at which each connector the flow names first appears, and so each interaction
   *  (`stepOf`), remembered for the readings that share the flow. */
  first: Map<string, number>;
  at: Map<TrafficInteraction, number>;
}

/** The first step of the flow that shows any of the interaction's connectors; `Infinity` if none. */
function stepOf(flow: FlowSteps, item: TrafficInteraction): number {
  let at = flow.at.get(item);
  if (at === undefined) flow.at.set(item, (at = earliestStep(item.edgeIds, flow.first)));
  return at;
}

/** The first step of a flow that shows any of these connectors; `Infinity` when none does. */
function earliestStep(edgeIds: readonly string[], first: ReadonlyMap<string, number>): number {
  let at = Infinity;
  for (const id of edgeIds) {
    const step = first.get(id);
    if (step !== undefined && step < at) at = step;
  }
  return at;
}

function flowStepsOf(flows: readonly DraftFlow[], edgeById: ReadonlyMap<string, DraftEdge>): FlowSteps[] {
  return flows.map((flow) => {
    const steps = flow.steps.map((step) =>
      [step.edgeId, ...(step.extraEdgeIds ?? [])].flatMap((id) => {
        const edge = id ? edgeById.get(id) : undefined;
        return edge ? [edge] : [];
      }),
    );
    const leaving = new Map<string, DraftEdge[]>();
    for (const edge of steps.flat()) {
      const list = leaving.get(edge.source);
      if (list) list.push(edge);
      else leaving.set(edge.source, [edge]);
    }
    const first = new Map<string, number>();
    flow.steps.forEach((step, index) => {
      for (const id of [step.edgeId, ...(step.extraEdgeIds ?? [])]) if (id && !first.has(id)) first.set(id, index);
    });
    return { flow, title: flow.title.trim() || 'Untitled flow', steps, leaving, first, at: new Map() };
  });
}

/**
 * Each flow against the outage. Module-level, and handed only what it reads, so the reading it
 * returns holds none of `outageOf`'s working sets.
 */
function flowsThrough(
  flows: readonly FlowSteps[],
  edgeState: EdgeStates,
  down: ReadonlySet<string>,
  name: (id: string) => string,
  outDown: string,
): OutageFlow[] {
  const read: OutageFlow[] = [];
  for (const flow of flows) {
    const reading = flowThrough(flow, edgeState, down, name, outDown);
    if (reading) read.push(reading);
  }
  return read;
}

/** A flow that names no connector of this graph says nothing an outage can be read against. */
function readsNothing({ flow, steps }: FlowSteps, down: ReadonlySet<string>): boolean {
  return steps.every((edges) => edges.length === 0) && !flow.steps.some((step) => (step.extraNodeIds ?? []).some((id) => down.has(id)));
}

type Verdict = 'fails' | 'stops' | null;

/**
 * What the outage does to each of a flow's connectors on this journey. What the walk says of a
 * connector stands, with one refinement only a flow can make. A caller fails because *something*
 * it waits on fails; the flow says what it does on this journey. So where the flow goes on from
 * the shape a failing call reaches, the call fails here only if one of those next steps does.
 * Where the flow says nothing further, the call fails as the walk reads.
 */
function verdictsOf({ leaving }: FlowSteps, edgeState: EdgeStates, down: ReadonlySet<string>): (edge: DraftEdge) => Verdict {
  const verdicts = new Map<string, Verdict>();
  const verdict = (edge: DraftEdge): Verdict => {
    const known = verdicts.get(edge.id);
    if (known !== undefined) return known;
    // Held while its own next steps are read, so a loop of calls ends.
    verdicts.set(edge.id, null);
    const state = edgeState.get(edge.id);
    let result: Verdict = null;
    if (state === 'stopped') result = 'stops';
    // A connector the walk leaves unmarked (a call nobody waits on) still cannot happen when it
    // touches what is down: sent to it, the call fails; from it, nothing leaves.
    // A connector whose work is drawn to go to a stand-in is said nothing of here: the step happens.
    else if (state === undefined) result = down.has(edge.target) ? 'fails' : down.has(edge.source) ? 'stops' : null;
    else if (state === 'failing') {
      const next = down.has(edge.target) ? [] : (leaving.get(edge.target) ?? []);
      result = next.length === 0 || next.some((other) => verdict(other) !== null) ? 'fails' : null;
    }
    verdicts.set(edge.id, result);
    return result;
  };
  return verdict;
}

/** Whether `flowThrough` reads the flow as breaking: the same verdicts, read in the same order, as
 *  far as the first step that cannot happen — without the sentence a review does not read. */
function flowBreaks(prepared: FlowSteps, edgeState: EdgeStates, down: ReadonlySet<string>): boolean {
  if (readsNothing(prepared, down)) return false;
  const verdict = verdictsOf(prepared, edgeState, down);
  return prepared.flow.steps.some((step, index) => prepared.steps[index]!.map(verdict).some((value) => value !== null) || (step.extraNodeIds ?? []).some((id) => down.has(id)));
}

/** One flow against the outage, or `null` when it names nothing an outage can be read against. */
function flowThrough(
  prepared: FlowSteps,
  edgeState: EdgeStates,
  down: ReadonlySet<string>,
  name: (id: string) => string,
  outDown: string,
): OutageFlow | null {
  const { flow, title, steps } = prepared;
  const of = flow.steps.length;
  if (readsNothing(prepared, down)) return null;
  const verdict = verdictsOf(prepared, edgeState, down);
  let recovery = false;
  // A step over a connector whose work is drawn to go to a stand-in: it happens, somewhere else.
  let standIn = false;
  let first: { step: number; fails: boolean; label: string } | undefined;
  let later = 0;
  const sidestepped = new Set<string>();
  flow.steps.forEach((step, index) => {
    const edges = steps[index]!;
    const outcomes = edges.map(verdict);
    const shown = (step.extraNodeIds ?? []).filter((id) => down.has(id));
    if (outcomes.every((value) => value === null) && shown.length === 0) {
      if (edges.some((edge) => edgeState.get(edge.id) === 'recovery')) recovery = true;
      if (edges.some((edge) => edgeState.get(edge.id) === 'rerouted')) standIn = true;
      for (const edge of edges) if (edgeState.get(edge.id) === 'failing') sidestepped.add(edge.target);
      return;
    }
    if (first) {
      later += 1;
      return;
    }
    const primary = edges[0];
    first = { step: index + 1, fails: outcomes.includes('fails'), label: primary ? `${name(primary.source)} → ${name(primary.target)}` : shown.map(name).join(', ') };
  });
  if (first) {
    const more = later === 0 ? '' : ` ${later} later ${later === 1 ? 'step is' : 'steps are'} hit too.`;
    return {
      id: flow.id,
      title,
      state: 'breaks',
      step: first.step,
      of,
      note: `breaks at step ${first.step} of ${of}`,
      text: `Step ${first.step} of ${of} in ${title} (${first.label}) ${first.fails ? 'fails' : `doesn't happen: nothing travels it while ${outDown}`}.${more}`,
    };
  }
  if (standIn) return { id: flow.id, title, state: 'recovery', of, note: 'goes by its stand-in', text: `${title} carries on where a step's work is drawn to go to what stands in while ${outDown}.` };
  if (recovery) return { id: flow.id, title, state: 'recovery', of, note: 'comes into use', text: `${title} runs over a fallback or dead-letter route this outage brings into use.` };
  const aside = [...sidestepped].map(name);
  return {
    id: flow.id,
    title,
    state: 'unaffected',
    of,
    note: 'carries on',
    text: aside.length === 0 ? `${title} carries on.` : `${title} carries on: ${listOf(aside)} ${aside.length === 1 ? 'fails' : 'fail'} only where ${aside.length === 1 ? 'it waits' : 'they wait'} on something this flow doesn't use.`,
  };
}

function group(items: readonly TrafficInteraction[], key: (item: TrafficInteraction) => string): Map<string, TrafficInteraction[]> {
  const map = new Map<string, TrafficInteraction[]>();
  for (const item of items) {
    const list = map.get(key(item));
    if (list) list.push(item);
    else map.set(key(item), [item]);
  }
  return map;
}

/** Names as a sentence lists them: "A", "A and B", "A, B and C", "A, B, C and 2 more". */
export function listOf(names: string[], limit = 3): string {
  const shown = names.slice(0, limit);
  const rest = names.length - shown.length;
  if (rest > 0) return `${shown.join(', ')} and ${rest} more`;
  if (shown.length <= 1) return shown.join('');
  return `${shown.slice(0, -1).join(', ')} and ${shown[shown.length - 1]}`;
}
