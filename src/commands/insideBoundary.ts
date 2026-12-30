import { clusterHolds, isCluster } from '../document/boundaryKinds';
import type { CreateNodeInput } from '../document/factory';
import type { DraftNode } from '../document/types';
import { useEditorStore } from '../store/editorStore';
import { useUiStore } from '../store/uiStore';
import type { Command } from './types';

type Inside = Omit<CreateNodeInput, 'x' | 'y' | 'parentId'>;

/** Puts a new shape in a boundary with its name ready to be typed, as every other shape is made. */
function addInsideBoundary(boundaryId: string, what: Inside, label: string): void {
  const made = useEditorStore.getState().addInside(boundaryId, what, label);
  if (made) useUiStore.getState().requestEdit(made.id);
}

/**
 * What a cluster is asked to hold next: another topic or queue where its product carries them, and
 * a service where it runs things. Offered on a cluster alone. Every other boundary is filled by
 * putting shapes into it, and what goes in one is anybody's guess.
 */
export function insideBoundaryCommands(node: DraftNode): Command[] {
  if (!isCluster(node)) return [];
  const holds = clusterHolds(node);
  const [id, title, what, keywords]: [string, string, Inside, string[]] =
    holds === 'stream'
      ? ['add-inside-topic', 'Add topic', { type: 'queue', queueKind: 'stream', text: 'Topic' }, ['topic', 'stream', 'inside']]
      : holds === 'queue'
        ? ['add-inside-queue', 'Add queue', { type: 'queue', queueKind: 'queue', text: 'Queue' }, ['queue', 'inside']]
        : ['add-inside-service', 'Add service', { type: 'service' }, ['workload', 'pod', 'inside']];
  return [{ id, title, group: 'selection', keywords, primary: true, run: () => addInsideBoundary(node.id, what, title) }];
}
