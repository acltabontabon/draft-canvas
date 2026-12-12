import { viewOf } from '../depth/tree';
import { fileOf } from '../store/editorStore';
import { navigateToElement, navigateToRoom } from './depthNavigation';
import { jumpCommands } from './search';
import type { CommandContext } from './types';

/**
 * Lands on the place a library search result named (`uiStore.pendingFocus`), in the diagram on
 * screen: a shape or a connector as a jump inside a diagram does, a flow as the palette's flow row
 * does (its room, framed, made the active flow) with the Flows panel open on it. Never playback,
 * and never another element in its place: what is no longer there lands on its room and says so;
 * a room no longer there says so and stays where the diagram opened.
 */
export async function landOn(target: { elementId: string; room: readonly string[] }, buildContext: () => CommandContext): Promise<void> {
  const ctx = buildContext();
  const room = viewOf(fileOf(ctx.editor), target.room);
  if (!room) {
    ctx.ui.notify('That part of the diagram isn’t there any more.');
    return;
  }
  const kind = room.nodes.some((node) => node.id === target.elementId) ? 'node' : room.edges.some((edge) => edge.id === target.elementId) ? 'edge' : null;
  if (kind) return navigateToElement({ kind, id: target.elementId, path: target.room }, buildContext);
  // The library indexes flow titles under the flow's id (`library/extract.ts`).
  if (room.flows.some((flow) => flow.id === target.elementId)) {
    // The palette's own row for the flow, which climbs to its room when that is not this one.
    const row = jumpCommands(ctx.editor.document, { file: fileOf(ctx.editor), path: ctx.editor.path }).find((candidate) => candidate.id === `jump-flow:${target.elementId}`);
    if (row) void row.run(ctx);
    else if (await navigateToRoom(target.room)) buildContext().editor.setSelectedFlowId(target.elementId);
    ctx.ui.setFlowPanelOpen(true);
    return;
  }
  await navigateToRoom(target.room);
  buildContext().ui.notify('That shape isn’t in this diagram any more.');
}
