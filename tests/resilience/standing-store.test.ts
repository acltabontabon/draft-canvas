import { describe, expect, it } from 'vitest';
import { createDocument, createNode } from '../../src/document/factory';
import type { DraftDocument, DraftNode } from '../../src/document/types';
import { standingReading } from '../../src/store/standing';

/*
 * What a set member's popover says about the rest of its set: the members in this room by name,
 * and how many more are drawn in other views. A part drawn again (`same`) carries its set into
 * every view it is drawn in, so a count of members elsewhere is of parts this line has not named.
 */

const shape = (id: string, type: DraftNode['type'], extra: Partial<DraftNode> = {}): DraftNode => ({ ...createNode({ id, type, text: id, x: 0, y: 0 }), ...extra });
const inside = (nodes: DraftNode[]): DraftNode['inside'] => ({ nodes, edges: [], flows: [], viewport: { x: 0, y: 0, zoom: 1 } });
const at = (document: DraftDocument) => ({ document, path: [], outer: null, selection: { nodes: [] } });

describe('a set member’s popover', () => {
  it('does not count the shape itself, or a peer it names, as one more in another view', () => {
    // Orders DB is drawn at the top and again inside Host; its replica is drawn at the top only.
    const document: DraftDocument = {
      ...createDocument('Standing'),
      nodes: [
        shape('db', 'database', { text: 'Orders DB', same: 'db', standsWith: 'r1' }),
        shape('replica', 'database', { text: 'Orders replica', same: 'replica', standsWith: 'r1' }),
        shape('host', 'service', {
          text: 'Host',
          inside: inside([
            shape('db-in', 'database', { text: 'Orders DB', same: 'db', standsWith: 'r1' }),
            shape('replica-in', 'database', { text: 'Orders replica', same: 'replica', standsWith: 'r1' }),
          ]),
        }),
      ],
    };
    const reading = standingReading(at(document), 'db')!;
    expect(reading.peers.map((peer) => peer.id)).toEqual(['replica']);
    expect(reading.elsewhere).toBe(0);
  });

  it('still counts a part drawn only in another view', () => {
    const document: DraftDocument = {
      ...createDocument('Standing'),
      nodes: [
        shape('db', 'database', { text: 'Orders DB', standsWith: 'r1' }),
        shape('dr', 'service', { text: 'DR site', inside: inside([shape('db-dr', 'database', { text: 'Orders DB (DR)', standsWith: 'r1' })]) }),
      ],
    };
    expect(standingReading(at(document), 'db')).toMatchObject({ peers: [], elsewhere: 1 });
  });
});
