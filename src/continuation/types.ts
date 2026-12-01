import type { NodeCategory } from '../document/connectorSemantics';
import type {
  Accent,
  ActorKind,
  ComponentKind,
  DatabaseKind,
  DeliveryRole,
  DraftEdge,
  DraftNode,
  DraftNodeType,
  EdgeSemantic,
  QueueKind,
  ServiceKind,
  ViewLevel,
} from '../document/types';
import type { StoreConvention } from './composition';

/**
 * When a continuation is being asked for. `'select'` is the quiet case — a single node is
 * selected and nothing else is happening — so only high-confidence candidates speak. The other
 * two are explicit: `'invoke'` is the user asking for alternatives from the keyboard (`]`), and
 * `'drop'` is a connector dragged from the node into empty canvas, which the Quick Connect menu
 * lists. Rules only ever distinguish quiet from explicit — see `isExplicit`.
 */
export type ContinuationTrigger = 'select' | 'invoke' | 'drop';

/**
 * How strongly a rule can justify itself. `primary` is "the thing you were about to draw" and may
 * appear unprompted; `secondary` is "a defensible companion" and only appears once the user has
 * shown intent to continue. There is deliberately no third tier: anything weaker than `secondary`
 * is not a rule.
 */
export type ContinuationTier = 'primary' | 'secondary';

/**
 * How sure the engine is about one candidate *in this neighborhood* — derived, never authored.
 * `high` may ghost unprompted; `medium` is only reachable by asking (cycling, the picker). Low
 * confidence is not a value: such candidates are never generated.
 */
export type ContinuationConfidence = 'high' | 'medium';

export interface IncidentEdge {
  edge: DraftEdge;
  /** The node at the other end. */
  other: DraftNode;
  category: NodeCategory;
}

/**
 * Everything a rule may look at: one node, its one-hop surroundings, and the connectors leaving
 * its outbound neighbors (so a sibling branch like `Topic → Queue → Worker` can be recognised).
 * Nothing further.
 */
export interface Neighborhood {
  node: DraftNode;
  category: NodeCategory;
  out: IncidentEdge[];
  in: IncidentEdge[];
  /** Connectors leaving each outbound neighbor, keyed by that neighbor's id. */
  outOfOut: ReadonlyMap<string, IncidentEdge[]>;
  /** Connectors arriving at each outbound neighbor from anywhere but the node itself, by that
   *  neighbor's id — a Worker drawn pulling from a Queue (`consumes`, arrow at the Queue) is one. */
  inOfOut: ReadonlyMap<string, IncidentEdge[]>;
  /**
   * What the view this node sits in is showing, if anything is known about that — see
   * `src/depth/level.ts`. Almost always `undefined`, and everything behaves as it always has when
   * it is: a level narrows what gets offered, it never adds certainty that wasn't there.
   */
  level?: ViewLevel;
  /** Stable fingerprint of the neighborhood — what a dismissal is pinned to. */
  key: string;
  /**
   * The kind most Data Stores in this view already are, when it says so plainly
   * (`composition.ts`'s `storeConventionOf`). Room-wide, so deliberately not part of `key`: adding a
   * store elsewhere must not bring back every suggestion dismissed at this shape.
   */
  storeConvention?: StoreConvention;
}

export interface FragmentNodeSpec {
  /** Fragment-local name an edge spec refers to. */
  key: string;
  type: DraftNodeType;
  serviceKind?: ServiceKind;
  databaseKind?: DatabaseKind;
  queueKind?: QueueKind;
  actorKind?: ActorKind;
  componentKind?: ComponentKind;
  deliveryRole?: DeliveryRole;
  text?: string;
  /** `'auto'` keeps a derived name live (it follows kind changes like a factory default). */
  textOrigin?: DraftNode['textOrigin'];
  accent?: Accent;
  /** `'inferred'`: the kind was taken from the view around it, not picked (`DraftNode.kindOrigin`). */
  kindOrigin?: 'inferred';
}

/** A node already on the canvas that a fragment connects to instead of creating. */
export interface FragmentExistingRef {
  key: string;
  nodeId: string;
}

export interface FragmentEdgeSpec {
  /** `'anchor'`, a `FragmentNodeSpec.key`, or a `FragmentExistingRef.key`. */
  from: 'anchor' | string;
  to: 'anchor' | string;
  deliveryAttempts?: number;
  /**
   * One of the relations the matrix *offers* for this pairing, when its default is not what the
   * rule means — a saga's compensation is a `service>service` connector, but not a `calls`. Never
   * a relation the pairing doesn't list: the engine drops such a fragment, the same way a starter's
   * `semantic` is ignored unless the matrix offers it (`starters/build.ts`). Absent, the edge
   * infers its default like any hand-drawn connector.
   */
  semantic?: EdgeSemantic;
  /** A proposed recovery action belongs to this existing forward interaction. */
  compensationFor?: string;
}

