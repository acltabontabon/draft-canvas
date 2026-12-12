import { afterEach, describe, expect, it } from 'vitest';
import { createDocument, createEdge, createNode } from '../src/document/factory';
import type { DraftFlow, DraftNode } from '../src/document/types';
import { buildUpOf, pickable } from '../src/presentation/buildUp';
import { flowPlanOf } from '../src/presentation/flowPlan';
import { isolationOf } from '../src/presentation/isolation';
import { beatOf, dimming, stagingFor, stagingLocked, stagingOf, storyOn } from '../src/presentation/scene';
import { explaining } from '../src/presentation/stepContext';
import { useEditorStore, type FlowPlaybackState } from '../src/store/editorStore';

/**
 * What a presentation is doing at the moment shown: the beat of the story, how much of the diagram
 * the presenter asked to keep in the picture, and whether anything is quietened for it. All of it
 * read from where the telling is, with nothing authored and nothing stored.
 *
 * The room: a shopper, a shop and a payments service in a platform, a ledger beside it, an audit
 * log wired to the ledger, and a legend nobody is wired to. The flow tells the first three
 * connectors, with a view of the whole in the middle.
 */
const node = (id: string, x: number, extra: Partial<DraftNode> = {}) => ({ ...createNode({ id, type: 'service', x, y: 0, text: id }), ...extra });
const platform: DraftNode = { ...createNode({ id: 'platform', type: 'group', x: -40, y: -60, text: 'Platform' }), width: 1000, height: 260 };
const offices: DraftNode = { ...createNode({ id: 'offices', type: 'group', x: 1400, y: -60, text: 'Offices' }), width: 400, height: 260 };
const nodes: DraftNode[] = [
  platform,
  offices,
  node('shopper', 0, { parentId: 'platform' }),
  node('shop', 300, { parentId: 'platform' }),
  node('pay', 600, { parentId: 'platform' }),
  node('ledger', 1100),
  node('audit', 1450, { parentId: 'offices' }),
  node('legend', 1900),
];
const edges = [
  createEdge({ id: 'shopper>shop', source: 'shopper', target: 'shop' }),
  createEdge({ id: 'shop>pay', source: 'shop', target: 'pay' }),
  createEdge({ id: 'pay>ledger', source: 'pay', target: 'ledger' }),
  createEdge({ id: 'ledger>audit', source: 'ledger', target: 'audit' }),
];
const steps: DraftFlow['steps'] = [
  { id: 's1', edgeId: 'shopper>shop' },
  { id: 's2', edgeId: 'shop>pay' },
  { id: 's3', frame: { x: 0, y: 0, width: 1400, height: 400 } },
  { id: 's4', edgeId: 'pay>ledger' },
];
const told: DraftFlow = { id: 'f', title: 'Paying', steps };
const authored: DraftFlow = { id: 'f', title: 'Paying', buildUp: true, steps };

const document = (flow: DraftFlow = told) => ({ ...createDocument('Shop'), nodes, edges, flows: [flow] });
const state = (playback: Partial<FlowPlaybackState>, flow: DraftFlow = told) => ({
  document: document(flow),
  flowPlayback: { active: true, flowId: 'f', step: 1, ...playback } as FlowPlaybackState,
});
const sorted = (set: ReadonlySet<string> | undefined) => [...(set ?? [])].sort();

describe('the beats of a flow', () => {
  it('are its opening, its first step, the steps after it and its closing', () => {
    expect(beatOf({ active: true, flowId: 'f', step: 0, stage: 'opening' })).toBe('establish');
    expect(beatOf({ active: true, flowId: 'f', step: 1 })).toBe('isolate');
    expect(beatOf({ active: true, flowId: 'f', step: 2 })).toBe('follow');
    expect(beatOf({ active: true, flowId: 'f', step: 4 })).toBe('follow');
    expect(beatOf({ active: true, flowId: 'f', step: 4, stage: 'closing' })).toBe('resolve');
  });

  it('are none with no flow being told: nothing playing, or the picker asking which', () => {
    expect(beatOf({ active: false, flowId: null, step: 0 })).toBeNull();
    expect(beatOf({ active: true, flowId: null, step: 0 })).toBeNull();
  });
});

