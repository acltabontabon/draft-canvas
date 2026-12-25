import { describe, expect, it } from 'vitest';
import { createNode } from '../src/document/factory';
import type { DraftEdge, DraftNode, EdgeAnchor } from '../src/document/types';
import { connectorRoutes } from '../src/edges/connectorRoutes';
import { flattenPath, rectOf } from '../src/edges/routing';
import { describeNode, sizingContext } from '../src/nodes/describe';
import type { Shape } from '../src/render/displayList';
import { getMeasurer } from '../src/render/text/measure';

/**
 * A connector leaving or reaching a shape drawn as a glyph (a Gateway, an API, a Data Store) never
 * runs through that shape's own words. Its anchors sit on the glyph, inside a box made wider for the
 * words under it, and a connector's own two shapes are not its obstacles: a line that turned a fixed
 * stub out from the glyph turned inside the box, and ran down through its own description. Seen in
 * agent-drawn diagrams: "Payment requests" out of a 260-wide Gateway, "Updates password hash" out of
 * an Auth service with two lines of description.
 *
 * The routes are the ones the canvas (`DraftEdgeView`) and every export (`edges/describe.ts`) draw.
 */
interface Box { x: number; y: number; width: number; height: number }

const shape = (extra: Partial<DraftNode>, size?: { width: number; height: number }): DraftNode => ({
  ...createNode({ type: 'service', x: 100, y: 100, ...extra } as Parameters<typeof createNode>[0]),
  ...size,
});

/** Where `node`'s words are drawn, read off the display list the canvas and the exports draw. */
function wordsOf(node: DraftNode): Box[] {
  const drawn = describeNode(node, { ...sizingContext(), measurer: getMeasurer() });
  const boxes: Box[] = [];
  const visit = (list: readonly Shape[], dx: number, dy: number, k: number) => {
    for (const s of list) {
      if (s.t === 'group') visit(s.children, dx + (s.translate?.x ?? 0) * k, dy + (s.translate?.y ?? 0) * k, k * (s.scale ?? 1));
      else if (s.t === 'text' && s.layout.lines.length) {
        const width = s.layout.width * k;
        const left = s.align === 'middle' ? s.x * k - width / 2 : s.align === 'end' ? s.x * k - width : s.x * k;
        boxes.push({ x: node.x + dx + left, y: node.y + dy + s.y * k, width, height: s.layout.height * k });
      }
    }
  };
  visit(drawn.shapes, 0, 0, 1);
  return boxes;
}

/** Whether the run a→b (every run of a stepped line is level or plumb, its corners short arcs inside
 *  them) passes through `box`, a pixel in from its edges. */
function crosses(a: { x: number; y: number }, b: { x: number; y: number }, box: Box): boolean {
  const [x0, x1] = [Math.min(a.x, b.x), Math.max(a.x, b.x)];
  const [y0, y1] = [Math.min(a.y, b.y), Math.max(a.y, b.y)];
  return x1 > box.x + 1 && x0 < box.x + box.width - 1 && y1 > box.y + 1 && y0 < box.y + box.height - 1;
}

function throughWords(d: string, node: DraftNode): boolean {
  const words = wordsOf(node);
  const points = flattenPath(d);
  for (let i = 1; i < points.length; i += 1) {
    if (words.some((box) => crosses(points[i - 1]!, points[i]!, box))) return true;
  }
  return false;
}

const gateway = shape({ id: 'glyph', serviceKind: 'gateway', text: 'API Gateway', description: 'Single entry point routing client requests.' }, { width: 260, height: 132 });
const auth = shape({ id: 'glyph', serviceKind: 'api', text: 'Auth service', description: 'Signs people in, issues tokens and resets forgotten passwords.' }, { width: 200, height: 150 });
const store = shape({ id: 'glyph', type: 'database', text: 'Accounts', description: 'Password hashes and the sessions signed in with them.' }, { width: 220, height: 140 });

const PINS: readonly { sourceAnchor?: EdgeAnchor; targetAnchor?: EdgeAnchor }[] = [
  {},
  { sourceAnchor: { side: 'right', offset: 0.5 } },
  { sourceAnchor: { side: 'right', offset: 0.75 }, targetAnchor: { side: 'top', offset: 0.5 } },
  { sourceAnchor: { side: 'left', offset: 0.5 }, targetAnchor: { side: 'top', offset: 0.5 } },
  { sourceAnchor: { side: 'right', offset: 0.25 }, targetAnchor: { side: 'left', offset: 0.5 } },
];

/** Every way of drawing a line between `glyph` and a plain shape below it and to either side, at
 *  least a stub's length clear of it: those that cross either shape's words or are not clear. */
