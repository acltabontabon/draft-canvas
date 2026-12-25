import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { queueTubeOf } from '../src/document/queueGeometry';
import { createDocument, createEdge, createNode } from '../src/document/factory';
import { STYLE_KINDS, KIND_FIELDS, type DocumentStyle } from '../src/document/style';
import { readStyleFile } from '../src/document/styleFile';
import { addEdges, addNodes } from '../src/document/operations';
import type { DraftEdge, DraftNode, DraftNodeType, Side } from '../src/document/types';
import { connectorRoutes } from '../src/edges/connectorRoutes';
import { touchingLine } from '../src/edges/contact';
import { ANCHOR_OFFSETS, anchorPoint, flattenPath, rectOf, sideReach } from '../src/edges/routing';
import { drawnOf, touching, wordsFoot } from '../src/nodes/contact';
import { describeContext, describeNode } from '../src/nodes/describe';
import type { Shape } from '../src/render/displayList';
import { readPath } from '../src/render/style/pathData';
import { builtinStyle, resolveStyle, type ResolvedStyle } from '../src/render/style/resolve';
import { renderDocumentSvg } from '../src/render/svg/document';
import { LIGHT } from '../src/render/theme/tokens';

/**
 * A connector ends on the shape, and a connection dot stands on it: on what is drawn, for every kind,
 * at the size it is made at and any other, in the app's own look and in every style's own drawings.
 *
 * What is drawn is read here point by point along every outline, on its own, so nothing about how
 * `nodes/contact.ts` works it out is taken on trust.
 */

/** Points a pixel or so apart along everything a shape is drawn with, words aside, each with half the width of its stroke. */
type Ink = [x: number, y: number, half: number][];
function inkOf(shapes: readonly Shape[], at0: (x: number, y: number) => [number, number] = (x, y) => [x, y], size = 1): Ink {
  const out: Ink = [];
  let half = 0;
  const place = (x: number, y: number): Ink[number] => [...at0(x, y), half];
  const line = (ax: number, ay: number, bx: number, by: number) => {
    const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay)));
    for (let i = 0; i <= steps; i += 1) out.push(place(ax + ((bx - ax) * i) / steps, ay + ((by - ay) * i) / steps));
  };
  for (const shape of shapes) {
    if (shape.t === 'text' || shape.t === 'rich' || shape.t === 'code') continue;
    if (shape.t === 'group') {
      const { translate, scale = 1 } = shape;
      for (const point of inkOf(shape.children, (x, y) => at0(x * scale + (translate?.x ?? 0), y * scale + (translate?.y ?? 0)), size * scale)) out.push(point);
      continue;
    }
    half = ((shape.stroke?.width ?? 0) * size) / 2;
    if (shape.t === 'rect') {
      const { x, y, w, h } = shape;
      const r = Math.min(shape.r ?? 0, w / 2, h / 2);
      line(x + r, y, x + w - r, y); line(x + r, y + h, x + w - r, y + h);
      line(x, y + r, x, y + h - r); line(x + w, y + r, x + w, y + h - r);
      for (const [cx, cy, from] of [[x + r, y + r, 180], [x + w - r, y + r, 270], [x + w - r, y + h - r, 0], [x + r, y + h - r, 90]] as const)
        for (let a = from; a <= from + 90; a += 15) out.push(place(cx + r * Math.cos((a * Math.PI) / 180), cy + r * Math.sin((a * Math.PI) / 180)));
    } else if (shape.t === 'ellipse') {
      for (let a = 0; a < 72; a += 1) out.push(place(shape.cx + shape.rx * Math.cos((a * Math.PI) / 36), shape.cy + shape.ry * Math.sin((a * Math.PI) / 36)));
    } else {
      const segments = readPath(shape.d, 50_000);
      if (!segments || segments === 'limit') continue;
      let at: [number, number] = [0, 0], start: [number, number] = [0, 0];
      for (const segment of segments) {
        if (segment.c === 'M') start = segment.p;
        else if (segment.c === 'L') line(...at, ...segment.p);
        else if (segment.c === 'C') {
          const [ax, ay, bx, by, cx, cy] = segment.p;
          let from = at;
          for (let i = 1; i <= 12; i += 1) {
            const t = i / 12, u = 1 - t;
            const to: [number, number] = [u * u * u * at[0] + 3 * u * u * t * ax + 3 * u * t * t * bx + t * t * t * cx, u * u * u * at[1] + 3 * u * u * t * ay + 3 * u * t * t * by + t * t * t * cy];
            line(...from, ...to);
            from = to;
          }
        } else line(...at, ...start);
        at = segment.c === 'Z' ? start : segment.c === 'C' ? [segment.p[4], segment.p[5]] : segment.p;
      }
    }
  }
  return out;
}

