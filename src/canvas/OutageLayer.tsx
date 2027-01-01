import { memo, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import { Panel, useReactFlow } from '@xyflow/react';
import { applyOutageFix, goToElsewhere, keepAsOpenPoint, keptAsOpenPoint, outageFixLabel } from '../commands/outage';
import { displayNameFor } from '../document/factory';
import { drawnLookup, foldedInside, isFloor, isFolded, shownNodes } from '../document/folding';
import { failureDomainNoun } from '../document/standing';
import type { DraftNode, DraftViewport } from '../document/types';
import { CAMERA_MS } from '../camera/moves';
import { motionMs } from '../lib/motion';
import { familyOf } from '../render/text/fonts';
import { layoutText } from '../render/text/layout';
import { createRng } from '../render/roughness/seed';
import { useEditorStore } from '../store/editorStore';
import { outageIn, outageReviewIn, runtimeOf } from '../store/outage';
import { editingLockedIn, useUiStore } from '../store/uiStore';
import type { Outage, OutageFlow, OutageNote, OutageReviewEntry } from '../traffic';
import { listOf, outageNameOf, outageSummary, viewNameOf } from '../traffic/outage';
import { useShallow } from 'zustand/react/shallow';
import standingCss from '../styles/outage-standing.css?inline';
import { arrowFor, placeSketches, type Rect, type SketchRequest } from '../traffic/sketchLayout';
import { sameView } from '../camera/view';
import { headingTo, settled } from './liveCamera';
import { markerArrow, markerLoop } from './sketchPaths';

/**
 * An outage walk, told on the canvas — the way someone reviewing the diagram would mark up a
 * whiteboard.
 *
 * What is down is struck out: a shape here, a connector taken down in its own view
 * (`DraftEdgeView`). Above the diagram, one handwritten line says what went down and what
 * carries on. Beside each shape the outage reaches: a marker loop, a few words ("calls fail — no
 * fallback drawn", "holds messages while it's down") and an arrow flicked from one to the other, in
 * the order the consequence travels. Tap a note and it unfolds, in place, into the full sentence.
 *
 * A question — something the drawing leaves open — carries its answers under it: the edit that
 * would settle it, where one exists, and "Keep as open point", which leaves the question on that
 * shape in the file. Both are ordinary edits the person makes, offered only while the diagram takes
 * edits; the walk reads the diagram again as soon as one lands, so drawing an answer shows what it changes.
 *
 * Outside the drawing, docked at the canvas edge (`OutageDock`): one card that lists what each
 * outage would do before anything is taken down, and what this one does to each flow after.
 *
 * Drawn in flow space, so it pans with the shapes. Chrome, not content: nothing here is saved,
 * undone, shared or exported, and nothing can be dragged. The notes are buttons, so a keyboard
 * reaches each one, and the walk is announced as it changes. Every stroke draws itself on in turn;
 * under reduced motion it is simply there.
 */

/** A glance, not a report: past this many notes the canvas would be written over. */
const MAX_NOTES = 7;
const LINE_HEIGHT = 21;
/**
 * Handwriting is the accent, so it is rationed. Up to this many notes are written by hand beside
 * what they circle; past it the canvas would be more marker than drawing, and the notes are set in
 * the plain face instead — smaller, quieter, and quicker to read seven of. The headline stays
 * handwritten either way: one line of it is what says "this was written on the diagram".
 */
const HANDWRITTEN_NOTES = 4;
const PLAIN_LINE_HEIGHT = 18;
const FIRST_STROKE_MS = 260;
const STROKE_STAGGER_MS = 380;
const FRAME_MARGIN = 40;
/** The toolbar floats over the top of the canvas; the headline must clear it. */
const TOP_CLEARANCE = 76;
const BOTTOM_CLEARANCE = 76;
/** The outage card's width while it lists (`.dc-outage-card`) and its margins, kept clear when framing beside it. */
const LIST_ROOM = 492;
/** Room under a question's words for its answers. */
const ACTION_ROOM = 27;
const ACTION_WIDTH = { one: 136, two: 300 };

interface Placed {
  note: OutageNote;
  delay: number;
  loops: { key: string; d: string }[];
  arrows: { shaft: string; head: string }[];
  x: number;
  y: number;
  tilt: number;
  label: Rect & { lines: string[] };
}

type Bounds = { minX: number; minY: number; maxX: number; maxY: number };

/** An unfolded note's sentence (`.dc-outage-note-more`): its box, its inner padding, its line, and
 *  the space between it and the words above with its own padding top and bottom. */
const MORE_WIDTH = 290;
const MORE_PADDING = 16;
const MORE_LINE_HEIGHT = 19.5;
const MORE_GAP = 24;
/** Room under an unfolded sentence for the line that says where a product's behaviour was read. */
const SOURCE_ROOM = 22;
const PICK = 'Pick a service, queue, data store, boundary or connector to take down.';

const NO_NAMES: readonly string[] = [];
const NO_NOTES: readonly OutageNote[] = [];
const NO_STATES: ReadonlySet<string> = new Set();
/** The few words the walk gives a flow that carries on by a stand-in (`traffic/outage.ts`). */
const STAND_IN_NOTE = 'goes by its stand-in';

export const OutageLayer = memo(function OutageLayer() {
  const analysis = useEditorStore(runtimeOf);
  const outage = useEditorStore(outageIn);
  const down = useEditorStore((state) => state.outage.down);
  const cut = useEditorStore((state) => state.outage.cut);
  const live = useEditorStore((state) => state.document.nodes);
  const openPoints = useEditorStore((state) => state.document.openPoints);
  // While a shape is being dragged the notes hold still (faded) and are placed again on release:
  // laying them out sixty times a second would be work nobody can read.
  const moving = useUiStore((state) => state.interactionActive);
  // The list's row under the pointer circles its shape, so a name in the list is found in the drawing.
  const pointer = useUiStore((state) => state.outagePointer);
  // A question's answers are edits. Where the diagram takes none (a read-only copy, a past revision in
  // the history lens, a flow being traced) none is offered, as the open-point popover offers none: the
  // store refused them, a fix silently and Keep with word that the canvas was full.
  // A question's answers are edits: offered where the diagram is being drawn, never while it is
  // presented or read.
  const presenting = useEditorStore((state) => state.mode === 'present');
  const answering = !useUiStore(editingLockedIn) && !presenting;
  // The list takes the canvas's bottom-left corner; where there is room the drawing is framed
  // beside it, so what the rows name is not sitting underneath them.
  const listed = useEditorStore(listsOutages);
  const [nodes, setNodes] = useState(live);
  useEffect(() => {
    // Synchronising with the gesture, which lives in another store: hold the last layout while it runs.
    // oxlint-disable-next-line react/set-state-in-effect
    if (!moving) setNodes(live);
  }, [live, moving]);
  const [open, setOpen] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);

  // Clicking a shape to take it down also selects it; the ring and handles would then sit on top of
  // the strike-through. Dropped once per shape taken down, so selecting it afterwards still works.
  const selectedId = useEditorStore((state) => (state.selection.nodes.length === 1 && state.selection.edges.length === 0 ? state.selection.nodes[0]! : null));
  const cleared = useRef<string | null>(null);
  useEffect(() => {
    if (!down) cleared.current = null;
    else if (cleared.current !== down && selectedId === down) {
      cleared.current = down;
      useEditorStore.getState().setSelection({ nodes: [], edges: [] });
    }
  }, [down, selectedId]);

  // A tap anywhere else folds an unfolded note away again.
  useEffect(() => {
    if (!open) return;
    const close = (event: globalThis.PointerEvent) => {
      if (!(event.target instanceof Node) || !root.current?.contains(event.target)) setOpen(null);
    };
    window.addEventListener('pointerdown', close, true);
    return () => window.removeEventListener('pointerdown', close, true);
  }, [open]);

  const headline = useMemo(() => {
    if (outage) return outage.headline;
    if (cut) return 'That connector carries no work between things that run here. Pick another.';
    if (!down) return PICK;
    const gone = nodes.find((node) => node.id === down);
    return `${gone ? displayNameFor(gone) || 'That shape' : 'That shape'} takes no part in anything that runs here. Pick another.`;
  }, [outage, down, cut, nodes]);
  const drawn = useMemo(() => layout(outage, nodes, headline, open, answering), [outage, nodes, headline, open, answering]);
  useFrameNotes(drawn?.extent ?? null, outage ? `${outage.target}:${outage.instances ? 'one' : 'all'}` : listed ? 'list' : '', listed);

  if (!analysis || !drawn) return null;
  const toggle = (id: string) => setOpen((current) => (current === id ? null : id));
  const onKey = (id: string) => (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== 'Escape' || open !== id) return;
    event.preventDefault();
    event.stopPropagation();
    setOpen(null);
  };
  // Pressing a note must not start a selection box or a pan underneath it.
  const hold = (event: PointerEvent) => event.stopPropagation();
  const kept = (note: OutageNote) => keptAsOpenPoint(note, openPoints);
  const pointed = !outage && pointer ? drawnOf(nodes, pointer.ids) : [];
  const struck = outage ? struckOut(outage, nodes) : [];

  return (
    <>
      <svg className="dc-outage-sketches" data-moving={moving || undefined} width={1} height={1} aria-hidden="true">
        <OutageStrikes struck={struck} one={!!outage?.instances} />
        {pointed.map((node) => (
          <g key={`point:${node.id}`} className="dc-outage-sketch dc-outage-point" data-reaches={pointer?.reaches || undefined}>
            <path className="dc-sketch-stroke dc-sketch-loop" pathLength={1} d={markerLoop({ x: node.x - 16, y: node.y - 14, width: node.width + 32, height: node.height + 28 }, `point:${node.id}`)} />
          </g>
        ))}
        {drawn.notes.map((placed) => (
          <g key={placed.note.id} className="dc-outage-sketch" data-tone={placed.note.tone} style={{ '--dc-sketch-delay': `${placed.delay}ms` } as CSSProperties}>
            {placed.loops.map((loop) => (
              <path key={loop.key} className="dc-sketch-stroke dc-sketch-loop" d={loop.d} pathLength={1} />
            ))}
            {placed.arrows.map((arrow, index) => (
              <g key={index}>
                <path className="dc-sketch-stroke dc-sketch-arrow" d={arrow.shaft} pathLength={1} />
                <path className="dc-sketch-stroke dc-sketch-head" d={arrow.head} pathLength={1} />
              </g>
            ))}
          </g>
        ))}
      </svg>

      <div ref={root} className="dc-outage-notes" data-moving={moving || undefined} style={{ fontFamily: familyOf('hand') }}>
        <p
          className="dc-outage-headline dc-hand nodrag nopan nowheel"
          title={headline}
          style={{ transform: `translate(${drawn.headline.x}px, ${drawn.headline.y}px) rotate(-1deg)` }}
          onPointerDown={hold}
        >
          {drawn.headline.lines.map((line, index) => <Line key={index} className="dc-outage-headline-line" text={line} />)}
        </p>

        {drawn.notes.map((placed) => {
          const { note } = placed;
          const unfolded = open === note.id;
          return (
            <button
              key={note.id}
              type="button"
              className="dc-outage-note dc-hand nodrag nopan nowheel"
              data-tone={note.tone}
              data-plain={drawn.plain || undefined}
              aria-expanded={unfolded}
              style={
                {
                  transform: `translate(${placed.x}px, ${placed.y}px) rotate(${placed.tilt.toFixed(2)}deg)`,
                  '--dc-sketch-delay': `${placed.delay + 380}ms`,
                  // The face the words were measured in (`layout`): set here, not inherited.
                  fontFamily: drawn.plain ? familyOf('sans') : undefined,
                } as CSSProperties
              }
              onPointerDown={hold}
              onClick={() => toggle(note.id)}
              onKeyDown={onKey(note.id)}
            >
              <span className="dc-outage-note-mark">
                {placed.label.lines.map((line, index) => <Line key={index} className="dc-outage-note-line" text={line} />)}
              </span>
              {unfolded && <span className="dc-outage-note-more">{note.text}</span>}
            </button>
          );
        })}

        {/* Where an unfolded note's product behaviour was read: a link under the sentence, beside the
            note and not inside it, since the note is itself a button. */}
        {drawn.notes.filter((placed) => placed.note.id === open && placed.note.sources).map((placed) => (
          <p
            key={`source:${placed.note.id}`}
            className="dc-outage-source nodrag nopan nowheel"
            style={{ transform: `translate(${placed.x + 8}px, ${placed.y + placed.label.height - (answering && placed.note.ask ? ACTION_ROOM : 0) - SOURCE_ROOM + 2}px)`, fontFamily: familyOf('sans') }}
            onPointerDown={hold}
          >
            Source:{' '}
            {placed.note.sources!.map((source) => (
              <a key={source.url} href={source.url} target="_blank" rel="noreferrer">
                {source.name} documentation
              </a>
            ))}
          </p>
        ))}

        {/* A question's answers sit under its words — siblings of the note, not buttons inside one. */}
        {answering && drawn.notes.filter((placed) => placed.note.ask).map((placed) => {
          const { note } = placed;
          return (
            <div
              key={`answers:${note.id}`}
              className="dc-outage-actions nodrag nopan nowheel"
              role="group"
              aria-label={note.ask}
              style={
                {
                  transform: `translate(${placed.x + 4}px, ${placed.y + placed.label.height - ACTION_ROOM + 4}px)`,
                  fontFamily: familyOf('sans'),
                  '--dc-sketch-delay': `${placed.delay + 700}ms`,
                } as CSSProperties
              }
              onPointerDown={hold}
            >
              {note.fix && (
                <button type="button" data-primary="" onClick={() => applyOutageFix(note.fix!)}>
                  {outageFixLabel(note.fix)}
                </button>
              )}
              <button type="button" disabled={kept(note)} onClick={() => keepAsOpenPoint(note)}>
                {kept(note) ? 'Kept as open point' : 'Keep as open point'}
              </button>
            </div>
          );
        })}
      </div>

      <p className="dc-sr-only" role="status">
        {outage ? outageSummary(outage).join(' ') : headline}
      </p>
    </>
  );
});

