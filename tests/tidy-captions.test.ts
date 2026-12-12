import { beforeEach, describe, expect, it, vi } from 'vitest';
import { crowdedCaptions, repairCaptions } from '../src/agent/captions';
import { planTidy, tidyBudget } from '../src/agent/layoutPlan';
import { measureContext } from '../src/agent/place';
import { captionProblem } from '../src/agent/route';
import { tidyView } from '../src/agent/tidy';
import { canvasCommands } from '../src/commands/registry';
import { normalizeCaptionAt } from '../src/document/captionAt';
import { categoryOf } from '../src/document/connectorSemantics';
import { createDocument, createEdge, createNode } from '../src/document/factory';
import { addEdges, addNodes, reconnectEdge, reverseEdge } from '../src/document/operations';
import type { DraftDocument, DraftEdge } from '../src/document/types';
import { parseDocument } from '../src/document/validate';
import { connectorWords } from '../src/edges/captionBox';
import { connectorRoutes } from '../src/edges/connectorRoutes';
import { describeEdge } from '../src/edges/describe';
import { CAPTION_PADDING_X, CAPTION_PADDING_Y } from '../src/edges/labelLayout';
import { labelGroupPlan } from '../src/edges/labelGroups';
import { arrowheadBox, laneIndex } from '../src/edges/routing';
import { serializeDocument } from '../src/export/project';
import { crowdedNote } from '../src/lib/arrangeFixes';
import { getMeasurer } from '../src/render/text/measure';
import { LIGHT } from '../src/render/theme/tokens';
import { __resetInteraction, useEditorStore } from '../src/store/editorStore';
import { useUiStore, type TidyPreview } from '../src/store/uiStore';
import { layoutNotes } from '../src/ui/Editor/arrangeSummary';
import { tidySummary } from '../src/ui/Editor/tidySummary';
import { stubContext } from './commandStubs';

/*
 * #183: words a connector carries that something crowds — a shape, another connector's words, line
 * or arrowhead — are cleared with the smallest change that does it, judged on the words as drawn.
 */

const service = (id: string, x: number, y: number, w = 100, h = 60) => createNode({ id, type: 'service', x, y, width: w, height: h, text: id.toUpperCase() });
const pin = (edge: DraftEdge): DraftEdge => ({ ...edge, sourceAnchor: { side: 'right', offset: 0.5 }, targetAnchor: { side: 'left', offset: 0.5 } });

/** A long labelled connector, and an unlabelled one running straight down through the middle of its words. */
function crossed(): DraftDocument {
  return addEdges(addNodes(createDocument('Captions'), [service('a', 0, 0), service('b', 1000, 0), service('c', 520, -300, 60, 40), service('d', 520, 300, 60, 40)]), [
    createEdge({ id: 'e1', source: 'a', target: 'b', label: 'after 3 attempts' }),
    createEdge({ id: 'v0', source: 'c', target: 'd' }),
  ]);
}

/** `fenced`, with `e2`'s words sitting in `e1`'s one spare spot, both crowded. */
function contested(held = false): DraftDocument {
  const hold = (node: ReturnType<typeof service>) => (held ? { ...node, held: true } : node);
  return fenced(
    { nodes: [hold(service('p', 390, -250, 60, 40)), hold(service('q', 390, 230, 60, 40))], edges: [createEdge({ id: 'e2', source: 'p', target: 'q', label: 'retry after 30s' })] },
    true,
  );
}

/** Vertical connectors through every spot along `e1`'s line but one. */
function fenced(extra: { nodes?: ReturnType<typeof service>[]; edges?: DraftEdge[] } = {}, pinned = false): DraftDocument {
  const nodes = [service('a', 0, 0), service('b', 1000, 0), service('c', 520, -300, 60, 40), service('d', 520, 300, 60, 40), ...(extra.nodes ?? [])];
  const first = createEdge({ id: 'e1', source: 'a', target: 'b', label: 'after 3 attempts' });
  const edges: DraftEdge[] = [pinned ? pin(first) : first, createEdge({ id: 'v0', source: 'c', target: 'd' }), ...(extra.edges ?? [])];
  [150, 210, 270, 330, 390, 600, 660, 720, 780, 840, 900, 960].forEach((x, i) => {
    nodes.push(service(`t${i}`, x - 10, -360, 20, 20), service(`u${i}`, x - 10, 340, 20, 20));
    edges.push(createEdge({ id: `v${i + 1}`, source: `t${i}`, target: `u${i}` }));
  });
  return addEdges(addNodes(createDocument('Captions'), nodes), edges);
}