const nearest = (ink: Ink, x: number, y: number): number => ink.reduce((best, [ix, iy, half]) => Math.min(best, Math.max(0, Math.hypot(ix - x, iy - y) - half)), Infinity);

/** Every shape that is drawn as something other than its box, one of each kind. */
const KINDS: { name: string; start: Partial<DraftNode> & { type: DraftNodeType } }[] = (['service', 'component', 'database', 'artifact', 'actor', 'queue'] as const).flatMap((type) =>
  STYLE_KINDS[type].map((kind) => ({ name: `${type}:${kind}`, start: { type, [KIND_FIELDS[type]!]: kind } as Partial<DraftNode> & { type: DraftNodeType } })),
);
const made = (start: Partial<DraftNode>, size: (node: DraftNode) => { width: number; height: number } = (node) => node): DraftNode => {
  const node = { ...createNode({ id: 'n', x: 0, y: 0, text: 'Name', ...start } as Parameters<typeof createNode>[0]) };
  const { width, height } = size(node);
  return { ...node, width, height };
};
const SIZES: Record<string, (node: DraftNode) => { width: number; height: number }> = {
  'as it is made': (node) => node,
  bigger: (node) => ({ width: Math.round(node.width * 1.8), height: Math.round(node.height * 1.8) }),
  wide: (node) => ({ width: node.width * 2, height: node.height }),
  tall: (node) => ({ width: node.width, height: node.height * 2 }),
};

/** Where each point on the sides and the top ends up: how far it is from anything drawn, and how far
 *  the straight side it is worked out on would leave it. */
function gapsOf(node: DraftNode, style: ResolvedStyle): { at: string; gap: number; before: number }[] {
  const ink = inkOf(describeNode(node, describeContext(LIGHT, style)).shapes);
  const rect = rectOf(node);
  const drawn = drawnOf(node, rect, style);
  return (['left', 'right', 'top'] as Side[]).flatMap((side) =>
    ANCHOR_OFFSETS.map((offset) => {
      const from = { ...anchorPoint(rect, side, offset), side };
      const { x, y } = touching(from, drawn);
      return { at: `${side} ${offset}`, gap: nearest(ink, x, y), before: nearest(ink, from.x, from.y) };
    }),
  );
}

describe('a connection point', () => {
  const clean = builtinStyle('clean');

  it.each(Object.keys(SIZES))('stands on the drawing of every kind, %s', (size) => {
    // A Proxy's top middle is the gap between its plates: a line there stops between their corners.
    const off = KINDS.flatMap(({ name, start }) => gapsOf(made(start, SIZES[size]), clean).filter(({ at, gap }) => gap > (`${name} ${at}` === 'service:proxy top 0.5' ? 10 : 3)).map(({ at, gap }) => `${name} ${at}: ${gap.toFixed(1)}`));
    expect(off).toEqual([]);
  });

  it('comes up to the round of a Junction from every side, level with its middle or not', () => {
    for (const size of [24, 36, 64]) {
      const node = made({ type: 'ellipse', text: '' }, () => ({ width: size, height: size }));
      const rect = rectOf(node);
      const ink = inkOf(describeNode(node, describeContext(LIGHT, clean)).shapes);
      for (const side of ['left', 'right', 'top', 'bottom'] as Side[]) {
        const { min, max } = sideReach(rect, side);
        for (const at of [min, size / 2, max]) {
          const end = side === 'left' || side === 'right' ? { x: side === 'left' ? 0 : size, y: at, side } : { x: at, y: side === 'top' ? 0 : size, side };
          const met = touching(end, drawnOf(node, rect, clean));
          expect(nearest(ink, met.x, met.y), `${size} ${side} ${at}`).toBeLessThan(1.5);
          expect(side === 'left' || side === 'right' ? met.y : met.x, `${size} ${side} ${at}`).toBe(at);
        }
      }
    }
  });

  // Was: 25 px and more below a plain Data Store's name, where the word for its kind would have been.
  it.each(Object.keys(SIZES))('stands just under the last line of words below a drawing, %s', (size) => {
    const far = KINDS.flatMap(({ name, start }) =>
      ['Orders', 'Customer orders and refunds'].flatMap((text) => {
        const node = made({ ...start, text }, SIZES[size]);
        const drawn = drawnOf(node, rectOf(node), builtinStyle('clean'));
        if (!drawn) return [];
        const foot = wordsFoot(node)!;
        const at = touching({ ...anchorPoint(rectOf(node), 'bottom', 0.5), side: 'bottom' as const }, drawn).y - node.y - foot;
        return at >= 0 && at <= 14 ? [] : [`${name} "${text}" ${node.width}x${node.height}: ${at.toFixed(1)}`];
      }),
    );
    expect(far).toEqual([]);
  });

  it('stays where it was on a shape that is drawn to its box', () => {
    for (const start of [{ type: 'service' }, { type: 'component' }, { type: 'service', serviceKind: 'external' }, { type: 'actor', actorFrame: 'framed' }] as const) {
      const node = made(start);
      expect(drawnOf(node, rectOf(node), clean), JSON.stringify(start)).toBeNull();
    }
  });
});