describe('dimming: the rest gives way only while a step is told', () => {
  it('shows the room at full strength at the opening and the closing, which still tell the path', () => {
    for (const playback of [{ step: 0, stage: 'opening' as const }, { step: 4, stage: 'closing' as const }]) {
      expect(dimming(state(playback))).toBe(false);
      // The path is still told there: its connectors read as shown, and its step badges are lit.
      expect(explaining(state(playback))).toBe(true);
    }
  });

  it('quietens the rest at a step, and not at one that is a view of the diagram', () => {
    expect(dimming(state({ step: 1 }))).toBe(true);
    expect(dimming(state({ step: 2 }))).toBe(true);
    expect(dimming(state({ step: 3 }))).toBe(false);
    expect(dimming(state({ step: 4 }))).toBe(true);
  });

  it('dims nothing before a flow is chosen: the picker is asked over the diagram as it stands', () => {
    const picking = state({ flowId: null, step: 0 });
    expect(explaining(picking)).toBe(false);
    expect(dimming(picking)).toBe(false);
    // …nor in a room a step went inside, shown as a whole.
    const whole = state({ flowId: null, step: 0, outer: [{ path: [], flowId: 'f', step: 2 }] });
    expect(explaining(whole)).toBe(false);
    expect(dimming(whole)).toBe(false);
    expect(dimming(state({ active: false, flowId: null, step: 0 }))).toBe(false);
  });
});

describe('staging: how much of the diagram is in the picture', () => {
  it('is all of it unless the presenter asks, and the author’s way for a flow built up', () => {
    expect(stagingOf(state({}))).toBe('spotlight');
    expect(stagingOf(state({ staging: 'isolation' }))).toBe('isolation');
    expect(stagingOf(state({ staging: 'unfold' }))).toBe('unfold');
    // Written to arrive as it is told: the presenter's choice does not undo that.
    expect(stagingLocked(authored)).toBe(true);
    expect(stagingLocked(told)).toBe(false);
    expect(stagingFor(authored, { staging: 'isolation' })).toBe('unfold');
    expect(stagingOf(state({ staging: 'isolation' }, authored))).toBe('unfold');
    expect(stagingOf(state({ active: false, flowId: null, staging: 'isolation' }))).toBe('spotlight');
  });

  it('spotlight leaves everything in the picture', () => {
    expect(buildUpOf(state({ step: 2 }))).toBeNull();
  });
});

describe('isolation', () => {
  const unseenAt = (playback: Partial<FlowPlaybackState>) => buildUpOf(state({ staging: 'isolation', ...playback }));

  it('keeps what the story touches and the boundaries that hold it, and leaves the rest out', () => {
    const built = unseenAt({ step: 1 })!;
    // The legend, the audit log and the Offices boundary that holds only it: no step names them.
    expect(sorted(built.unseenNodes)).toEqual(['audit', 'legend', 'offices']);
    expect(sorted(built.unseenEdges)).toEqual(['ledger>audit']);
    // Platform holds three parts the story names, and is named by no step itself.
    expect(built.unseenNodes.has('platform')).toBe(false);
  });

  it('is the same picture at every step: nothing arrives or leaves as the story is told', () => {
    const first = unseenAt({ step: 1 })!;
    for (const step of [2, 4]) {
      const built = unseenAt({ step })!;
      expect(sorted(built.unseenNodes)).toEqual(sorted(first.unseenNodes));
      expect(sorted(built.unseenEdges)).toEqual(sorted(first.unseenEdges));
      expect(built.arrivingNodes.size + built.arrivingEdges.size).toBe(0);
    }
    // Worked out once for the telling, not once a step.
    const plan = flowPlanOf(told, edges, nodes);
    expect(isolationOf(plan, nodes, edges)).toBe(isolationOf(plan, nodes, edges));
    expect(flowPlanOf(told, edges, nodes)).toBe(plan);
  });

  it('shows the whole room at the opening and the closing, and at a step that is a view of it', () => {
    expect(unseenAt({ step: 0, stage: 'opening' })).toBeNull();
    expect(unseenAt({ step: 4, stage: 'closing' })).toBeNull();
    expect(unseenAt({ step: 3 })).toBeNull();
  });

  it('keeps what is drawn inside a boundary a step names whole', () => {
    const naming: DraftFlow = { id: 'f', title: 'Offices', steps: [{ id: 's1', edgeId: 'pay>ledger' }, { id: 's2', extraNodeIds: ['offices'] }] };
    const inside = [...edges, createEdge({ id: 'audit>audit', source: 'audit', target: 'audit' })];
    const unseen = isolationOf(flowPlanOf(naming, inside, nodes), nodes, inside);
    expect(sorted(unseen.nodes)).toEqual(['legend', 'shop', 'shopper']);
    // The audit log is in the picture with its boundary, and so is what joins things inside it.
    expect(unseen.edges.has('audit>audit')).toBe(false);
    expect(unseen.edges.has('ledger>audit')).toBe(true);
  });

  it('leaves nothing out for a flow that names nothing in the room', () => {
    const views: DraftFlow = { id: 'f', title: 'Views', steps: [{ id: 's1', frame: { x: 0, y: 0, width: 100, height: 100 } }] };
    const unseen = isolationOf(flowPlanOf(views, edges, nodes), nodes, edges);
    expect(unseen.nodes.size + unseen.edges.size).toBe(0);
  });

  it('what is left out is not there to pick, by the rule a built-up flow already keeps', () => {
    const built = unseenAt({ step: 1 });
    expect(pickable(built, { nodes: ['shop', 'legend'], edges: ['shopper>shop', 'ledger>audit'] })).toEqual({ nodes: ['shop'], edges: ['shopper>shop'] });
  });
});

