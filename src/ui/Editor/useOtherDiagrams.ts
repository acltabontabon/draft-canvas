import { useEffect, useState } from 'react';
import { entryShowing, openEntry, useLibraryHost } from '../../host/library';
import type { Command } from '../../commands/types';
import { fileOf, useEditorStore } from '../../store/editorStore';
import { useUiStore } from '../../store/uiStore';
import { coverageLine, searchGroups, titleOf } from '../Library/search/results';

/** How many rows other diagrams may add under the palette's own. */
const OTHERS_SHOWN = 6;

/**
 * Other diagrams in the editor's ⌘K: what the library's search finds for the query, apart from
 * this diagram, as rows that open the diagram, landing on the shape when a shape matched. Opening one
 * leaves a way back here (`uiStore.cameFrom`). Says when not every diagram has been read yet.
 */
export function useOtherDiagrams(query: string, active: boolean): { rows: Command[]; coverage: string | null } {
  const host = useLibraryHost();
  const [found, setFound] = useState<{ query: string; rows: Command[]; coverage: string | null } | null>(null);
  useEffect(() => {
    if (!host || !active || query.trim().length < 2) return;
    let live = true;
    void host.search(query, { limit: 30 }).then((reply) => {
      if (!live || !reply) return;
      const here = fileOf(useEditorStore.getState()).metadata;
      const snapshot = host.snapshot();
      // The entry on screen, not the first that shares its document id: copies share one.
      const fromHere = entryShowing(here.id);
      const leave = (toDocumentId: string) => {
        useUiStore.getState().setCameFrom({ entryId: fromHere?.id ?? null, documentId: here.id, title: fromHere ? titleOf(fromHere) : here.title, toDocumentId });
      };
      const rows: Command[] = [];
      for (const row of searchGroups(query, reply, snapshot, []).flatMap((group) => group.rows)) {
        if (rows.length >= OTHERS_SHOWN || (row.kind !== 'diagram' && row.kind !== 'inside')) continue;
        const entry = host.entry(row.entryId);
        // This diagram is not another one; a copy of it, with a document id of its own entry, is.
        if (!entry || entry.id === fromHere?.id || (fromHere === null && entry.documentId === here.id)) continue;
        const toDocumentId = entry.documentId ?? entry.id;
        rows.push({
          id: `elsewhere-${row.key}`,
          group: 'elsewhere',
          title: row.title,
          hint: row.why,
          run: () => {
            leave(toDocumentId);
            // Moved or removed since it was found: `openEntry` opens nothing, and this says so.
            void openEntry(row.entryId, row.kind === 'inside' ? { elementId: row.elementId, room: row.room } : undefined).then((opened) => {
              if (opened) return;
              // Nothing was left, so there is no way back to offer.
              useUiStore.getState().setCameFrom(null);
              useUiStore.getState().notify('That diagram is no longer in the library.');
            });
          },
        });
      }
      setFound({ query, rows, coverage: coverageLine(reply, snapshot, host.readingPaused()) });
    });
    return () => {
      live = false;
    };
  }, [host, query, active]);
  return found && found.query === query && active ? { rows: found.rows, coverage: found.coverage } : { rows: [], coverage: null };
}