const edge = (doc: DraftDocument, id: string) => doc.edges.find((e) => e.id === id)!;

function wordsOf(doc: DraftDocument, id: string) {
  const e = edge(doc, id);
  const byId = new Map(doc.nodes.map((n) => [n.id, n]));
  const routes = connectorRoutes(e, doc, 'transient', byId)!;
  return connectorWords(e, routes, {
    lane: laneIndex(doc.edges).get(id)?.offset ?? 0,
    source: categoryOf(byId.get(e.source)!),
    target: categoryOf(byId.get(e.target)!),
    group: labelGroupPlan(doc.nodes, doc.edges, 'transient').groupFor(id),
  });
}

describe('finding crowded words', () => {
  it('finds words a line runs through, and leaves readable ones alone', () => {
    expect(crowdedCaptions(crossed())).toEqual(['e1']);
    const clear = { ...crossed(), edges: crossed().edges.filter((e) => e.id !== 'v0') };
    expect(crowdedCaptions(clear)).toEqual([]);
  });

  it('counts another connector’s arrowhead on the words', () => {
    // A line ending just beside the words: its arrowhead reaches them, its line does not.
    const tip = { x: 100, y: 50 };
    const points = [{ x: 0, y: 50 }, tip];
    const head = arrowheadBox(points)!;
    const chip = { x: 95, y: 49, width: 60, height: 22 };
    const other = { id: 'o', points, chip: null };
    expect(captionProblem('mine', { points: [{ x: 90, y: 100 }, { x: 200, y: 100 }], chip }, [], [other], new Map([['o', head]]))).toBe('label-arrowhead');
    expect(captionProblem('mine', { points: [{ x: 90, y: 100 }, { x: 200, y: 100 }], chip }, [], [other], new Map())).toBeUndefined();
  });
});

describe('repairing crowded words', () => {
  it('moves the words along their own line first, leaving the line and its ends as drawn', () => {
    const doc = crossed();
    const repaired = repairCaptions(doc, undefined);
    expect(repaired.captions).toEqual(['e1']);
    expect(repaired.converged).toBe(true);
    const moved = edge(repaired.view, 'e1');
    expect(moved.captionAt).toBe(normalizeCaptionAt(moved.captionAt));
    expect({ ...moved, captionAt: undefined }).toEqual({ ...edge(doc, 'e1'), captionAt: undefined });
    expect(repaired.view.nodes).toBe(doc.nodes);
    expect(crowdedCaptions(repaired.view)).toEqual([]);
  });

  it('moves the words of a pinned connector and never its ends, nor a bend drawn by hand', () => {
    const pinned = { ...crossed(), edges: crossed().edges.map((e) => (e.id === 'e1' ? pin(e) : e)) };
    const repaired = repairCaptions(pinned, undefined);
    expect(edge(repaired.view, 'e1')).toMatchObject({ sourceAnchor: { side: 'right' }, targetAnchor: { side: 'left' } });
    expect(repaired.captions).toEqual(['e1']);

    const bent = { ...crossed(), edges: crossed().edges.map((e) => (e.id === 'e1' ? { ...e, waypoints: [{ x: 300, y: 30 }, { x: 800, y: 30 }] } : e)) };
    const rebent = repairCaptions(bent, undefined);
    expect(edge(rebent.view, 'e1').waypoints).toEqual([{ x: 300, y: 30 }, { x: 800, y: 30 }]);
    expect(rebent.reattached).toEqual([]);
  });

  it('leaves words with no safe spot as they are, and says so', () => {
    // Pinned, every spot along the line fenced off or taken by words that are not to be touched (e2
    // is out of scope): nothing to move them to, and no line to re-route.
    const doc = contested();
    const repaired = repairCaptions(doc, new Set(['c']));
    expect(repaired.view).toBe(doc);
    expect(repaired.left).toEqual([]);
    const inScope = repairCaptions(doc, new Set(['a', 'b']));
    expect(inScope.left).toEqual(['e1']);
    expect(inScope.unchecked).toEqual([]);
    expect(inScope.converged).toBe(true);
    // Nothing a shape nudge could clear without a kink or a new problem: the shapes stay.
    expect(inScope.view.nodes).toBe(doc.nodes);
  });

  it('looks again at words left crowded once a later repair has made room', () => {
    // e1's one free spot is taken by e2's words, and e2's words are crowded too. Visited first, e1 has
    // nowhere to go; once e2's words move, the next pass finds e1 its spot.
    const doc = contested();
    expect(crowdedCaptions(doc)).toEqual(['e1', 'e2']);
    // On its own (e2 out of scope) e1 cannot be cleared.
    expect(repairCaptions(doc, new Set(['a'])).left).toEqual(['e1']);
    const both = repairCaptions(doc, new Set(['a', 'p', 'q']));
    expect(both.captions).toEqual(['e1', 'e2']);
    expect(both.left).toEqual([]);
    expect(both.converged).toBe(true);
    expect(crowdedCaptions(both.view)).toEqual([]);
  });

  it('never touches what is out of scope, and never crowds words that were clear', () => {
    const doc = crossed();
    // In scope only through c/d: e1 is not, so its words are not repaired.
    const scoped = repairCaptions(doc, new Set(['c', 'd']));
    expect(scoped.view).toBe(doc);
    // Wherever words move, nothing that read well reads worse.
    const repaired = repairCaptions(doc, undefined);
    for (const id of crowdedCaptions(repaired.view)) expect(crowdedCaptions(doc)).toContain(id);
  });

  it('stops on its work budget and says which crowded words it never got to', async () => {
    const { withBudget } = await import('../src/agent/route');
    const doc = crossed();
    const bounded = withBudget({ work: 1 }, () => repairCaptions(doc, undefined));
    expect(bounded.partial).toBe(true);
    expect(bounded.value.converged).toBe(false);
    expect([...bounded.value.left, ...bounded.value.unchecked]).toEqual(['e1']);
    expect(bounded.value.unchecked).toEqual(['e1']);
  });

  it('gives the same answer whatever order things were drawn in', () => {
    const doc = contested();
    const shuffled = { ...doc, nodes: [...doc.nodes].reverse(), edges: [...doc.edges].reverse() };
    const a = repairCaptions(doc, undefined);
    const b = repairCaptions(shuffled, undefined);
    const spots = (view: DraftDocument) => Object.fromEntries(view.edges.filter((e) => e.captionAt !== undefined).map((e) => [e.id, e.captionAt]));
    expect(spots(b.view)).toEqual(spots(a.view));
    expect(b.captions).toEqual(a.captions);
  });
});

