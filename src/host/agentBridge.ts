/**
 * The editor's end of an agent's change to the open document (desktop only; see
 * `src/desktop/agent.ts` for the other end). Two questions, both answered synchronously against the
 * store so nothing can slip in between the check and the change:
 *
 * - **snapshot** — the whole file as it stands, its revision, and whether now is a bad moment (a drag,
 *   a field being typed in, a presentation on screen).
 * - **commit** — apply this new file as one undo step, *if* the revision is still the one the change
 *   was computed against. A manual edit made while the agent's layout was running bumps the revision,
 *   so the caller gets the current file to check for overlap and rebase instead of overwriting it.
 */

import type { DraftDocument } from '../document/types';
import type { Selection } from '../history/HistoryStack';
import { typingInField } from '../lib/recentTyping';
import { applyExternalChange, fileWithLiveViewport, isInteracting, useEditorStore } from '../store/editorStore';
import { useUiStore } from '../store/uiStore';
import { useCollabStore } from '../store/collabStore';
import { collaboratorTouches } from '../store/collabBridge';
import { noteAgentCommit } from '../store/evolution/bridge';

/** Changes once per page load, so a revision from before a reload or restart can never match. */
const EPOCH = Math.random().toString(36).slice(2, 8);

export type AgentEditorRequest =
  | { kind: 'snapshot' }
  | { kind: 'commit'; expectedRevision: string; file: DraftDocument; label: string };

export type AgentEditorReply =
  /** `path`: the room the person is looking at (element ids from the top), `[]` at the top.
   *  `selection`: what they currently have selected, in that same room — read_selection's source. */
  /** `busy`: why a change must wait. `busyLasts`: and a moment will not end it (`busyState`). */
  | { kind: 'snapshot'; file: DraftDocument; revision: string; path: string[]; selection: Selection; collaboratorTouches?: { key: string; by: string }[]; busy?: string; busyLasts?: true }
  | { kind: 'committed'; revision: string }
  | { kind: 'refused'; code: 'REVISION_CONFLICT'; revision: string; file: DraftDocument }
  | { kind: 'refused'; code: 'BUSY'; revision: string; reason?: string }
  | { kind: 'refused'; code: 'READ_ONLY'; revision: string; reason?: string };

export function currentRevision(): string {
  return `o:${EPOCH}.${useEditorStore.getState().revision}`;
}

/**
 * Whether a proposal made against `baseRevision` is out of date for the document open here. One made
 * on unsaved edits carries this page's editor revision, which the shell (judging against the file on
 * disk) always called stale: it is current exactly while the editor still stands there — saving
 * doesn't move it. A file revision is the shell's to judge (`shellStale`).
 */
export function proposalStale(baseRevision: string, shellStale: boolean): boolean {
  return baseRevision.startsWith('o:') ? baseRevision !== currentRevision() : shellStale;
}

/**
 * Why an outside change must wait, if it must. Never steals focus to make the moment right.
 * `lasts`: a moment will not end it. A drag ends when the button is let go and typing a few seconds
 * after the last key, so a change is worth holding for them; a presentation, a trace or a
 * collaborator's copy ends when the person ends it, and a change held for one only made its agent
 * wait out the whole allowance before hearing the same answer.
 */
export function busyState(): { reason: string; lasts: boolean } | undefined {
  // A collaborator's copy is not the diagram: the owner's is, and an agent edit here would only be
  // a patch the owner might refuse. Agents work on the owner's machine.
  if (useCollabStore.getState().role === 'guest') return { reason: 'This diagram is open as a collaborator in someone else’s session; agents can edit it on the owner’s copy.', lasts: true };
  if (isInteracting()) return { reason: 'Someone is dragging or resizing on the canvas.', lasts: false };
  // A focused field alone isn't someone typing (`typingInField`).
  if (typingInField()) return { reason: 'Someone is typing in the diagram.', lasts: false };
  if (useEditorStore.getState().mode === 'present') return { reason: 'The diagram is being presented.', lasts: true };
  // A change to the diagram cancels a trace in progress (see `editorStore`), losing the person's picks.
  if (useUiStore.getState().flowTrace) return { reason: 'Someone is tracing a flow on the diagram.', lasts: true };
  return undefined;
}

export function busyReason(): string | undefined {
  return busyState()?.reason;
}

export function handleAgentRequest(request: AgentEditorRequest): AgentEditorReply {
  const state = useEditorStore.getState();
  if (request.kind === 'snapshot') {
    const busy = busyState();
    const touches = collaboratorTouches();
    return {
      kind: 'snapshot',
      file: fileWithLiveViewport(state),
      revision: currentRevision(),
      path: [...state.path],
      selection: { nodes: [...state.selection.nodes], edges: [...state.selection.edges] },
      ...(touches.length ? { collaboratorTouches: touches } : {}),
      ...(busy ? { busy: busy.reason, ...(busy.lasts ? { busyLasts: true as const } : {}) } : {}),
    };
  }
  const revision = currentRevision();
  if (request.expectedRevision !== revision) return { kind: 'refused', code: 'REVISION_CONFLICT', revision, file: fileWithLiveViewport(state) };
  const busy = busyReason();
  if (busy) return { kind: 'refused', code: 'BUSY', revision, reason: busy };
  // Not busy: no retry makes a read-only copy writable, so the agent is told not to try.
  if (useUiStore.getState().readOnly) return { kind: 'refused', code: 'READ_ONLY', revision, reason: 'The diagram is open read-only.' };
  // As given: the agent's side settled what it changed about a part drawn in several views
  // (`agent/patch.ts`). The file arrives as a copy, so settled again every group in it would look
  // edited, and ones the agent never touched would be rewritten.
  // The agent's own entry to the file (`applyExternalChange`): the viewer shown for a small window
  // or by the person's choice holds their hands, not their agent's.
  const applied = applyExternalChange(request.label, () => request.file, undefined, { asGiven: true });
  if (applied) {
    // History records an agent's reviewed changes as one revision per batch, not one per write.
    noteAgentCommit('Coding agent');
    return { kind: 'committed', revision: currentRevision() };
  }
  // Refused by the store's own last gates, which `busyReason` can miss in a race. Answered as
  // committed, the agent was told its change landed when nothing changed.
  if (isInteracting()) return { kind: 'refused', code: 'BUSY', revision, reason: 'Someone is dragging or resizing on the canvas.' };
  // Otherwise the file already was what was asked for: nothing to change, and nothing refused.
  return { kind: 'committed', revision };
}