const STYLES = join(__dirname, 'fixtures', 'starters', 'styles');
const packs = readdirSync(STYLES).filter((id) => statSync(join(STYLES, id)).isDirectory());

describe('with a style’s own drawings', () => {
  // Any drawing can stand in a glyph's place, and one narrower than the app's own has nothing at all
  // under the outer points of its top. Those come down beside it; every other point is on it.
  it.each(packs)('%s: a connection point is on the drawing, or as near as its line comes', (id) => {
    const read = readStyleFile(readFileSync(join(STYLES, id, `${id}.draftstyle`), 'utf8'));
    if (!read.ok) throw new Error(read.error);
    const style = resolveStyle(read.style as DocumentStyle);
    const gaps = KINDS.flatMap(({ name, start }) => gapsOf(made(start), style).map((point) => ({ ...point, at: `${name} ${point.at}` })));
    expect(gaps.filter(({ gap, before }) => gap > Math.max(4, before + 2)).map(({ at, gap, before }) => `${at}: ${before.toFixed(1)} -> ${gap.toFixed(1)}`)).toEqual([]);
    // A megaphone and what comes out of it are two things, with a gap where the middle of the top is.
    expect(gaps.filter(({ at, gap }) => gap > 6 && !/top 0.[27]5$|^queue:topic top/.test(at)).map(({ at, gap }) => `${at}: ${gap.toFixed(1)}`)).toEqual([]);
    expect(gaps.reduce((sum, { gap }) => sum + gap, 0) / gaps.length).toBeLessThan(2.5);
  });
});

describe('a connector', () => {
  const doc = (start: Partial<DraftNode>, style?: DocumentStyle) => ({
    ...createDocument('Ends'),
    ...(style ? { style } : {}),
    nodes: [
      { ...made({ type: 'service' }), id: 'api' },
      { ...made(start), id: 'it', x: 420, y: 60 },
    ],
    edges: [createEdge({ id: 'e', source: 'api', target: 'it' })],
  });

  it('is drawn to the shape itself, with its course and everything placed along it unchanged', () => {
    const plain = doc({ type: 'component', componentKind: 'adapter' });
    const { request } = connectorRoutes(plain.edges[0]!, plain, 'transient')!;
    const [api, adapter] = plain.nodes as [DraftNode, DraftNode];
    const drawn = touchingLine(request, null, drawnOf(adapter, rectOf(adapter), builtinStyle('clean')));
    const ink = inkOf(describeNode(adapter, describeContext(LIGHT)).shapes, (x, y) => [x + adapter.x, y + adapter.y]);
    // The cup is open to whatever calls it, and the line goes on into it.
    expect(nearest(ink, request.target.x, request.target.y)).toBeGreaterThan(6);
    expect(nearest(ink, drawn.target.x, drawn.target.y)).toBeLessThan(1.5);
    expect(drawn.target.y).toBeCloseTo(request.target.y, 1);
    expect(drawn.source).toEqual(request.source);
    expect(drawn.d.startsWith(request.d.slice(0, request.d.lastIndexOf('L')))).toBe(true);
    expect(rectOf(api).anchorBand).toBeUndefined();
  });

  it('ends in a picture where it ends on the canvas', () => {
    const plain = doc({ type: 'component', componentKind: 'adapter' });
    const { request } = connectorRoutes(plain.edges[0]!, plain, 'transient')!;
    const adapter = plain.nodes[1]!;
    const { target } = touchingLine(request, null, drawnOf(adapter, rectOf(adapter), builtinStyle('clean')));
    expect(renderDocumentSvg(plain, { theme: 'light' }).svg).toContain(`${target.x} ${target.y}"`);
  });
});