describe('Tidy up with crowded words', () => {
  it('repairs them as its last step, and a second run after one that finished changes nothing', () => {
    const doc = crossed();
    const once = tidyView(doc, undefined, measureContext());
    expect(once.captions).toEqual(['e1']);
    expect(once.converged).toBe(true);
    const twice = tidyView(once.view, undefined, measureContext());
    expect(twice.view).toBe(once.view);
    expect(twice.captions).toEqual([]);
  });

  it('plans the repair with what it changed and what it left', () => {
    const plan = planTidy(crossed());
    expect(plan.kind).toBe('plan');
    if (plan.kind !== 'plan') return;
    expect(plan.plan).toMatchObject({ captions: 1, captionsLeft: 0, captionsUnchecked: 0, moved: 0, reattached: 0 });
    // Held shapes are out of Tidy up's scope: e2's words stay, and e1 has nowhere to go.
    const stuck = planTidy(contested(true));
    expect(stuck).toMatchObject({ kind: 'unchanged', captionsLeft: 1 });
  });

  it('says it in plain words', () => {
    expect(tidySummary({ moved: 0, reattached: 0, captions: 1 })).toBe('1 caption moved clear');
    expect(tidySummary({ moved: 1, reattached: 0, captions: 2, captionLines: 1, captionShapes: 1 })).toBe(
      '1 shape nudged to straighten a connector, 2 captions moved clear, 1 connector re-attached to clear its caption, 1 shape nudged to clear a caption',
    );
    expect(layoutNotes({ scoped: false, captionsLeft: 2 }, 'tidy')).toEqual(['2 captions are still crowded: Tidy up found no safe change that clears them.']);
    expect(layoutNotes({ scoped: false, partial: true, captionsUnchecked: 1 }, 'tidy')).toEqual([
      'Stopped early on a large diagram. Apply it, then run Tidy up again to continue.',
      '1 crowded caption wasn’t checked yet.',
    ]);
    expect(crowdedNote(1, 'left')).toBe('1 caption is still crowded: Tidy up found no safe change that clears it.');
  });

  describe('in the editor', () => {
    beforeEach(() => {
      __resetInteraction();
      useEditorStore.setState({ history: { past: [], future: [] }, selection: { nodes: [], edges: [] }, revision: 0, mode: 'edit', path: [], outer: null });
      useUiStore.setState({ tidyPreview: null, readOnly: null, flowTrace: null });
    });

    it('applies a caption move as one undo step, and undoes it', async () => {
      useEditorStore.getState().setDocument(crossed());
      const before = useEditorStore.getState().document;
      const preview = (await useEditorStore.getState().planTidy()) as TidyPreview;
      expect(preview).toMatchObject({ captions: 1 });
      expect(useEditorStore.getState().commitTidy(preview)).toBe(true);
      expect(edge(useEditorStore.getState().document, 'e1').captionAt).toBeDefined();
      expect(useEditorStore.getState().history.past).toHaveLength(1);
      useEditorStore.getState().undo();
      expect(edge(useEditorStore.getState().document, 'e1')).toEqual(edge(before, 'e1'));
      useEditorStore.getState().redo();
      expect(edge(useEditorStore.getState().document, 'e1').captionAt).toBe(edge(preview.view, 'e1').captionAt);
    });

    it('never calls a room with crowded words it could not clear "already tidy"', async () => {
      useEditorStore.getState().setDocument(contested(true));
      const notify = vi.fn();
      const ctx = stubContext({ ui: { ...useUiStore.getState(), notify } });
      canvasCommands(ctx).find((command) => command.id === 'tidy')!.run(ctx);
      await vi.waitFor(() => expect(notify).toHaveBeenCalled());
      const [message] = notify.mock.calls[0] as [string];
      // One count for the room: e1, which it tried, and e2, whose shapes are held.
      expect(message).toBe('Nothing Tidy up can safely change. 2 captions are still crowded. Rearranging may fix them.');
      expect(message).not.toContain('Already tidy');
    });
  });
});

