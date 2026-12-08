import { useEffect } from 'react';
import { useNodesInitialized } from '@xyflow/react';
import { useUiStore } from '../store/uiStore';

/**
 * Says when a diagram that is arriving has been drawn, so the opening veil
 * (`ui/common/OpeningVeil.tsx`) can lift: every shape measured, which is what lets React Flow draw
 * the connectors, and the opening fit applied. Then two frames more, so what the veil uncovers has
 * been painted and not merely committed.
 *
 * Mounted only while this canvas's diagram is the one arriving (`Canvas.tsx`), inside React Flow's
 * provider. `useNodesInitialized` looks over every node on each of React Flow's store updates,
 * which is nothing for the moment of an open and would be a cost on every pan if it stayed.
 */
export function OpeningWatch({ documentId, empty }: { documentId: string; empty: boolean }) {
  const fitted = useUiStore((state) => state.openFitDocumentId !== documentId);
  // False for a canvas with nothing on it, which has nothing to wait for.
  const measured = useNodesInitialized();
  const drawn = fitted && (empty || measured);
  useEffect(() => {
    if (!drawn) return;
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => useUiStore.getState().endOpening(documentId));
    });
    return () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
    };
  }, [drawn, documentId]);
  return null;
}
