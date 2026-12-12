import { describe, expect, it } from 'vitest';
import { applyUpdate } from '../src/agent/patch';
import { repairReferences } from '../src/collab/repair';
import { viewOf, type Graph } from '../src/depth/tree';
import { createDocument, createEdge, createNode } from '../src/document/factory';
import { mergeEdgesInFlows, pruneFlowSteps } from '../src/document/flow';
import { extractFragment, pasteDocument, pasteFragment } from '../src/document/operations';
import type { DraftDocument, DraftFlowStep, DraftNode } from '../src/document/types';
import { parseDocument } from '../src/document/validate';
import { exampleFileDocument } from '../src/gallery/example';
import { compactShareSnapshot } from '../src/share/compact';

/**
 * A flow step points at other things by id: its connector, what else it lights, the shape it goes
 * inside and the flow told in there. Whatever rewrites ids (a share link, a copy, an agent moving
 * shapes between views, two connectors becoming one) or removes what an id names (a delete, a
 * collaborator's edit) has to carry every one of them, or the step quietly stops showing what its
 * author meant.
 *
 * `REFERS` lists every field of a step and says which hold an id. A new field does not compile
 * until it is listed, and one that holds an id fails each path below until that path says what it
 * does with it.
 */
const REFERS = {
  id: 'the step itself',
  edgeId: 'a connector of its room',
  extraEdgeIds: 'connectors of its room',
  extraNodeIds: 'shapes of its room',
  enter: 'a shape of its room, and a flow of that shape’s inside view',
  viewport: null,
  frame: null,
  caption: null,
  note: null,
  show: null,
  down: 'shapes of its room, taken down while it is told',
} as const satisfies Record<keyof DraftFlowStep, string | null>;

type IdField = { [K in keyof typeof REFERS]: (typeof REFERS)[K] extends null ? never : K }[keyof typeof REFERS];
const ID_FIELDS = (Object.keys(REFERS) as (keyof typeof REFERS)[]).filter((key) => REFERS[key] !== null) as IdField[];

const camera = { x: 0, y: 0, zoom: 1 };

/** The step in the top view that points at everything a step can. */
const FULL: DraftFlowStep = {
  id: 's_full',
  edgeId: 'e_pay',
  extraEdgeIds: ['e_bank'],
  extraNodeIds: ['n_bank'],
  frame: { x: -40, y: -20, width: 1400, height: 400 },
  enter: { nodeId: 'n_shop', flowId: 'f_inner' },
  caption: 'Paying',
  note: 'Slowly.',
  down: ['n_pay'],
};

/** And one a view down, which does the same there. */
const INNER: DraftFlowStep = { id: 's_inner', edgeId: 'e_in', extraEdgeIds: ['e_back'], extraNodeIds: ['n_till'], enter: { nodeId: 'n_cart', flowId: 'f_deep' }, down: ['n_till'] };

/** Shop → Pay → Bank; inside Shop, Cart ⇄ Till; inside Cart, Item → Price. A flow in each view. */
function world(): DraftDocument {
  const cart: DraftNode = {
    ...createNode({ id: 'n_cart', type: 'component', text: 'Cart', x: 0, y: 0 }),
    inside: {
      nodes: [createNode({ id: 'n_item', type: 'component', text: 'Item', x: 0, y: 0 }), createNode({ id: 'n_price', type: 'component', text: 'Price', x: 400, y: 0 })],
      edges: [createEdge({ id: 'e_deep', source: 'n_item', target: 'n_price', label: 'Prices' })],
      flows: [{ id: 'f_deep', title: 'Deep', steps: [{ id: 's_deep', edgeId: 'e_deep' }] }],
      viewport: camera,
    },
  };
  const shop: DraftNode = {
    ...createNode({ id: 'n_shop', type: 'service', text: 'Shop', x: 0, y: 0 }),
    inside: {
      nodes: [cart, createNode({ id: 'n_till', type: 'component', text: 'Till', x: 400, y: 0 })],
      edges: [createEdge({ id: 'e_in', source: 'n_cart', target: 'n_till', label: 'Rings up' }), createEdge({ id: 'e_back', source: 'n_till', target: 'n_cart', label: 'Returns' })],
      flows: [{ id: 'f_inner', title: 'Inner', steps: [INNER] }],
      viewport: camera,
    },
  };
  return {
    ...createDocument('Told'),
    nodes: [shop, createNode({ id: 'n_pay', type: 'service', text: 'Pay', x: 400, y: 0 }), createNode({ id: 'n_bank', type: 'service', text: 'Bank', x: 800, y: 0 })],
    edges: [createEdge({ id: 'e_pay', source: 'n_shop', target: 'n_pay', label: 'Pays' }), createEdge({ id: 'e_bank', source: 'n_pay', target: 'n_bank', label: 'Settles' })],
    flows: [{ id: 'f_top', title: 'Top', steps: [FULL] }],
  };
}