describe('a caption’s preferred spot in the file', () => {
  it('is kept through save and load, normalized, and refused by an older format', () => {
    const doc = { ...crossed(), edges: crossed().edges.map((e) => (e.id === 'e1' ? { ...e, captionAt: 0.31234 } : e)) };
    const reopened = parseDocument(serializeDocument(doc));
    expect(reopened.ok && edge(reopened.document, 'e1').captionAt).toBe(0.312);
    const wild = parseDocument(JSON.parse(serializeDocument({ ...doc, edges: doc.edges.map((e) => (e.id === 'e1' ? { ...e, captionAt: Number.NaN } : e)) })));
    expect(wild.ok && edge(wild.document, 'e1').captionAt).toBeUndefined();
    expect(normalizeCaptionAt(7)).toBe(0.98);
    expect(normalizeCaptionAt(-1)).toBe(0.02);
  });

  it('turns round with its connector, and goes when an end is reconnected', () => {
    const doc = { ...crossed(), edges: crossed().edges.map((e) => (e.id === 'e1' ? { ...e, captionAt: 0.3 } : e)) };
    expect(edge(reverseEdge(doc, 'e1'), 'e1').captionAt).toBe(0.7);
    expect(edge(reconnectEdge(doc, 'e1', 'target', 'd', undefined), 'e1').captionAt).toBeUndefined();
  });

  it('places the words where the canvas, the export and the checks all see them', () => {
    const doc = { ...crossed(), edges: crossed().edges.map((e) => (e.id === 'e1' ? { ...e, captionAt: 0.3, hasResponse: true, response: 'ok' } : e)) };
    const byId = new Map(doc.nodes.map((n) => [n.id, n]));
    const e1 = edge(doc, 'e1');
    const routes = connectorRoutes(e1, doc, 'transient', byId)!;
    const shared = wordsOf(doc, 'e1')!;
    const exported = describeEdge(e1, byId, { theme: LIGHT, measurer: getMeasurer(), showSequence: false, lane: 0, routes })!;
    expect(exported.boxes.words).toContainEqual({ x: shared.box.x, y: shared.box.y, width: shared.box.width, height: shared.box.height });
    // The reply's words follow the request's: moved along, never left where the request's were.
    const plain = connectorRoutes({ ...e1, captionAt: undefined }, doc, 'transient', byId)!;
    expect(routes.responseLabel).not.toEqual(plain.responseLabel);
  });

  it('measures a caption the way the export draws it, mask and all', () => {
    const a = service('a', 0, 0);
    const b = service('b', 600, 0);
    const doc = addEdges(addNodes(createDocument('Caption'), [a, b]), [createEdge({ id: 'ab', source: 'a', target: 'b', semantic: 'calls', semanticsOrigin: 'explicit' })]);
    const byId = new Map(doc.nodes.map((n) => [n.id, n]));
    const routes = connectorRoutes(edge(doc, 'ab'), doc, 'transient', byId)!;
    const shared = wordsOf(doc, 'ab')!;
    const exported = describeEdge(edge(doc, 'ab'), byId, { theme: LIGHT, measurer: getMeasurer(), showSequence: false, lane: 0, routes })!;
    const text = exported.boxes.words[0]!;
    expect({ x: text.x - CAPTION_PADDING_X, y: text.y - CAPTION_PADDING_Y, width: text.width + CAPTION_PADDING_X * 2, height: text.height + CAPTION_PADDING_Y * 2 }).toEqual(shared.box);
  });

  it('takes a label out of its group, so the group is drawn from its other members', () => {
    // Three connectors leaving one shape side by side with one label: drawn once, by the first.
    const hub = service('h', 0, 200);
    const ends = [service('x', 600, 0), service('y', 600, 200), service('z', 600, 400)];
    const edges = ends.map((end, i) => createEdge({ id: `g${i}`, source: 'h', target: end.id, label: 'publishes' }));
    const doc = addEdges(addNodes(createDocument('Group'), [hub, ...ends]), edges);
    const before = labelGroupPlan(doc.nodes, doc.edges, 'transient').groupFor('g1');
    const moved = { ...doc, edges: doc.edges.map((e) => (e.id === 'g0' ? { ...e, captionAt: 0.6 } : e)) };
    const after = labelGroupPlan(moved.nodes, moved.edges, 'transient');
    expect(after.groupFor('g0')).toBeUndefined();
    if (before) expect(after.groupFor('g1')?.members ?? []).not.toContain('g0');
  });
});