/**
 * What accepting a continuation adds, described without positions or ids. Semantics are almost
 * never stated here — every edge reads the capability matrix when materialized, exactly like a
 * hand-drawn connector. The one exception, `FragmentEdgeSpec.semantic`, can only choose among the
 * relations the matrix already offers for that pairing, so a fragment still cannot claim a
 * relationship the matrix would not allow.
 *
 * A fragment is one node (`Queue`), a short chain (`Queue → Worker`), or only a connector to
 * something already drawn (`existing`, no `nodes`).
 */
export interface Fragment {
  nodes: FragmentNodeSpec[];
  edges: FragmentEdgeSpec[];
  existing?: FragmentExistingRef[];
}

export interface ContinuationRule {
  /** Stable id: named in tests, dismissals, and the reasons table in `docs/reference/semantics.md`. */
  id: string;
  tier: ContinuationTier;
  /** What the offer is called: "Queue", "Worker", "Dead-Letter Queue". */
  label: string;
  /** One authored sentence saying why — never generated. Kept for tests and `docs/reference/semantics.md`. */
  reason: string;
  when(nb: Neighborhood, trigger: ContinuationTrigger): boolean;
  fragment(nb: Neighborhood): Fragment;
  /**
   * Whether an equivalent outgoing relationship already existing should *not* suppress the rule
   * for this trigger. A fan-out rule says yes when asked explicitly — a second Queue off a Topic
   * is the point. Default: never repeatable.
   */
  repeatable?(trigger: ContinuationTrigger): boolean;
  /**
   * `'invoke'`: only offered when asked from the keyboard, never in the Quick Connect menu (whose
   * standing presets already cover the same shapes) and never unprompted.
   */
  surfaces?: 'invoke';
  /**
   * The view levels where this rule is offered *at all* — for a rule that only makes sense at one
   * altitude ("the system this person uses" is a suggestion about a System Context view and
   * nonsense anywhere else). Strict: the level must be known and listed, so these never fire on a
   * canvas that has said nothing about itself.
   */
  levels?: readonly ViewLevel[];
  /**
   * The view levels where this rule goes quiet — for a rule that is right almost everywhere but
   * would be noise at one altitude (a dead-letter queue in a diagram of systems and the people who
   * use them). Runs everywhere else, *including* where nothing is known about the view, which is
   * what keeps every ordinary canvas behaving exactly as it always has.
   *
   * The asymmetry with `levels` is the whole policy: a level the user set can quieten a
   * suggestion, and only an explicit level can introduce one.
   */
  silentAt?: readonly ViewLevel[];
  /**
   * The anchor fans out, so a second branch shaped like one it already has is the likeliest next
   * move — ranking boosts this rule when that sibling exists (see `rank.ts`).
   */
  branches?: boolean;
  /**
   * The pill's words when they depend on the drawing — "Worker for Orders Queue" when the fragment
   * only completes what is already there. The authored `label` stays what the rule is called.
   */
  labelFor?(nb: Neighborhood): string | undefined;
  /**
   * What the drawing around it made this suggestion take, in a few plain words, when anything did:
   * "Like 2 of the 3 Data Stores in this view". Generated, so kept apart from the authored `reason`;
   * it describes a convention, never a fact anyone checked.
   */
  basis?(nb: Neighborhood): string | undefined;
}

/** The engine's output — presentation-agnostic. */
export interface Continuation {
  /** Unique per anchor: the rule id, or `connect-existing:<nodeId>`. Cycling and dismissal key on it. */
  id: string;
  /** The rule (or provider) that produced it — shared by every candidate of that kind. */
  ruleId: string;
  tier: ContinuationTier;
  confidence: ContinuationConfidence;
  /** Ranking weight from contextual signals; only meaningful relative to its siblings. */
  score: number;
  /** Short name on the ghost's pill: "Queue", "Queue → Worker", "Connect to Order Events". */
  label: string;
  /** What accepting does, as a command: "Add Queue", "Connect to Order Events". */
  actionLabel: string;
  /**
   * One authored sentence saying why this is on offer ("This queue has no consumer."). The ghost's
   * pill carries it as its tooltip and the screen-reader announcement reads it, so the suggestion
   * teaches the rule behind it. Absent for a standing preset row, which is a choice, not a reading
   * of the graph.
   */
  reason?: string;
  /** What the drawing around it made this suggestion take, when anything did (`ContinuationRule.basis`). */
  basis?: string;
  fragment: Fragment;
  /** Carried from the rule for ranking — see `ContinuationRule.branches`. */
  branches?: boolean;
  anchorId: string;
  neighborhoodKey: string;
}

/** A continuation with real, positioned elements — what a preview shows and an accept commits. */
export interface MaterializedContinuation extends Continuation {
  /** New nodes only — an existing node a fragment connects to is never copied here. */
  nodes: DraftNode[];
  edges: DraftEdge[];
  /**
   * Where the architectural sentence now ends — the last node of the fragment's chain, or the
   * existing node it connected to. Selected after accept, so continuation chains from there.
   */
  continueFromId: string;
}

/** `${anchorId}|${candidateId}|${neighborhoodKey}` — see `dismissalKey`. */
export type DismissalKey = string;