/** What a step points at, by what a person would call each thing. `missing` for an id that names nothing. */
function named(room: Graph, step: DraftFlowStep) {
  const node = (id: string) => room.nodes.find((entry) => entry.id === id)?.text ?? `missing ${id}`;
  const edge = (id: string) => room.edges.find((entry) => entry.id === id)?.label ?? `missing ${id}`;
  const entered = step.enter ? room.nodes.find((entry) => entry.id === step.enter!.nodeId) : undefined;
  const flow = (id: string) => entered?.inside?.flows.find((entry) => entry.id === id)?.title ?? `missing ${id}`;
  return {
    edgeId: step.edgeId === undefined ? undefined : edge(step.edgeId),
    extraEdgeIds: step.extraEdgeIds?.map(edge),
    extraNodeIds: step.extraNodeIds?.map(node),
    enter: step.enter ? { nodeId: node(step.enter.nodeId), ...(step.enter.flowId === undefined ? {} : { flowId: flow(step.enter.flowId) }) } : undefined,
    down: step.down?.map(node),
  };
}

const TOP = { edgeId: 'Pays', extraEdgeIds: ['Settles'], extraNodeIds: ['Bank'], enter: { nodeId: 'Shop', flowId: 'Inner' }, down: ['Pay'] };
const BELOW = { edgeId: 'Rings up', extraEdgeIds: ['Returns'], extraNodeIds: ['Till'], enter: { nodeId: 'Cart', flowId: 'Deep' }, down: ['Till'] };

type Checks = Record<IdField, () => void>;

/** A path that gives things new ids, or moves them: each reference still names what it named. */
function carried(run: () => { room: Graph; step: DraftFlowStep; was: ReturnType<typeof named> }): Checks {
  const field = (key: Exclude<IdField, 'id'>) => () => {
    const { room, step, was } = run();
    expect(named(room, step)[key]).toEqual(was[key]);
  };
  return {
    id: () => expect(run().step.id).toMatch(/\S/),
    edgeId: field('edgeId'),
    extraEdgeIds: field('extraEdgeIds'),
    extraNodeIds: field('extraNodeIds'),
    enter: field('enter'),
    down: field('down'),
  };
}

const onlyStep = (room: Graph | undefined): DraftFlowStep => room!.flows[0]!.steps[0]!;
const reopened = (file: DraftDocument): DraftDocument => {
  const parsed = parseDocument(JSON.parse(JSON.stringify(file)));
  if (!parsed.ok) throw new Error(parsed.error);
  expect(parsed.repairs).toEqual([]);
  return parsed.document;
};
const shared = (file: DraftDocument): DraftDocument => reopened(compactShareSnapshot(JSON.stringify({ document: file })).document);
const shopOf = (file: Graph): DraftNode => file.nodes.find((node) => node.text === 'Shop')!;