describe('the work it takes', () => {
  /** `rows` labelled connectors, each with an unlabelled one running straight through its words. */
  function crowded(rows: number): DraftDocument {
    const nodes = [];
    const edges = [];
    for (let r = 0; r < rows; r += 1) {
      const y = r * 260;
      nodes.push(service(`a${r}`, 0, y), service(`b${r}`, 1000, y), service(`c${r}`, 520, y - 110, 60, 30), service(`d${r}`, 520, y + 120, 60, 30));
      edges.push(createEdge({ id: `h${r}`, source: `a${r}`, target: `b${r}`, label: 'after 3 attempts' }), createEdge({ id: `v${r}`, source: `c${r}`, target: `d${r}` }));
    }
    return addEdges(addNodes(createDocument('Crowded'), nodes), edges);
  }

  it('clears 40 crowded captions within Tidy up’s budget, and finishes', () => {
    const plan = planTidy(crowded(40));
    expect(plan.kind).toBe('plan');
    if (plan.kind !== 'plan') return;
    expect(plan.plan).toMatchObject({ captions: 40, captionsLeft: 0, captionsUnchecked: 0, partial: false });
    expect(plan.plan.used).toBeLessThanOrEqual(tidyBudget(80));
  });

  it('never spends Tidy up’s whole budget on captions: a 300-shape diagram still finishes', async () => {
    const { buildDocumentForNodeCount } = await import('../benchmark/workloads/generator');
    const doc = buildDocumentForNodeCount(300);
    const plan = planTidy(doc);
    const said = plan.kind === 'plan' ? plan.plan : plan;
    // It stops before a verification it can't pay for, and names what it didn't get to, rather than
    // turning an ordinary Tidy up into "stopped early on a large diagram".
    expect(said.partial).toBe(false);
    expect(said.used).toBeLessThanOrEqual(tidyBudget(doc.edges.length) / 2);
  }, 30_000);

  it('costs one drawing of each connector when nothing is crowded: no assessment, no repair', async () => {
    const { withBudget } = await import('../src/agent/route');
    const doc = crowded(10);
    const clear = { ...doc, edges: doc.edges.filter((e) => !e.id.startsWith('v')) };
    const bounded = withBudget({ work: 1_000_000 }, () => repairCaptions(clear, undefined));
    expect(bounded.value.view).toBe(clear);
    expect(bounded.used).toBe(clear.edges.length);
  });
});
