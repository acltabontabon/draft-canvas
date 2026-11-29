import type { DraftDocument, DraftEdge, DraftFlow, DraftNode } from '../document/types';
import { flowIsPlayable } from '../document/flow';
import { walkGraphs, type Graph } from '../depth/tree';
import { walkOfDiagram } from './walk';

/**
 * Whether Present has something to tell: a playable flow in any room, or a diagram walk in the
 * room on screen. A shape count is not a story, and neither is the selection — a selection only
 * changes the button's label once the button is already up.
 *
 * Remembered the way the checks are. A drag hands over new shape objects and the same connectors,
 * flows and insides, and the answer does not change, so it is not worked out again.
 */

interface RoomSnap {
  nodes: readonly DraftNode[];
  edges: readonly DraftEdge[];
  flows: readonly DraftFlow[];
}

let memo: {
  rooms: RoomSnap[];
  roomNodes: readonly DraftNode[];
  roomEdges: readonly DraftEdge[];
  offered: boolean;
} | null = null;

function sameNodes(a: readonly DraftNode[], b: readonly DraftNode[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index += 1) {
    const before = a[index]!;
    const after = b[index]!;
    if (before !== after && (before.id !== after.id || before.inside !== after.inside)) return false;
  }
  return true;
}

function sameRoom(known: RoomSnap | undefined, graph: Graph): boolean {
  return known !== undefined && known.edges === graph.edges && known.flows === graph.flows && sameNodes(known.nodes, graph.nodes);
}

function offeredNow(file: DraftDocument, room: Graph): boolean {
  if (walkOfDiagram(room) !== null) return true;
  let found = false;
  walkGraphs(file, (graph) => {
    if (found) return;
    // `flowIsPlayable` reads nodes and edges only. A room is a graph, not a whole file.
    if (graph.flows.some((flow) => flowIsPlayable(graph as DraftDocument, flow))) found = true;
  });
  return found;
}

/** True when the toolbar should offer Present. `room` is the graph on screen. */
export function presentationOffered(file: DraftDocument, room: Graph): boolean {
  if (memo && memo.roomEdges === room.edges && sameNodes(memo.roomNodes, room.nodes)) {
    const known = memo.rooms;
    let index = 0;
    let same = true;
    walkGraphs(file, (graph) => {
      const roomSnap = known[index];
      index += 1;
      if (!same) return;
      // A missing snap is a room that was not there last time, so the answer is worked out again.
      if (roomSnap === undefined || !sameRoom(roomSnap, graph)) {
        same = false;
        return;
      }
      roomSnap.nodes = graph.nodes;
    });
    if (same && index === known.length) return memo.offered;
  }
  const rooms: RoomSnap[] = [];
  walkGraphs(file, (graph) => rooms.push({ nodes: graph.nodes, edges: graph.edges, flows: graph.flows }));
  const offered = offeredNow(file, room);
  memo = { rooms, roomNodes: room.nodes, roomEdges: room.edges, offered };
  return offered;
}
