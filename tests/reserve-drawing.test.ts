import { describe, expect, it } from 'vitest';
import { createDocument, createEdge, createNode } from '../src/document/factory';
import { addEdges, addNodes } from '../src/document/operations';
import type { DraftEdge } from '../src/document/types';
import { describeEdge } from '../src/edges/describe';
import { proposedSleeve } from '../src/edges/proposed';
import { RESERVE_LANE_OPACITY, heldInReserve, reserveLane, reserveLine } from '../src/edges/reserve';
import type { Shape } from '../src/render/displayList';
import { renderDocumentSvg } from '../src/render/svg/document';
import { getMeasurer } from '../src/render/text/measure';
import { DARK, LIGHT } from '../src/render/theme/tokens';

type Path = Extract<Shape, { t: 'path' }>;

function pair() {
  const gateway = createNode({ id: 'gw', type: 'service', serviceKind: 'gateway', text: 'Gateway', x: 0, y: 0 });
  const standby = createNode({ id: 'standby', type: 'service', text: 'Orders', x: 480, y: 0 });
  const doc = addEdges(addNodes(createDocument('Reserve'), [gateway, standby]), [createEdge({ id: 'held', source: 'gw', target: 'standby', semantic: 'routes' })]);
  return { doc, byId: new Map(doc.nodes.map((node) => [node.id, node])), edge: doc.edges[0]! };
}

describe('a path held in reserve', () => {
  it('is the connector as routed, drawn as a hairline down a pale lane with a hollow head', () => {
    const { byId, edge } = pair();
    for (const theme of [LIGHT, DARK]) {
      const ctx = { theme, measurer: getMeasurer(), showSequence: false };
      const plain = describeEdge(edge, byId, ctx)!;
      const held = describeEdge({ ...edge, kind: 'failover' } as DraftEdge, byId, ctx)!;
      const [lane, line] = held.line as Path[];
      const plainLine = plain.line[0] as Path;
      // Where it runs is untouched: a kind never moves a route, its words or its marks.
      expect(line!.d).toBe(plainLine.d);
      expect(lane!.d).toBe(line!.d);
      expect(held.boxes).toEqual(plain.boxes);
      // The lane: wide, square-ended, the line's own colour seen through, never dashed or hatched.
      expect(lane!.stroke).toEqual({ color: plainLine.stroke!.color, width: reserveLane(plainLine.stroke!.width), linecap: 'butt' });
      expect(lane!.opacity).toBe(RESERVE_LANE_OPACITY);
      expect(lane!.markerEnd).toBeUndefined();
      // The hairline: lighter than any working connector, solid, and open-headed.
      expect(line!.stroke!.width).toBe(reserveLine(plainLine.stroke!.width));
      expect(line!.stroke!.width).toBeLessThan(plainLine.stroke!.width);
      expect(line!.stroke!.dash).toBeUndefined();
      expect(line!.markerEnd).not.toBe(plainLine.markerEnd);
      // Nothing is painted in the canvas's colour: a Boundary's fill or a transparent page shows through.
      expect(JSON.stringify(held.line)).not.toContain(theme.canvas);
    }
  });

  it('shares its rhythm with the proposed sleeve, and gives way to it', () => {
    const { byId, edge } = pair();
    const ctx = { theme: LIGHT, measurer: getMeasurer(), showSequence: false };
    expect(reserveLane(1.6)).toBe(proposedSleeve(1.6));
    const both = describeEdge({ ...edge, kind: 'failover' } as DraftEdge, byId, { ...ctx, proposedEdges: new Set(['held']) })!;
    const [sleeve, line] = both.line as Path[];
    // Hatching over a lane would be mud: a proposed path in reserve wears the sleeve alone, and the
    // hairline and hollow head still say what it is.
    expect(sleeve!.stroke!.pattern).toBe('hatch');
    expect(both.line.filter((shape) => shape.t === 'path' && shape.opacity === RESERVE_LANE_OPACITY)).toHaveLength(0);
    expect(line!.stroke!.width).toBe(reserveLine(1.6));
  });

  it('is only ever the kind someone chose', () => {
    expect(heldInReserve({ kind: 'failover' })).toBe(true);
    for (const kind of [undefined, 'fallback', 'conditional', 'failure', 'async'] as const) expect(heldInReserve({ kind })).toBe(false);
  });

  it('carries into an export, with no mask and no pattern of its own', () => {
    const { doc } = pair();
    const plain = renderDocumentSvg(doc, { theme: 'light' }).svg;
    const held = renderDocumentSvg({ ...doc, edges: [{ ...doc.edges[0]!, kind: 'failover' }] }, { theme: 'light' }).svg;
    expect(held).toContain(`opacity="${RESERVE_LANE_OPACITY}"`);
    expect(plain).not.toContain(`opacity="${RESERVE_LANE_OPACITY}"`);
    expect(held).not.toContain('<mask');
    expect(held.match(/<pattern /gu)?.length ?? 0).toBe(plain.match(/<pattern /gu)?.length ?? 0);
  });
});
