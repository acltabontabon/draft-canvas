/**
 * Every connector of a view as the canvas draws it: request line, reply line, caption chip, and the
 * trunk and label group it shares on purpose. The one place the quality harness asks for geometry.
 */

import type { DraftEdge, DraftNode, OpenPoint } from '../../../src/document/types';
import { describeEdge } from '../../../src/edges/describe';
import { getMeasurer } from '../../../src/render/text/measure';
import { LIGHT } from '../../../src/render/theme/tokens';
import { unresolvedOpenPointsFor } from '../../../src/document/openPoints';
import { routingPlan } from '../../../src/edges/bundles';
import { connectorRouteInputs } from '../../../src/edges/connectorRoutes';
import { edgeRoutes } from '../../../src/edges/edgeRoutes';
import { LABEL_PADDING_X, LABEL_PADDING_Y, layoutEdgeLabel } from '../../../src/edges/labelLayout';
import { labelChipBox, labelGroupPlan } from '../../../src/edges/labelGroups';
import { replyLabelPlan } from '../../../src/edges/replyLabels';
import { withWords, wordsPlan } from '../../../src/edges/wordsPlan';
import { labelChipSide, labelLaneOffset, laneIndex, responseAwayAt, type Rect, type Side } from '../../../src/edges/routing';

export interface DrawnLine {
  d: string;
  source: { x: number; y: number; side: Side };
  target: { x: number; y: number; side: Side };
  status?: 'clear' | 'blocked' | 'budget' | 'unchecked';
}

export interface DrawnConnector {
  edge: DraftEdge;
  request: DrawnLine;
  response: DrawnLine | null;
  /** The caption chip this connector draws, if any (a label group's first member draws the group's). */
  chip: Rect | null;
  spine?: string;
  labelGroup?: string;
  /** Every box of words the connector draws (label chip, caption, reply chip, condition chip) and
   *  every mark (attachment chip, open-point tab), as the exporter draws them. */
  words: Rect[];
  marks: Rect[];
}

/** `spread: false` draws every automatic end where it would sit with no endpoint plan — the picture
 *  before ends were spread, for measuring what spreading changes. */
export function drawnConnectors(
  nodes: readonly DraftNode[],
  edges: readonly DraftEdge[],
  options: { spread?: boolean; openPoints?: readonly OpenPoint[] } = {},
): DrawnConnector[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const lanes = laneIndex(edges);
  const plan = routingPlan(nodes, edges, 'transient');
  const groups = labelGroupPlan(nodes, edges, 'transient');
  const replies = replyLabelPlan(nodes, edges, 'transient');
  const words = wordsPlan(nodes, edges, 'transient');
  const out: DrawnConnector[] = [];
  for (const edge of edges) {
    const lane = lanes.get(edge.id)?.offset ?? 0;
    const spine = plan.spineFor(edge.id);
    const inputs = connectorRouteInputs(edge, { nodes, edges }, 'transient', byId);
    if (!inputs) continue;
    if (options.spread === false) delete inputs.spread;
    const routes = withWords(edgeRoutes(inputs, 'transient'), options.spread === false ? undefined : words.spotFor(edge.id));
    const request = routes.request;
    const group = groups.groupFor(edge.id);
    let chip: Rect | null = null;
    if (edge.label?.trim()) {
      // Fitted to the room its own line leaves, as the canvas and the export lay it out; a group's
      // shared label sits at the group's point, where this line's room means nothing.
      const layout = layoutEdgeLabel(edge.label, undefined, group ? undefined : request.labelRoom);
      const [w, h] = [layout.width + LABEL_PADDING_X * 2, layout.height + LABEL_PADDING_Y * 2];
      if (group) {
        if (group.members[0] === edge.id) chip = labelChipBox(group.side, group.x, group.y, w, h);
      } else {
        const nudge = labelLaneOffset(request.source.side, request.target.side, lane);
        chip = labelChipBox(labelChipSide(request.labelSide, responseAwayAt(request, routes.response, lane)), request.labelX + nudge.x, request.labelY + nudge.y, w, h);
      }
    }
    const points = options.openPoints ? unresolvedOpenPointsFor(options.openPoints, { kind: 'edge', id: edge.id }) : [];
    const described = describeEdge(edge, byId, {
      theme: LIGHT,
      measurer: getMeasurer(),
      showSequence: false,
      lane,
      spine,
      routes,
      obstacles: inputs.obstacles,
      ...(group ? { sharedLabel: { draws: group.members[0] === edge.id, x: group.x, y: group.y, side: group.side } } : {}),
      ...(points.length ? { openPoints: points } : {}),
      replyShift: replies.shiftFor(edge.id),
    });
    out.push({
      edge,
      request,
      response: routes.response,
      chip,
      words: described?.boxes.words ?? [],
      marks: described?.boxes.marks ?? [],
      ...(spine ? { spine: spine.id } : {}),
      ...(group ? { labelGroup: group.key } : {}),
    });
  }
  return out;
}