describe('a Queue made bigger', () => {
  it('keeps its words on its foot, where its bottom connection points are, however narrow it is', () => {
    for (const [width, height, text] of [[140, 96, 'Orders'], [140, 160, 'Orders'], [180, 220, 'Orders'], [260, 130, 'Orders'], [320, 220, 'Orders'], [252, 86, ''], [140, 120, '']] as const) {
      const node = made({ type: 'queue', text }, () => ({ width, height }));
      const words = describeNode(node, describeContext(LIGHT)).shapes.filter((shape) => shape.t === 'text');
      const foot = Math.max(...words.map((shape) => (shape.t === 'text' ? shape.y + shape.layout.height : 0)));
      expect(height - foot, `${width} by ${height}, ${text || 'no name'}`).toBeLessThan(14);
      expect(foot, `${width} by ${height}`).toBeLessThanOrEqual(height);
      const tube = queueTubeOf(node);
      expect(Math.min(...words.map((shape) => (shape.t === 'text' ? shape.y : Infinity)))).toBeGreaterThanOrEqual(tube.bottom);
      expect(tube.top).toBeGreaterThan(0);
    }
  });
});

describe('a connector between a boundary and something in it', () => {
  const region = createNode({ id: 'region', type: 'group', x: 200, y: 200, width: 900, height: 420, text: 'Region' });
  const drawn = (type: 'service' | 'database' | 'actor', at: [number, number], out: boolean, extra: Partial<DraftEdge> = {}, more: DraftNode[] = []) => {
    const shape = createNode({ id: 'shape', type, x: at[0], y: at[1], text: 'Orders', parentId: 'region' });
    const edge: DraftEdge = { ...createEdge({ id: 'e', source: out ? 'shape' : 'region', target: out ? 'region' : 'shape' }), ...extra };
    const doc = addEdges(addNodes(createDocument('Own boundary'), [region, shape, ...more]), [edge]);
    return { route: connectorRoutes(edge, doc, 'canvas')! };
  };
  const inside = (p: { x: number; y: number }) => p.x >= 200 - 0.01 && p.x <= 1100 + 0.01 && p.y >= 200 - 0.01 && p.y <= 620 + 0.01;

  it.each([
    ['left', [260, 320]],
    ['right', [900, 320]],
    ['top', [560, 260]],
    ['bottom', [560, 500]],
  ] as const)('runs straight to the nearest edge and meets it from within: %s', (side, at) => {
    // It used to leave by the far side, run through the shape, out of the boundary and back in.
    for (const type of ['service', 'database', 'actor'] as const) {
      for (const out of [true, false]) {
        const { route } = drawn(type, [at[0], side === 'bottom' && type !== 'service' ? 470 : at[1]], out);
        const { d, source, target } = route.request;
        const points = flattenPath(d);
        const [near, far] = out ? [source, target] : [target, source];
        expect([near.side, far.side], `${type} ${out}`).toEqual([side, side]);
        expect(far.inward).toBe(true);
        expect(points.every(inside), d).toBe(true);
        // One straight run.
        expect(new Set(points.map((p) => (side === 'left' || side === 'right' ? p.y : p.x).toFixed(2))).size, d).toBe(1);
      }
    }
  });

  it('goes where its ends are pinned, and round what is in the way', () => {
    const pinned = drawn('service', [260, 320], true, { sourceAnchor: { side: 'right', offset: 0.5 }, targetAnchor: { side: 'right', offset: 0.25 } }).route.request;
    expect([pinned.source.side, pinned.target.side]).toEqual(['right', 'right']);
    expect(pinned.target).toMatchObject({ x: 1100, y: 200 + 420 / 4 });
    const between = createNode({ id: 'between', type: 'service', x: 280, y: 300, width: 120, height: 100, parentId: 'region' });
    const round = drawn('service', [500, 320], true, { sourceAnchor: { side: 'left', offset: 0.5 } }, [between]).route.request;
    const crossed = flattenPath(round.d).some((p) => p.x > 281 && p.x < 399 && p.y > 301 && p.y < 399);
    expect(crossed, round.d).toBe(false);
  });

  it('leaves every other connector to a boundary as it was', () => {
    const outside = createNode({ id: 'client', type: 'service', x: -300, y: 340, text: 'Client' });
    const doc = addEdges(addNodes(createDocument('To a boundary'), [region, outside]), [createEdge({ id: 'e', source: 'client', target: 'region' })]);
    const { source, target } = connectorRoutes(doc.edges[0]!, doc, 'canvas')!.request;
    expect([source.side, target.side, target.inward]).toEqual(['right', 'left', undefined]);
  });
});