/** The shapes drawn for `ids`, each once: what is inside a collapsed boundary is its card. */
function drawnOf(nodes: readonly DraftNode[], ids: readonly string[]): DraftNode[] {
  return [...new Set(ids.flatMap((id) => drawnLookup(nodes).get(id) ?? []))];
}

/** What is struck out. A collapsed boundary is only when nothing in it still runs: with some of it lost, its
 *  card reads as partly hit (`outageOfMany`), and the note beside it says what went. */
function struckOut(outage: Outage, nodes: readonly DraftNode[]): DraftNode[] {
  if (outage.instances) return shownNodes(nodes).filter((node) => node.id === outage.target);
  const lost = new Set(outage.lost);
  const inside = foldedInside(nodes);
  return shownNodes(nodes).filter((node) => {
    const runs = isFolded(node) ? inside.get(node.id)?.filter((id) => outage.nodes.has(id)) : undefined;
    return runs?.length ? runs.every((id) => lost.has(id)) : lost.has(node.id);
  });
}

/** What is down, struck out by hand: one stroke for one instance of several, two for the whole shape. */
function OutageStrikes({ struck, one }: { struck: readonly DraftNode[]; one: boolean }) {
  return (
    <>
      {struck.map((node) => (
        <g key={`down:${node.id}:${one ? 'one' : 'all'}`} className="dc-outage-sketch dc-outage-cross" style={{ '--dc-sketch-delay': '0ms' } as CSSProperties}>
          <path className="dc-sketch-stroke" pathLength={1} d={`M ${node.x + 6} ${node.y + 4} Q ${node.x + node.width * 0.46} ${node.y + node.height * 0.58} ${node.x + node.width - 4} ${node.y + node.height - 5}`} />
          {!one && (
            <path className="dc-sketch-stroke dc-sketch-arrow" pathLength={1} d={`M ${node.x + node.width - 7} ${node.y + 5} Q ${node.x + node.width * 0.55} ${node.y + node.height * 0.44} ${node.x + 5} ${node.y + node.height - 4}`} />
          )}
        </g>
      ))}
    </>
  );
}

