import { describe, expect, it } from 'vitest';
import { SAME_MARK, sameMarkPlace } from '../../src/canvas/sameMark';
import { dataStoreGlyphBounds } from '../../src/document/dataStoreGeometry';
import { createNode } from '../../src/document/factory';
import { anchorBandOf, bandWords, queueTubeSpan } from '../../src/document/queueGeometry';
import { ACTOR_KINDS, ARTIFACT_KINDS, COMPONENT_KINDS, DATABASE_KINDS, QUEUE_KINDS, SERVICE_KINDS, type DraftNode } from '../../src/document/types';
import { actorFigureBox, sizingContext } from '../../src/nodes/describe';

const shape = (type: DraftNode['type'], extra: Partial<DraftNode> = {}): DraftNode => ({ ...createNode({ id: 'n', type, x: 400, y: 300, text: 'Orders' }), ...extra });
const figureOf = (node: DraftNode) => () => actorFigureBox(node, sizingContext());
const place = (node: DraftNode) => sameMarkPlace(node, figureOf(node));
/** The glyph a shape is drawn as, from its own top-left corner. `undefined` for a card. */
const glyphOf = (node: DraftNode) => anchorBandOf({ ...bandWords(node), type: node.type, x: 0, y: 0, width: node.width, height: node.height });

/**
 * The mark of a part drawn in more than one view stands on what is drawn, for every part there is:
 * never at the corner of a box the drawing does not fill, and never down among the words.
 */
describe('where the mark of a shared drawing stands', () => {
  it('sits just inside the bottom-left corner of a card', () => {
    for (const node of [shape('service'), shape('service', { serviceKind: 'external' }), shape('component'), shape('actor', { actorFrame: 'framed' }), shape('actor', { actorFrame: undefined })]) {
      const at = place(node);
      expect(at.x).toBe(8);
      expect(at.y + SAME_MARK.height).toBe(node.height - 7);
    }
  });

  it('sits inside a plain Data Store, low and to the left of its barrel', () => {
    const node = shape('database');
    const barrel = dataStoreGlyphBounds({ ...node, x: 0, y: 0 });
    const at = place(node);
    expect(at.x).toBeGreaterThan(barrel.left);
    expect(at.x + SAME_MARK.width).toBeLessThan((barrel.left + barrel.right) / 2);
    expect(at.y).toBeGreaterThan((barrel.top + barrel.bottom) / 2);
    expect(at.y + SAME_MARK.height).toBeLessThan(barrel.bottom);
  });

  it('sits inside a Queue\'s tube, ahead of its messages, whatever its kind', () => {
    for (const queueKind of QUEUE_KINDS) {
      const node = shape('queue', { queueKind });
      const tube = queueTubeSpan(node.height, node.width);
      const at = place(node);
      expect(at.x).toBeGreaterThan(0);
      expect(at.x + SAME_MARK.width).toBeLessThan(node.width / 4);
      expect(at.y).toBeGreaterThan(tube.top);
      expect(at.y + SAME_MARK.height).toBeLessThan(tube.bottom);
    }
  });

  it('stands beside a tube too short to hold it, on the tube\'s own baseline', () => {
    const node = shape('queue', { width: 96 });
    const tube = queueTubeSpan(node.height, node.width);
    const at = place(node);
    expect(at.x + SAME_MARK.width).toBeLessThan(0);
    expect(at.y + SAME_MARK.height).toBeLessThanOrEqual(tube.bottom);
    expect(at.y).toBeGreaterThan(tube.top);
  });

  const glyphs: DraftNode[] = [
    ...SERVICE_KINDS.filter((kind) => kind !== 'generic' && kind !== 'external').map((serviceKind) => shape('service', { serviceKind })),
    ...DATABASE_KINDS.filter((kind) => kind !== 'generic').map((databaseKind) => shape('database', { databaseKind })),
    ...COMPONENT_KINDS.filter((kind) => kind !== 'generic').map((componentKind) => shape('component', { componentKind })),
    ...ARTIFACT_KINDS.map((artifactKind) => shape('artifact', { artifactKind })),
  ];

  it.each(glyphs.map((node) => [`${node.type} ${node.serviceKind ?? node.databaseKind ?? node.componentKind ?? node.artifactKind}`, node] as const))(
    'stands directly beside the lower-left of a %s glyph, on its baseline',
    (_name, node) => {
      const glyph = glyphOf(node)!;
      const at = place(node);
      // Beside it, a few pixels off its left edge; never out at the box's own corner.
      expect(at.x + SAME_MARK.width).toBeLessThan(glyph.left!);
      expect(glyph.left! - (at.x + SAME_MARK.width)).toBeLessThanOrEqual(6);
      expect(at.x).toBeGreaterThan(0);
      // On the glyph's baseline, so above the name set under it.
      expect(at.y + SAME_MARK.height).toBeLessThanOrEqual(glyph.bottom);
      expect(at.y).toBeGreaterThan((glyph.top + glyph.bottom) / 2);
    },
  );

  it.each(ACTOR_KINDS)('stands beside the figure of a borderless %s Actor, not at its box or under its name', (actorKind) => {
    const node = shape('actor', { actorKind, actorFrame: 'borderless' });
    const figure = actorFigureBox(node, sizingContext());
    const at = place(node);
    expect(at.x + SAME_MARK.width).toBeLessThan(figure.left);
    expect(figure.left - (at.x + SAME_MARK.width)).toBeLessThanOrEqual(6);
    expect(at.y + SAME_MARK.height).toBeLessThanOrEqual(figure.bottom);
    expect(at.y).toBeGreaterThan(figure.top);
  });

  it('follows a glyph that grows with its box', () => {
    const small = shape('database', { databaseKind: 'sql' });
    const large = { ...small, width: 420, height: 380 };
    expect(place(large).y).toBeGreaterThan(place(small).y);
    expect(place(large).x + SAME_MARK.width).toBeLessThan(glyphOf(large)!.left!);
  });
});