/** The store with a Mall beside it, which already holds a shape of its own. */
function mall(): DraftDocument {
  const file = world();
  const owner: DraftNode = {
    ...createNode({ id: 'n_mall', type: 'service', text: 'Mall', x: 1400, y: 0 }),
    inside: { nodes: [createNode({ id: 'n_desk', type: 'component', text: 'Desk', x: 0, y: 0 })], edges: [], flows: [], viewport: camera },
  };
  return { ...file, nodes: [...file.nodes, owner] };
}
const movedIn = (): DraftDocument => applyUpdate(mall(), [], [{ op: 'moveInside', owner: 'n_mall', ids: ['n_shop', 'n_pay', 'n_bank'] }], undefined).file;
const movedOut = (): DraftDocument => applyUpdate(movedIn(), ['n_mall'], [{ op: 'moveOutside', ids: ['n_shop', 'n_pay', 'n_bank'] }], undefined).file;

/** A delete, or a repair after someone else's: only what named the thing that went is gone. */
function pruned(prune: (removed: { edges?: string[]; nodes?: string[] }) => DraftFlowStep | undefined): Checks {
  return {
    id: () => expect(prune({ edges: ['e_bank'] })?.id).toBe(FULL.id),
    edgeId: () => expect(prune({ edges: ['e_pay'] })).toEqual({ ...FULL, edgeId: undefined }),
    extraEdgeIds: () => expect(prune({ edges: ['e_bank'] })).toEqual({ ...FULL, extraEdgeIds: undefined }),
    extraNodeIds: () => expect(prune({ nodes: ['n_bank'] })).toEqual({ ...FULL, extraNodeIds: undefined }),
    enter: () => expect(prune({ nodes: ['n_shop'] })).toEqual({ ...FULL, enter: undefined }),
    down: () => expect(prune({ nodes: ['n_pay'] })).toEqual({ ...FULL, down: undefined }),
  };
}

const PATHS: Record<string, Checks> = {
  'a share link (share/compact), in the top view': carried(() => {
    const file = shared(world());
    return { room: file, step: onlyStep(file), was: TOP };
  }),
  'a share link, a view down': carried(() => {
    const room = shopOf(shared(world())).inside!;
    return { room, step: onlyStep(room), was: BELOW };
  }),
  'a copy of a shape and its inside (reidentifyInside)': carried(() => {
    const file = world();
    const pasted = pasteFragment(file, extractFragment(file, ['n_shop']), { x: 0, y: 600 }).doc;
    const copy = pasted.nodes.find((node) => node.text === 'Shop' && node.id !== 'n_shop')!;
    const step = onlyStep(copy.inside);
    // It points at the copies, never back at what it was copied from.
    for (const id of [step.id, step.edgeId, ...step.extraEdgeIds!, ...step.extraNodeIds!, step.enter!.nodeId, step.enter!.flowId, ...step.down!]) expect(JSON.stringify(INNER)).not.toContain(`"${id}"`);
    return { room: copy.inside!, step, was: BELOW };
  }),
  'a whole diagram added to another (pasteDocument)': carried(() => {
    const pasted = pasteDocument(createDocument('Mine'), world(), { x: 200, y: 100 }).doc;
    return { room: pasted, step: onlyStep(pasted), was: TOP };
  }),
  'an agent moving shapes inside another (moveInside)': carried(() => {
    const room = viewOf(movedIn(), ['n_mall'])!;
    return { room, step: onlyStep(room), was: TOP };
  }),
  'an agent moving shapes back out (moveOutside)': carried(() => {
    const file = movedOut();
    expect(viewOf(file, ['n_mall'])!.flows).toEqual([]);
    return { room: file, step: onlyStep(file), was: TOP };
  }),
  'two connectors becoming one (mergeEdgesInFlows)': carried(() => {
    const file = world();
    const joined = { ...file, edges: [...file.edges, createEdge({ id: 'e_joined', source: 'n_shop', target: 'n_bank', label: 'Pays' })] };
    const step = onlyStep(mergeEdgesInFlows(joined, 'e_pay', 'e_bank', 'e_joined'));
    expect(step.edgeId).toBe('e_joined');
    // The second of the two it lit is the connector it now tells: said once, not twice.
    return { room: joined, step, was: { ...TOP, extraEdgeIds: undefined } };
  }),
  'a delete (pruneFlowSteps)': pruned(({ edges = [], nodes = [] }) => onlyStep(pruneFlowSteps(world(), new Set(edges), new Set(nodes)))),
  'a collaborator’s edit, repaired by the owner (collab/repair)': pruned(({ edges = [], nodes = [] }) => {
    const file = world();
    // What went is gone from the file, and the flow still names it: the repair is all that holds.
    const torn: DraftDocument = { ...file, nodes: file.nodes.filter((node) => !nodes.includes(node.id)), edges: file.edges.filter((edge) => !edges.includes(edge.id)) };
    const repaired = repairReferences(torn);
    expect(reopened(repaired).flows).toEqual(JSON.parse(JSON.stringify(repaired.flows)));
    const step = repaired.flows[0]?.steps[0];
    // A shape takes its connectors with it; the step is held to what it said about the rest.
    const lost = new Set(file.edges.filter((edge) => nodes.includes(edge.source) || nodes.includes(edge.target)).map((edge) => edge.id));
    if (!step || lost.size === 0) return step;
    const back: DraftFlowStep = { ...step };
    if (FULL.edgeId && lost.has(FULL.edgeId)) back.edgeId = FULL.edgeId;
    if (FULL.extraEdgeIds!.some((id) => lost.has(id))) back.extraEdgeIds = FULL.extraEdgeIds;
    return JSON.parse(JSON.stringify({ id: back.id, edgeId: back.edgeId, extraEdgeIds: back.extraEdgeIds, extraNodeIds: back.extraNodeIds, frame: back.frame, enter: back.enter, caption: back.caption, note: back.note, down: back.down }));
  }),
};