describe('unfold, asked for by the presenter', () => {
  const at = (playback: Partial<FlowPlaybackState>, flow: DraftFlow = told) => buildUpOf(state({ staging: 'unfold', ...playback }, flow));

  it('opens on the whole room like any flow, and unfolds from the first step', () => {
    expect(at({ step: 0, stage: 'opening' })).toBeNull();
    const first = at({ step: 1 })!;
    // The two parts the step joins, and the boundary that holds them, which comes in with them.
    expect(sorted(first.arrivingNodes)).toEqual(['platform', 'shop', 'shopper']);
    expect(sorted(first.unseenNodes)).toEqual(['ledger', 'pay']);
    // What no step names is the context the story is told against: there from the start.
    expect(first.unseenNodes.has('legend')).toBe(false);
    expect(first.unseenNodes.has('audit')).toBe(false);
    const last = at({ step: 4 })!;
    expect(last.unseenNodes.size).toBe(0);
    expect(sorted(last.arrivingNodes)).toEqual(['ledger']);
    expect(at({ step: 4, stage: 'closing' })!.unseenNodes.size).toBe(0);
  });

  it('is the same reading an authored build-up gets, step for step', () => {
    for (const step of [1, 2, 3, 4]) {
      const asked = at({ step })!;
      const written = buildUpOf(state({ step }, authored))!;
      expect(sorted(asked.unseenNodes)).toEqual(sorted(written.unseenNodes));
      expect(sorted(asked.unseenEdges)).toEqual(sorted(written.unseenEdges));
      expect(sorted(asked.arrivingNodes)).toEqual(sorted(written.arrivingNodes));
    }
  });

  it('a flow its author built up keeps its own opening: nothing it names is there yet', () => {
    const opening = buildUpOf(state({ step: 0, stage: 'opening' }, authored))!;
    expect(sorted(opening.unseenNodes)).toEqual(['ledger', 'pay', 'platform', 'shop', 'shopper']);
  });
});

describe('storyOn', () => {
  it('is the editor’s own presentation with something shown', () => {
    expect(storyOn({ mode: 'present', flowPlayback: { active: true } })).toBe(true);
    // Present with nothing to present.
    expect(storyOn({ mode: 'present', flowPlayback: { active: false } })).toBe(false);
  });

  it('is a flow read in the viewer, which never presents', () => {
    expect(storyOn({ mode: 'edit', flowPlayback: { active: true } }, true)).toBe(true);
    // The viewer with nothing being told is only the diagram.
    expect(storyOn({ mode: 'edit', flowPlayback: { active: false } }, true)).toBe(false);
  });

  it('is not a collaborator following along while still editing', () => {
    expect(storyOn({ mode: 'edit', flowPlayback: { active: true } })).toBe(false);
    expect(storyOn({ mode: 'edit', flowPlayback: { active: true } }, false)).toBe(false);
  });
});

describe('the presenter’s choice of staging', () => {
  const playback = () => useEditorStore.getState().flowPlayback;
  afterEach(() => useEditorStore.getState().setFlowPlayback({ active: false, flowId: null, step: 0, stage: undefined }));

  it('stays from step to step and flow to flow, and goes when playback stops', () => {
    const { setFlowPlayback } = useEditorStore.getState();
    setFlowPlayback({ active: true, flowId: 'f', step: 0, stage: 'opening', staging: 'isolation' });
    setFlowPlayback({ step: 2, stage: undefined });
    expect(playback().staging).toBe('isolation');
    setFlowPlayback({ flowId: 'another', step: 0, stage: 'opening' });
    expect(playback().staging).toBe('isolation');
    // The next presentation starts as presentations do.
    setFlowPlayback({ active: false, flowId: null, step: 0, stage: undefined });
    expect(playback().staging).toBeUndefined();
    setFlowPlayback({ active: true, flowId: 'f', step: 0, stage: 'opening' });
    expect(playback().staging).toBeUndefined();
  });
});
