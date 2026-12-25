import { decodeClipboard } from '../document/clipboardCodec';
import { displayNameFor } from '../document/factory';
import { hostKind } from '../host/hostInfo';
import { looksLikeMermaid, looksLikeMermaidSequence } from '../import/mermaid/sniff';
import { unsupportedNotice } from '../import/route';
import { useEditorStore } from '../store/editorStore';
import { useUiStore } from '../store/uiStore';
import { notifyLoadFailure } from '../ui/common/notifyLoadFailure';

/** What a paste found on the clipboard. `text` is absent where the clipboard could not be read. */
export interface Held {
  text?: string | null;
  /** It holds a picture and no text. */
  picture?: boolean;
}

/**
 * Pastes what the clipboard holds: the one answer for ⌘V, right-click **Paste** and ⌘K's. Shapes go
 * in at `target`; Mermaid text is drawn; anything else was copied after this tab's last copy, so the
 * shapes still held in memory are not what the person means, and it is said that there is nothing to
 * paste. Only a clipboard nobody could read falls back to them.
 */
export function pasteHeld(held: Held, target?: { x: number; y: number }, options?: { exact?: boolean }): void {
  const { notify } = useUiStore.getState();
  if (held.text && !useEditorStore.getState().applyExternalClipboardText(held.text)) {
    if (looksLikeMermaid(held.text)) void insertMermaidText(held.text);
    else notify('Nothing to paste — the clipboard holds text, not shapes.');
    return;
  }
  if (!held.text && held.picture) {
    notify('Nothing to paste — the clipboard holds a picture, not shapes.');
    return;
  }
  useEditorStore.getState().paste(target, options);
}

/** The names of the shapes a copy holds, for a field one is pasted into, or `null` for any other text. */
export function namesOfCopied(text: string | undefined): string | null {
  const copied = text ? decodeClipboard(text) : null;
  if (!copied) return null;
  const held = new Set(copied.nodes.map((node) => node.id));
  return copied.nodes.filter((node) => !node.parentId || !held.has(node.parentId)).map(displayNameFor).join(', ');
}

/** Lays a flowchart out and adds it to the current room, selected. Resolves to whether anything
 *  landed; never rejects, because every caller is a fire-and-forget paste or drop handler. */
export async function insertMermaidText(text: string): Promise<boolean> {
  try {
    return await insertMermaid(text);
  } catch (error) {
    notifyLoadFailure(error, 'The flowchart couldn’t be added. Check your connection and try again.');
    return false;
  }
}

/** Laying a flowchart out pulls the layout engine in, loaded once it is needed. */
async function insertMermaid(text: string): Promise<boolean> {
  const notify = useUiStore.getState().notify;
  const { importMermaid } = await import('../import/mermaid');
  // A sequence diagram becomes a sequence on the canvas; a flowchart becomes shapes and connectors.
  const sequence = looksLikeMermaidSequence(text);
  const fallback = sequence ? 'Pasted sequence' : 'Pasted flowchart';
  const imported = await importMermaid(text, fallback);
  if (!imported.ok) {
    notify(imported.error, 'error');
    return false;
  }
  // A flowchart with its own title names a blank diagram (on the web; elsewhere the file names it).
  const { title } = imported.document.metadata;
  const added = useEditorStore.getState().insertComposed(imported.document, sequence ? 'Import sequence' : 'Import flowchart', title !== fallback && hostKind() === null ? title : undefined);
  if (added.length === 0) return false;
  // It lands at the first free place, which is often off the edge of what you were looking at: the
  // camera follows it, the way it does after Arrange.
  useUiStore.getState().requestFit();
  const notice = unsupportedNotice(imported.unsupported);
  if (notice) notify(notice);
  return true;
}