/**
 * An outage a flow's step shows (`DraftFlowStep.down`, `store/outage.ts`'s `outageShown`): what is
 * down struck out, and the states every shape and connector already wears. None of a walk's own
 * writing: no headline, no notes, no answers, no card. The step's words say the rest
 * (`ui/Editor/story/StoryNarrative.tsx`). Mounted in the drawing only while such a step is told.
 */
export const OutageStagedLayer = memo(function OutageStagedLayer() {
  const outage = useEditorStore(outageIn);
  const nodes = useEditorStore((state) => state.document.nodes);
  if (!outage) return null;
  const struck = struckOut(outage, nodes);
  return (
    <svg className="dc-outage-sketches" width={1} height={1} aria-hidden="true">
      <OutageStrikes struck={struck} one={false} />
    </svg>
  );
});

/**
 * The rules for what stands in, for an outage a flow's step shows: the walk's card is not there to
 * carry them. In the page only while such a step is told.
 */
export function OutageStagedStyles() {
  return <style data-dc-outage-standing="">{standingCss}</style>;
}

/** Whether the walk is showing its list: nothing taken down yet, and something to choose from. */
function listsOutages(state: Parameters<typeof outageReviewIn>[0]): boolean {
  const review = outageReviewIn(state);
  return !!review && review.entries.length + review.connectors.length > 0;
}

