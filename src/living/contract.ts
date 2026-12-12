/**
 * Living Architecture: what a diagram's connected source now reads as, set against the reading
 * the person last reviewed, said as change records.
 *
 * A record is derived, never stored. It is worked out again from three things whenever any of
 * them changes: the diagram's file (what is drawn, what it cites, and the intent the person wrote
 * into it: `proposed`, `kept`, a source's `leftOut`), two snapshots of the source (the reviewed
 * baseline and the current reading), and what this device remembers (observations put off for
 * later, references it resolved quietly). The same three give the same records, byte for byte.
 *
 * The words follow the rest of Draft Canvas: a record says what a source reads as and where it
 * was read, never that a drawing is wrong, out of date or ought to change. What could not be
 * compared is said to be unknown, and an absence is only ever said of a file that was read to its
 * end (`READ_STATES`).
 *
 * Records are not checks' findings: nothing here fails a check, and `read_diagram` is unchanged.
 */

import type { Ref } from '../discovery/contract';

export const LIVING_SCHEMA = 'draftcanvas.living/1';

/**
 * What a record is about.
 *
 * - `part-*`, `link-*`: a fact or a link of the source, against what the diagram draws for it.
 *   `new` is offered only where the diagram already shows that level (see `drift.ts`'s relevance
 *   rule); `gone`, `renamed` and `changed` are only ever about something that is drawn.
 * - `reference-unresolved`: a drawing cites a place the reading no longer has, and nothing can be
 *   said for certain about where it went ("may now be at …", or "not found where cited").
 * - `evidence-unavailable`: something drawn could not be compared at all (a file not read to its
 *   end, a reader that stopped, a source that could not be reached). Never counted.
 */
export const CHANGE_KINDS = [
  'part-new',
  'part-gone',
  'part-renamed',
  'part-changed',
  'link-new',
  'link-gone',
  'link-changed',
  'reference-unresolved',
  'evidence-unavailable',
] as const;
export type ChangeKind = (typeof CHANGE_KINDS)[number];

/**
 * How much is known. `confirmed`: both readings were read to the end where it matters and they
 * differ. `potential`: the difference rests on a pairing or a reader that changed, so it is
 * reviewed on its own and never accepted in bulk. `unknown`: it could not be compared.
 */
export const CERTAINTIES = ['confirmed', 'potential', 'unknown'] as const;
export type Certainty = (typeof CERTAINTIES)[number];

/** A shape or a connector of the diagram, in the room it is drawn in (`[]` for the top view). */
export interface Subject {
  kind: 'node' | 'edge';
  id: string;
  path: readonly string[];
}

/** A property a record proposes to change, as drawn now and as the source would draw it. */
export interface FieldChange {
  field: 'name' | 'kind' | 'technology' | 'meaning';
  before?: string;
  after?: string;
}

/**
 * Why two readings were taken for one thing that moved. Only these, and only with one candidate on
 * each side (`identity.ts`):
 *
 * - `same-symbol`: the same qualified name (a type's full name, a service's own name).
 * - `file-moved`: the file it was read from is at another path with the same content.
 * - `same-relations`: the same parent and the same non-empty set of relationships.
 */
export type IdentitySignal = 'same-symbol' | 'file-moved' | 'same-relations';

export interface ChangeRecord {
  /** `c_` and a hash of the source, the kind and what it is about: the same across readings. */
  id: string;
  /** A hash of what was observed: it changes when the observation reads materially differently. */
  fingerprint: string;
  source: string;
  kind: ChangeKind;
  certainty: Certainty;
  /** The fact or link in the baseline, and in the current reading. */
  before?: string;
  after?: string;
  /** What is drawn for it. Empty for something new. */
  subjects: readonly Subject[];
  /** For something new: the drawn thing it would be placed in or beside. */
  anchor?: Subject;
  /**
   * For something new: the facts of the current reading that are already drawn, and as which
   * shape, so drawing it joins what is there (`DiscoverySelection.drawnAs`).
   */
  drawnAs?: Readonly<Record<string, string>>;
  fields?: readonly FieldChange[];
  /** For a move that was paired: what paired it. */
  because?: IdentitySignal;
  /** One sentence, in the words of `words.ts`. */
  says: string;
  /** Where it was read, in the current reading (the baseline's where nothing is current). */
  refs: readonly Ref[];
  /** Put off on this device for this observation: listed, not counted, until it reads differently. */
  later?: true;
}

