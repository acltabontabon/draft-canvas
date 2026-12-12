import { describe, expect, it } from 'vitest';
import type { DraftEdge, DraftFlow, DraftNode } from '../src/document/types';
import { screenRectOf } from '../src/presentation/framing';
import { establishInsets } from '../src/presentation/insets';
import { closingLanding } from '../src/presentation/landing';

/**
 * Where a walkthrough lands when it comes back to the end of a flow in another room: the same
 * establishing view that flow was opened on, worked out from the file alone. The picture is in the
 * middle of the window. It used to be composed to the right of a 500px column kept for the card.
 */
function node(id: string, x: number, y: number, extra: Partial<DraftNode> = {}): DraftNode {
  return { id, type: 'service', x, y, width: 176, height: 68, z: 1, ...extra };
}

function edge(id: string, source: string, target: string): DraftEdge {
  return { id, source, target, directed: true, routing: 'smoothstep' };
}

const flow: DraftFlow = { id: 'f', title: 'Told', steps: [{ id: 's1', edgeId: 'ab' }] };
const wide = { width: 1920, height: 1080 };
const OVERVIEW_INSETS = establishInsets(wide);

const centreX = (view: { width: number }) => OVERVIEW_INSETS.left + (view.width - OVERVIEW_INSETS.left - OVERVIEW_INSETS.right) / 2;

describe('closingLanding', () => {
  it('lands on the whole room, in the middle of a wide window', () => {
    const nodes = [node('a', 0, 0), node('b', 400, 0), node('untold', 900, 500)];
    const landing = closingLanding({ nodes, edges: [edge('ab', 'a', 'b')] }, flow, wide)!;
    // Every shape of the room, the one the flow never reaches too.
    expect(landing.focus).toEqual({ x: 0, y: 0, width: 1076, height: 568 });
    const rect = screenRectOf(landing.focus!, landing.camera);
    expect(rect.x + rect.width / 2).toBeCloseTo(centreX(wide), 3);
    expect(OVERVIEW_INSETS.left).toBe(OVERVIEW_INSETS.right);
    // Above the band the closing title takes.
    expect(rect.y + rect.height).toBeLessThanOrEqual(wide.height - OVERVIEW_INSETS.bottom);
  });

  it('lands on the flow’s own path in a room too large to read whole', () => {
    const nodes = [node('a', 0, 0), node('b', 400, 0), node('far', 30_000, 20_000)];
    const landing = closingLanding({ nodes, edges: [edge('ab', 'a', 'b')] }, flow, wide)!;
    expect(landing.focus).toEqual({ x: 0, y: 0, width: 576, height: 68 });
    const rect = screenRectOf(landing.focus!, landing.camera);
    expect(rect.x + rect.width / 2).toBeCloseTo(centreX(wide), 3);
  });

  it('has nowhere to land with no window, or with nothing of the flow in the room', () => {
    const nodes = [node('a', 0, 0), node('b', 400, 0)];
    expect(closingLanding({ nodes, edges: [edge('ab', 'a', 'b')] }, flow, { width: 0, height: 0 })).toBeNull();
    expect(closingLanding({ nodes, edges: [] }, flow, wide)).toBeNull();
  });
});