describe('what a flow step points at survives whatever rewrites or removes ids', () => {
  for (const [path, checks] of Object.entries(PATHS)) {
    describe(path, () => {
      it('says what it does with every field of a step that holds an id', () => {
        expect(Object.keys(checks).sort()).toEqual([...ID_FIELDS].sort());
      });
      for (const key of ID_FIELDS) it(`${key}: ${REFERS[key]}`, () => checks[key]());
    });
  }
});

describe('a share link', () => {
  it('keeps the bundled example’s walkthrough going inside Orders, then Checkout, each with its flow', () => {
    const example = exampleFileDocument();
    const arrived = shared(example);
    const going = (room: Graph) => room.flows.flatMap((flow) => flow.steps).filter((step) => step.enter);
    expect(going(arrived).map((step) => named(arrived, step).enter)).toEqual(going(example).map((step) => named(example, step).enter));
    const orders = arrived.nodes.find((node) => node.text === 'Orders')!;
    expect(going(arrived).map((step) => step.enter)).toEqual([{ nodeId: orders.id, flowId: orders.inside!.flows[0]!.id }]);
    const checkout = orders.inside!.nodes.find((node) => node.text === 'Checkout')!;
    expect(going(orders.inside!).map((step) => step.enter)).toEqual([{ nodeId: checkout.id, flowId: checkout.inside!.flows[0]!.id }]);
    expect(checkout.inside!.flows[0]!.steps.length).toBeGreaterThan(0);
  });

  it('shared again after the diagram changed, still goes inside the same shape', () => {
    const first = shared(world());
    // A shape drawn ahead of the others: every id after it is handed out one later.
    const edited: DraftDocument = { ...first, nodes: [createNode({ id: 'n_new', type: 'note', text: 'New', x: 0, y: 400 }), ...first.nodes] };
    const second = shared(edited);
    expect(named(second, onlyStep(second))).toEqual(TOP);
    expect(named(shopOf(second).inside!, onlyStep(shopOf(second).inside))).toEqual(BELOW);
  });

  it('never points a way inside at something else: a flow that is not in there is left unnamed', () => {
    const file = world();
    // "f_0" is the id the first flow of a shared copy is given.
    const dangling: DraftDocument = { ...file, flows: [{ ...file.flows[0]!, steps: [{ ...FULL, enter: { nodeId: 'n_shop', flowId: 'f_0' } }] }] };
    const arrived = shared(dangling);
    expect(onlyStep(arrived).enter).toEqual({ nodeId: shopOf(arrived).id });
  });
});