/**
 * The walk's own chrome: one card at the canvas edge, outside the zooming drawing. Before anything
 * is taken down it lists what each outage would do. Once something is, it says what that outage
 * does to each flow, how much of a Service with several instances is down, and what the colours on
 * the canvas mean. Its foot is always the way out.
 */
export function OutageDock() {
  const outage = useEditorStore(outageIn);
  const listed = useEditorStore(listsOutages);
  const whole = useEditorStore((state) => state.outage.whole);
  const instances = useEditorStore((state) => {
    const node = state.outage.down ? state.document.nodes.find((item) => item.id === state.outage.down) : undefined;
    return node?.type === 'service' ? (node.replicas ?? 1) : 1;
  });
  const editor = useEditorStore.getState;
  const names = useEditorStore(useShallow((state) => (outage && outage.targets.length > 1 ? outage.targets.map((id) => outageNameOf(state.document.nodes.find((node) => node.id === id))) : NO_NAMES)));
  const several = !!outage && outage.targets.length > 1;
  const presenting = useEditorStore((state) => state.mode === 'present');
  // The title carries on from the list's: "If it goes down" becomes "While it's down".
  const title = outage ? (outage.connector ? "While it's cut off" : outage.instances ? 'While one is down' : several ? "While they're down" : "While it's down") : listed ? 'If it goes down' : 'Outage';
  // What the walk leaves open once service is back, whatever took over: named apart, never folded
  // into "it carries on".
  const lasting = outage ? outage.notes.filter((note) => note.lasts) : NO_NOTES;
  const states = outage ? new Set(outage.nodes.values()) : NO_STATES;
  const standsIn = states.has('covering') || states.has('standing-in') || states.has('rerouted');
  return (
    <Panel position="bottom-left" className="dc-outage-dock nodrag nopan nowheel" aria-label="Outage walk" data-dc-keyboard-region="">
      {/* The rules for what stands in, in the page only while a walk is open. */}
      <style data-dc-outage-standing="">{standingCss}</style>
      <section className="dc-outage-card" data-listing={(!outage && listed) || undefined} aria-label={outage ? 'What this outage does' : 'What each outage would do'}>
        <h2 className="dc-outage-card-title dc-hand" style={{ fontFamily: familyOf('hand') }}>{title}</h2>
        {outage ? (
          <div className="dc-outage-card-body">
            {several && (
              <ul className="dc-outage-down" aria-label="What is down">
                {outage.targets.map((id, index) => (
                  <li key={id}>
                    <button type="button" title="Bring this one back up" onClick={() => editor().bringBack(id)}>{names[index]}</button>
                  </li>
                ))}
              </ul>
            )}
            {!several && instances >= 2 && (
              <div className="dc-outage-extent" role="group" aria-label="How much of it is down">
                <button type="button" aria-pressed={!whole} onClick={() => editor().takeDown(outage.target, false)}>One instance</button>
                <button type="button" aria-pressed={whole} onClick={() => editor().takeDown(outage.target, true)}>All {instances}</button>
              </div>
            )}
            <OutageFlows flows={outage.flows} />
            {lasting.length > 0 && (
              <>
                <h3 id="dc-outage-lasting">Still open once it's back</h3>
                <ul className="dc-outage-rows dc-outage-lasting" aria-labelledby="dc-outage-lasting">
                  {lasting.map((note) => (
                    <li key={note.id} data-tone={note.tone === 'shield' ? 'quiet' : 'absorbs'} title={note.text}>
                      <span>{note.text}</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
            {/* A walk reads one view. What is down stands with, or is drawn again as, something in
                another: named here with the way there, never read as taking over or as not. */}
            {outage.elsewhere && (
              <>
                <h3 id="dc-outage-elsewhere">Not read in this view</h3>
                <ul className="dc-outage-rows dc-outage-elsewhere" aria-labelledby="dc-outage-elsewhere">
                  {outage.elsewhere.map((item) => {
                    const of = outageNameOf(editor().document.nodes.find((node) => node.id === item.of));
                    const where = viewNameOf(item);
                    return (
                      <li key={`${item.kind}:${item.of}:${item.path.join('/')}`}>
                        <button type="button" data-tone="quiet" title={`Go to ${where}`} onClick={() => goToElsewhere(item)}>
                          <strong>{item.kind === 'set' ? listOf(item.nodes.map(outageNameOf)) : of}</strong>
                          <span>{item.kind === 'set' ? `stands with ${of} · ${where}` : `drawn again · ${where}`}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
            <h3 id="dc-outage-legend">On the canvas</h3>
            <ul className="dc-outage-legend" aria-labelledby="dc-outage-legend">
              <li data-key="fails">fails</li>
              <li data-key="absorbs">absorbs it</li>
              {standsIn && <li data-key="stands">stands in</li>}
              {states.has('unsettled') && <li data-key="open">not settled</li>}
              <li data-key="quiet">goes quiet</li>
            </ul>
          </div>
        ) : (
          <OutageReviewList />
        )}
        <p className="dc-outage-card-foot">
          <button type="button" onClick={() => editor().endOutage()}>{outage ? 'Bring it back up' : 'Done'}</button>
          <span>{outage ? (outage.connector || presenting ? 'or click anything else to take that down instead' : 'or click anything else to take that down instead; right-click to take it down as well') : 'Read from the drawing alone: no load or timing is assumed'}</span>
        </p>
      </section>
    </Panel>
  );
}

/**
 * Before anything is taken down: every shape, Boundary and connector whose loss changes something
 * drawn, the ones that reach a person first. Each row is the walk's own reading of that one thing,
 * and choosing it takes it down — so the list is a way into the walk, never a second account of
 * it. Pointing at a row circles what it names on the canvas.
 */
function OutageReviewList() {
  const review = useEditorStore(outageReviewIn);
  const point = useUiStore((state) => state.setOutagePointer);
  // Gone with the list: once something is taken down nothing is being pointed at.
  useEffect(() => () => point(null), [point]);
  if (!review || review.entries.length + review.connectors.length === 0) return null;
  const { covered, spared, connectors } = review;
  const instanced = covered.filter((item) => item.instances !== undefined);
  const stoodIn = covered.filter((item) => item.by !== undefined);
  // What someone said fails together is the widest loss there is to read, so it is listed first
  // and apart: a zone holds the shapes the lists below name one at a time.
  const domains = review.entries.filter((entry) => entry.domain !== undefined);
  const seen = review.entries.filter((entry) => entry.domain === undefined && entry.reaches.length > 0);
  const inside = review.entries.filter((entry) => entry.domain === undefined && entry.reaches.length === 0);
  const editor = useEditorStore.getState;
  const rows = (entries: readonly OutageReviewEntry[]) =>
    entries.map((entry) => {
      const pointer = { ids: entry.focus, reaches: entry.reaches.length > 0 };
      return (
        <li key={entry.id}>
          <button
            type="button"
            title={entry.text}
            data-tone={pointer.reaches ? 'fails' : 'absorbs'}
            onPointerEnter={() => point(pointer)}
            onPointerLeave={() => point(null)}
            onFocus={() => point(pointer)}
            onBlur={() => point(null)}
            onClick={() => (entry.kind === 'connector' ? editor().cutConnector(entry.id) : editor().takeDown(entry.id))}
          >
            <strong>{entry.name}</strong>
            <span>{entry.domain ? `the whole ${failureDomainNoun(entry.domain)} · ${entry.note}` : entry.note}</span>
            {entry.questions > 0 && <em>{entry.questions === 1 ? '1 question' : `${entry.questions} questions`}</em>}
          </button>
        </li>
      );
    });
  return (
    <>
      <div className="dc-outage-card-body">
        {domains.length > 0 && (
          <>
            <h3 id="dc-outage-review-domains">Fails together</h3>
            <ul className="dc-outage-rows" aria-labelledby="dc-outage-review-domains">{rows(domains)}</ul>
          </>
        )}
        {seen.length > 0 && (
          <>
            <h3 id="dc-outage-review-seen">A person sees it</h3>
            <ul className="dc-outage-rows" aria-labelledby="dc-outage-review-seen">{rows(seen)}</ul>
          </>
        )}
        {inside.length > 0 && (
          <>
            <h3 id="dc-outage-review-inside">No one drawn waits on it</h3>
            <ul className="dc-outage-rows" aria-labelledby="dc-outage-review-inside">{rows(inside)}</ul>
          </>
        )}
        {/* Folded: most connections say what one of their ends already says above. */}
        {connectors.length > 0 && (
          <details>
            <summary id="dc-outage-review-connectors">
              Connections <span>{connectors.length}</span>
            </summary>
            <ul className="dc-outage-rows" aria-labelledby="dc-outage-review-connectors">{rows(connectors)}</ul>
          </details>
        )}
      </div>
      {(covered.length > 0 || spared.length > 0) && (
        <p className="dc-outage-card-rest">
          {instanced.length > 0 && <span>{instanced.map((item) => `${item.name} ×${item.instances}`).join(', ')}: losing one instance changes nothing drawn.</span>}
          {stoodIn.map((item) => (
            <span key={item.id}>
              {item.name}: {listOf(item.by!)} {item.by!.length === 1 ? 'stands' : 'stand'} in, as drawn.
            </span>
          ))}
          {spared.length > 0 && <span>Nothing else drawn changes without {spared.map((item) => item.name).join(', ')}.</span>}
        </p>
      )}
    </>
  );
}

/**
 * What the outage does to each flow: the ones that break first and by name, since those are what a
 * person can no longer do; the ones that carry on folded into a count once there are more than
 * two, so a diagram with many flows does not bury the ones that matter.
 */
function OutageFlows({ flows }: { flows: readonly OutageFlow[] }) {
  if (flows.length === 0) return null;
  const hit = flows.filter((flow) => flow.state !== 'unaffected');
  const rest = flows.filter((flow) => flow.state === 'unaffected');
  const tone = { breaks: 'fails', recovery: 'absorbs', unaffected: 'quiet' } as const;
  const row = (flow: OutageFlow) => (
    // A flow that carries on by a stand-in is not absorbing a failure: it reads in the calm key.
    <li key={flow.id} data-tone={flow.note === STAND_IN_NOTE ? 'stands' : tone[flow.state]} title={flow.text}>
      <strong>{flow.title}</strong> <span>{flow.note}</span>
    </li>
  );
  return (
    <>
      <h3>Your flows</h3>
      <ul className="dc-outage-rows" aria-label="What it does to each flow">
        {hit.map(row)}
        {rest.length > 2 ? (
          <li data-tone="quiet" title={rest.map((flow) => flow.title).join(', ')}>
            <span>{rest.length} flows carry on</span>
          </li>
        ) : (
          rest.map(row)
        )}
      </ul>
    </>
  );
}

/** One measured line. The space after it is invisible between block lines, but keeps the words
 *  apart in what a screen reader says and what is copied. */
function Line({ className, text }: { className: string; text: string }) {
  return (
    <>
      <span className={className}>{text}</span>{' '}
    </>
  );
}

function boundsOf(nodes: readonly DraftNode[]): Bounds | null {
  if (nodes.length === 0) return null;
  return {
    minX: Math.min(...nodes.map((node) => node.x)),
    minY: Math.min(...nodes.map((node) => node.y)),
    maxX: Math.max(...nodes.map((node) => node.x + node.width)),
    maxY: Math.max(...nodes.map((node) => node.y + node.height)),
  };
}

/** Where the notes go: each one's own few words, beside what it circles, clear of the shapes. A
 *  question has room under its words for its answers only while they are offered (`answering`). */
function layout(outage: Outage | null, nodes: readonly DraftNode[], title: string, unfolded: string | null = null, answering = true) {
  const shown = shownNodes(nodes);
  const bounds = boundsOf(shown);
  if (!bounds) return null;
  const rects = new Map<string, Rect>(shown.map((node) => [node.id, { x: node.x, y: node.y, width: node.width, height: node.height }]));
  const obstacles = shown.filter((node) => !isFloor(node)).map((node) => rects.get(node.id)!);
  // Where each is drawn: two shapes inside one collapsed boundary are circled once, as its card.
  const ringed = (note: OutageNote) => drawnOf(nodes, note.focus).map((node) => rects.get(node.id)!);

  const chosen = (outage?.notes ?? []).filter((note) => ringed(note).length > 0).slice(0, MAX_NOTES);
  const plain = chosen.length > HANDWRITTEN_NOTES;
  const labelFor = (note: OutageNote) => {
    const text = layoutText(note.note, {
      font: plain
        ? { stack: 'sans', size: 13, weight: note.tone === 'question' ? 500 : 600 }
        : { stack: 'hand', size: 17, weight: note.tone === 'question' ? 600 : 700 },
      maxWidth: 244,
      lineHeight: plain ? PLAIN_LINE_HEIGHT : LINE_HEIGHT,
      maxLines: 3,
    });
    const answered = answering && !!note.ask;
    const answers = answered ? (note.fix ? ACTION_WIDTH.two : ACTION_WIDTH.one) : 0;
    return {
      width: Math.max(Math.ceil(text.width) + 8, answers),
      height: text.height + 2 + (answered ? ACTION_ROOM : 0),
      lines: text.lines.map((line) => line.text),
    };
  };
  const requests: SketchRequest[] = chosen.map((note, index) => ({
    id: note.id,
    targets: ringed(note),
    label: labelFor(note),
    priority: index,
  }));
  // The headline's own corner is taken before any note is placed.
  const titleLayout = layoutText(title, { font: { stack: 'hand', size: 22, weight: 700 }, maxWidth: 600, lineHeight: 26.4, maxLines: 3 });
  const headline = {
    x: bounds.minX,
    y: bounds.minY - Math.max(104, titleLayout.height + 24),
    lines: titleLayout.lines.map((line) => line.text),
  };
  const headlineRect = { x: headline.x, y: headline.y, width: Math.ceil(titleLayout.width), height: titleLayout.height };
  const placed = placeSketches(requests, [...obstacles, headlineRect], { gap: 30 });
  // An unfolded note is its words plus a sentence: several times the room its place was chosen
  // for. It alone is placed again, with that room and around every other note where it stands, so
  // the sentence covers no shape and nothing else on the canvas moves.
  const at = placed.findIndex((sketch) => sketch.id === unfolded);
  const opened = requests.find((request) => request.id === unfolded);
  if (at >= 0 && opened) {
    const note = chosen.find((item) => item.id === unfolded)!;
    const sentence = layoutText(note.text, { font: { stack: 'sans', size: 13, weight: 400 }, maxWidth: MORE_WIDTH - MORE_PADDING, lineHeight: MORE_LINE_HEIGHT, maxLines: 16 });
    const label = { ...opened.label, width: Math.max(opened.label.width, MORE_WIDTH), height: opened.label.height + MORE_GAP + sentence.height + (note.sources ? SOURCE_ROOM : 0) };
    const others = placed.filter((sketch) => sketch.id !== unfolded).map((sketch) => sketch.label);
    const again = placeSketches([{ ...opened, label }], [...obstacles, headlineRect, ...others], { gap: 30 })[0];
    if (again) placed[at] = again;
  }

  // One loop per shape: a second note about the same shape points at the loop already there.
  const looped = new Set<string>();
  const byId = new Map(chosen.map((note) => [note.id, note]));
  const notes: Placed[] = placed.map((sketch, order) => {
    const rng = createRng(`note:${sketch.id}`);
    const loops: Placed['loops'] = [];
    sketch.rings.forEach((ring, index) => {
      const place = `${ring.x}:${ring.y}`;
      if (looped.has(place)) return;
      looped.add(place);
      loops.push({ key: `${sketch.id}:${index}`, d: markerLoop(ring, `${sketch.id}:${index}`) });
    });
    return {
      note: byId.get(sketch.id)!,
      delay: FIRST_STROKE_MS + order * STROKE_STAGGER_MS,
      loops,
      // A note about several shapes points at every one of them: a loop with no words beside it
      // reads as a different note, or none.
      arrows: [
        markerArrow(sketch.arrow, sketch.id),
        ...sketch.rings.slice(1).map((ring, index) => markerArrow(arrowFor(sketch.label, ring), `${sketch.id}:${index + 1}`)),
      ],
      x: sketch.label.x,
      y: sketch.label.y,
      tilt: (rng() - 0.5) * 3,
      label: sketch.label,
    };
  });
  // Everything written, shapes included: what the camera has to show for the notes to be read.
  const extent = { ...bounds, minY: headline.y, maxX: Math.max(bounds.maxX, headlineRect.x + headlineRect.width) };
  for (const note of notes) {
    extent.minX = Math.min(extent.minX, note.x);
    extent.minY = Math.min(extent.minY, note.y);
    extent.maxX = Math.max(extent.maxX, note.x + note.label.width);
    extent.maxY = Math.max(extent.maxY, note.y + note.label.height);
  }
  return { notes, headline, extent, plain };
}

/** Which drawing is on screen, as it stands: another one, another view of it or an edit is another. */
const drawnNow = (): string => {
  const { document, path, revision } = useEditorStore.getState();
  return [document.metadata.id, revision, ...path].join('/');
};

/**
 * A walk writes on the diagram, so the diagram — and the room its notes need — has to be in view:
 * once per shape taken down, the camera eases out just enough when it isn't. Never zooms in, and
 * never moves again until another shape is chosen.
 *
 * The view it moved from is given back when the walk ends. It was left where the notes had needed
 * it, so looking at an outage cost the person their place. Not when they have moved it since, drawn
 * something (the answer to a question may be outside the view they had) or gone somewhere else.
 */
function useFrameNotes(extent: Bounds | null, key: string, besideList = false) {
  const { getViewport, setViewport } = useReactFlow();
  const framed = useRef<string | null>(null);
  const moved = useRef<{ from: DraftViewport; to: DraftViewport; drawn: string } | null>(null);
  useEffect(
    () => () => {
      const view = moved.current;
      const state = useEditorStore.getState();
      // Gone for any other reason than the walk's own end (another view or diagram, a flow being
      // told, Home), it moves nothing.
      if (!view || state.outage.active || state.flowPlayback.active || drawnNow() !== view.drawn) return;
      if (!sameView(settled(getViewport()), view.to)) return;
      const duration = motionMs(CAMERA_MS.seek);
      headingTo(view.from, duration);
      void setViewport(view.from, { duration });
    },
    [getViewport, setViewport],
  );
  useEffect(() => {
    if (framed.current === key || !extent) return;
    const frame = requestAnimationFrame(() => {
      const pane = window.document.querySelector('.dc-canvas')?.getBoundingClientRect();
      if (!pane) return;
      // Spent only once it has actually looked: a render that cancels this frame must not use it up.
      framed.current = key;
      const minX = extent.minX - 16;
      const minY = extent.minY - 8;
      const maxX = extent.maxX + 16;
      const maxY = extent.maxY + 16;
      // Room for the list at the left, on a canvas wide enough to spare it. Narrower than that, the
      // list overlaps and the person pans: halving the drawing to make room would be worse.
      const listLeft = besideList && pane.width >= LIST_ROOM * 2.4 ? LIST_ROOM : 0;
      // The card of a reading says what stays open once service is back, so it is as tall as that
      // takes, and it sits in one corner. What is written on the canvas clears the card as it
      // stands: beside it or above it, whichever leaves the drawing larger. Read once for each thing
      // taken down, with the frame it decides. It used to be a fixed strip along the bottom, and a
      // longer card sat over a question's answers; a strip as tall as the card halved the drawing.
      const rect = besideList ? null : window.document.querySelector('.dc-outage-card')?.getBoundingClientRect();
      const card = rect && rect.height < pane.height / 2 && rect.width < pane.width / 2 ? { right: rect.right - pane.left + 12, top: rect.top - pane.top - 12 } : null;
      const { x, y, zoom } = getViewport();
      const within = (left: number, bottom: number) => x + minX * zoom >= left && y + minY * zoom >= TOP_CLEARANCE && x + maxX * zoom <= pane.width && y + maxY * zoom <= pane.height - bottom;
      const clearOfCard = !card || x + minX * zoom >= card.right || y + maxY * zoom <= card.top;
      if (within(listLeft, BOTTOM_CLEARANCE) && clearOfCard) return;
      const zoomFor = (left: number, bottom: number) => Math.max(0.1, Math.min(zoom, (pane.width - left - FRAME_MARGIN * 2) / (maxX - minX), (pane.height - TOP_CLEARANCE - bottom - FRAME_MARGIN) / (maxY - minY)));
      const beside = card ? { left: card.right, bottom: BOTTOM_CLEARANCE } : null;
      const above = { left: listLeft, bottom: card ? Math.max(BOTTOM_CLEARANCE, pane.height - card.top) : BOTTOM_CLEARANCE };
      const room = beside && zoomFor(beside.left, beside.bottom) > zoomFor(above.left, above.bottom) ? beside : above;
      const { left, bottom } = room;
      const next = zoomFor(left, bottom);
      const to = {
        x: left + (pane.width - left - (maxX - minX) * next) / 2 - minX * next,
        y: TOP_CLEARANCE + (pane.height - TOP_CLEARANCE - bottom - (maxY - minY) * next) / 2 - minY * next,
        zoom: next,
      };
      const here = settled({ x, y, zoom });
      // Several things taken down one after another: the view to give back is still the first.
      const kept = moved.current && sameView(here, moved.current.to) ? moved.current : { from: here, drawn: drawnNow() };
      moved.current = { ...kept, to };
      const duration = motionMs(CAMERA_MS.seek);
      headingTo(to, duration);
      void setViewport(to, { duration });
    });
    return () => cancelAnimationFrame(frame);
  }, [extent, key, besideList, getViewport, setViewport]);
}