function crossings(glyph: DraftNode, reverse: boolean): string[] {
  const failures: string[] = [];
  for (const pins of PINS) {
    for (let dx = -240; dx <= glyph.width + 160; dx += 20) {
      for (let below = 40; below <= 280; below += 40) {
        const other = shape({ id: 'other', serviceKind: 'worker', text: 'Payments', x: glyph.x + dx, y: glyph.y + glyph.height + below });
        const ends = reverse
          ? { source: 'other', target: 'glyph', sourceAnchor: pins.targetAnchor, targetAnchor: pins.sourceAnchor }
          : { source: 'glyph', target: 'other', ...pins };
        const edge: DraftEdge = { id: 'e', ...ends, directed: true, routing: 'smoothstep', label: 'Payment requests' };
        const { request } = connectorRoutes(edge, { nodes: [glyph, other], edges: [edge] }, 'transient')!;
        if (throughWords(request.d, glyph) || throughWords(request.d, other) || request.status !== 'clear') {
          failures.push(`${JSON.stringify(pins)} at ${dx},${below}: ${request.status} ${request.d}`);
        }
      }
    }
  }
  return failures;
}

describe('a connector and its own shape\'s words', () => {
  it('leaves a Gateway made wide for its description without running down through it', () => {
    // As an agent drew it: out of the glyph's right side, into the top of a shape below and right.
    const payments = shape({ id: 'other', serviceKind: 'worker', text: 'Payment service', x: 240, y: 300 });
    const edge: DraftEdge = { id: 'e', source: 'glyph', target: 'other', directed: true, routing: 'smoothstep', label: 'Payment requests', sourceAnchor: { side: 'right', offset: 0.5 }, targetAnchor: { side: 'top', offset: 0.5 } };
    expect(wordsOf(gateway).length).toBe(3);
    const { request } = connectorRoutes(edge, { nodes: [gateway, payments], edges: [edge] }, 'transient')!;
    expect(request.status).toBe('clear');
    expect(throughWords(request.d, gateway)).toBe(false);
    // It still leaves the glyph, well inside the box, and turns down only once it is past the box.
    const points = flattenPath(request.d);
    expect(points[0]!.x).toBeCloseTo(rectOf(gateway).anchorBand!.right!, 6);
    expect(points[0]!.x).toBeLessThan(gateway.x + gateway.width - 60);
    const down = points.findIndex((p) => p.y > points[0]!.y + 1);
    expect(points[down]!.x).toBeGreaterThan(gateway.x + gateway.width);
  });

  it('turns just past its own box when it detours under the shape beside it', () => {
    // As the agent laid out "Charges card" (u01 on Linux fonts): an API with a store beside it on
    // its row and a provider below the store. The quick detour turned 20 px out of the glyph, in
    // the API's description; then the search ran it along the row to the store, under the caption
    // of the line between the two, and the agent moved the provider elsewhere to avoid that.
    const api = shape({ id: 'glyph', serviceKind: 'api', text: 'Order API', description: 'Takes orders, checks stock and charges the card.' }, { width: 180, height: 142 });
    const db = shape({ id: 'db', type: 'database', text: 'Orders', x: api.x + api.width + 143, y: api.y }, { width: 220, height: 126 });
    const edge: DraftEdge = { id: 'u2', source: 'glyph', target: 'pay', directed: true, routing: 'smoothstep', label: 'Charges card', sourceAnchor: { side: 'right', offset: 0.75 }, targetAnchor: { side: 'left', offset: 0.25 } };
    const turn = (x: number) => {
      const pay = shape({ id: 'pay', serviceKind: 'external', text: 'Payment provider', x, y: api.y + 180 }, { width: 176, height: 68 });
      const { request } = connectorRoutes(edge, { nodes: [api, db, pay], edges: [edge] }, 'transient')!;
      expect(request.status).toBe('clear');
      expect(throughWords(request.d, api)).toBe(false);
      const points = flattenPath(request.d);
      const down = points.find((p) => p.y > points[0]!.y + 1)!;
      expect(down.x).toBeGreaterThan(api.x + api.width);
      return { past: down.x - api.x - api.width, bends: request.d.split('Q').length - 1 };
    };
    // With the provider past the store, a line that turned halfway would run through the store.
    const under = turn(db.x + 200);
    expect(under.bends).toBe(4);
    expect(under.past).toBeLessThan(32);
    // Right below the store it has the gap between the two to go down in, and needs no detour.
    const between = turn(db.x + 22);
    expect(between.bends).toBe(2);
    expect(between.past).toBeLessThan(db.x - api.x - api.width - 32);
  });

  it.each([
    ['a Gateway', gateway],
    ['an Auth service with two lines of description', auth],
    ['a Data Store', store],
  ])('never crosses %s\'s words, leaving it or arriving at it, pinned or not', (_, glyph) => {
    expect(wordsOf(glyph).length).toBeGreaterThan(1);
    expect(crossings(glyph, false)).toEqual([]);
    expect(crossings(glyph, true)).toEqual([]);
  });
});