describe('an agent moving shapes between views', () => {
  it('takes the picture a step pinned along with the shapes it is of', () => {
    const before = mall();
    const inside = viewOf(movedIn(), ['n_mall'])!;
    const offset = (room: Graph, step: DraftFlowStep) => ({ x: step.frame!.x - shopOf(room).x, y: step.frame!.y - shopOf(room).y, width: step.frame!.width, height: step.frame!.height });
    // Beside what the Mall already held, so they did move.
    expect(shopOf(inside).x === shopOf(before).x && shopOf(inside).y === shopOf(before).y).toBe(false);
    expect(offset(inside, onlyStep(inside))).toEqual(offset(before, FULL));
    const out = movedOut();
    expect(offset(out, onlyStep(out))).toEqual(offset(before, FULL));
  });

  it('refuses to leave a step going inside a shape that moved away', () => {
    const file = mall();
    // Told with Pay and Bank, which stay, and going inside Shop, which is asked to move.
    const tour: DraftDocument = { ...file, flows: [{ id: 'f_tour', title: 'Tour', steps: [{ id: 't1', edgeId: 'e_bank', enter: { nodeId: 'n_shop' } }] }] };
    expect(() => applyUpdate(tour, [], [{ op: 'moveInside', owner: 'n_mall', ids: ['n_shop'] }], undefined)).toThrow(/Flow "Tour" spans the overview and the detail/);
    // And the same from an inside view: Cart moves out, the flow that goes inside it stays.
    const inner: DraftDocument = applyUpdate(world(), ['n_shop'], [{ op: 'update', id: 'f_inner', set: { title: 'Inner' } }], undefined).file;
    const shop = shopOf(inner);
    const staying: DraftDocument = {
      ...inner,
      nodes: inner.nodes.map((node) => (node.id === shop.id ? { ...shop, inside: { ...shop.inside!, edges: [], flows: [{ id: 'f_inner', title: 'Inner', steps: [{ id: 's_inner', extraNodeIds: ['n_till'], enter: { nodeId: 'n_cart' } }] }] } } : node)),
    };
    expect(() => applyUpdate(staying, ['n_shop'], [{ op: 'moveOutside', ids: ['n_cart'] }], undefined)).toThrow(/Flow "Inner" is told with shapes that stay inside as well as ones that move out/);
  });

  it('moves out a flow told only by going inside the shapes that move', () => {
    const file = world();
    const shop = shopOf(file);
    const only: DraftDocument = {
      ...file,
      flows: [],
      nodes: file.nodes.map((node) => (node.id === shop.id ? { ...shop, inside: { ...shop.inside!, edges: [], flows: [{ id: 'f_inner', title: 'Inner', steps: [{ id: 's_inner', enter: { nodeId: 'n_cart', flowId: 'f_deep' } }] }] } } : node)),
    };
    const out = applyUpdate(only, ['n_shop'], [{ op: 'moveOutside', ids: ['n_cart'] }], undefined).file;
    expect(out.flows.map((flow) => flow.steps)).toEqual([[{ id: 's_inner', enter: { nodeId: 'n_cart', flowId: 'f_deep' } }]]);
    expect(named(out, onlyStep(out)).enter).toEqual({ nodeId: 'Cart', flowId: 'Deep' });
  });
});