/** A drawing's reference to a place that moved, resolved on this device without touching the file. */
export interface Relocated {
  subject: Subject;
  from: Ref;
  to: Ref;
  because: IdentitySignal;
}

/**
 * How the reading being compared stands to the baseline it is compared with.
 *
 * - `same`: the same branch (or the same detached commit) as the baseline was kept for.
 * - `carried`: a baseline carried over from another branch at the same commit, or by the person's
 *   "Compare on this branch": removals are `potential` until this branch has been reviewed once.
 * - `other`: another branch, at another commit, with no baseline of its own. Nothing is compared.
 * - `busy`: the repository is in the middle of a checkout, merge or rebase. Nothing is compared.
 * - `first-read`: no baseline yet. References are checked against the reading; nothing is new.
 */
export type ContextStanding = 'same' | 'carried' | 'other' | 'busy' | 'first-read';

/**
 * How fresh what is known of a connection is. Kept apart from the records: a record is only as
 * good as the reading it was worked out from, and the interface says which.
 *
 * - `checked`: the last reading was complete and nothing has changed under the folder since.
 * - `pending`: something changed under the folder since; the last records stand until it is read.
 * - `checking`: being read now.
 * - `partial`: the last reading stopped short (a limit, a cancel) or the folder is only partly
 *   watched: what was read stands, and nothing unread is said to be gone.
 * - `unavailable`: the folder could not be reached, or is not allowed in this browser.
 */
export type Freshness = 'checked' | 'pending' | 'checking' | 'partial' | 'unavailable';

/** A source's records for one diagram, and what was left quiet. */
export interface Drift {
  schema: typeof LIVING_SCHEMA;
  source: string;
  standing: ContextStanding;
  baseline?: { content: string; commit?: string };
  current: { content: string; commit?: string; complete: boolean };
  records: readonly ChangeRecord[];
  quiet: {
    /** References that moved and were resolved on this device. */
    relocated: readonly Relocated[];
    /** Records put off for later on this device. */
    later: number;
    /** Differences on a property the person kept as drawn (`kept`). */
    kept: number;
    /** Facts the person left out of this diagram (`leftOut`). */
    leftOut: number;
    /** Facts and links that touch a planned drawing (`proposed`). */
    planned: number;
    /** New facts and links with no connection to what the diagram draws: findable, not offered. */
    unrelated: { facts: number; links: number };
  };
  /** Plain sentences about the comparison as a whole (a reader version changed, a branch). */
  notes: readonly string[];
}

/** What the person chose for one record. "Not relevant here" writes `leftOut`; "Keep as drawn" writes `kept`. */
export type Choice = 'apply' | 'keep-as-drawn' | 'not-relevant' | 'later';

/** A choice, held to the observation it was made about: a record that reads differently is a new question. */
export interface Proposal {
  record: string;
  fingerprint: string;
  choice: Choice;
}

/** What a library tile or the status bar says of a diagram's sources, together. */
export interface Awareness {
  /** Confirmed and potential records not put off: what is waiting to be reviewed. */
  pending: number;
  /** Of `pending`, those that are `potential`. */
  uncertain: number;
  freshness: Freshness;
  /** When the reading these were worked out from was taken (ms since the epoch). */
  at: number;
}

/** Whether a record is one the person is waiting on: counted, and not put off for later. */
export const counted = (record: ChangeRecord): boolean => record.certainty !== 'unknown' && record.later !== true;
