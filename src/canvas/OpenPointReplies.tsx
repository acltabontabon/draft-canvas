import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from 'react';
import { LIMITS } from '../document/limits';
import { createReply, normalizeReplyText, replyIsFrom } from '../document/openPoints';
import type { OpenPoint, OpenPointReply } from '../document/types';
import { isImeKeyEvent } from '../lib/isEditableTarget';
import { useEditorStore } from '../store/editorStore';
import { useUiStore } from '../store/uiStore';
import { replyAuthorName, replyTag, whenWritten } from './replyAuthor';

const FULL = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/**
 * Replies typed and not sent, for as long as the app is open. The popover goes on a click anywhere
 * else, and took a half-written reply with it; opened again, the words are where they were left.
 */
const unsent = new Map<string, string>();
const unsentKey = (diagramId: string, pointId: string) => `${diagramId}/${pointId}`;

/** Said wherever a reply offers Edit and Delete: the offer is this device's, not anyone's right. */
const WRITTEN_HERE = 'Its id says this device wrote it. Anyone with the file can still change it.';

/**
 * The replies under one open point, in the order they were written, and a field to add one.
 *
 * A reply says who wrote it only by the name they typed, and when. Edit and Delete are offered on
 * the replies this device wrote (`replyAuthor.ts`), and say that is all it means. Read-only (a
 * view-only collaborator, presenting) shows the replies and nothing to change them with.
 *
 * `field` decides the reply field: `'open'` always there (the popover), `'asked'` behind a quiet
 * Reply link (the Open points list, which is for reading first).
 */
export function OpenPointReplies({ point, readOnly, field }: { point: OpenPoint; readOnly: boolean; field: 'open' | 'asked' }) {
  const diagramId = useEditorStore((state) => state.document.metadata.id);
  const replies = point.replies ?? [];
  const tag = replies.length > 0 ? replyTag(diagramId) : null;
  const [editing, setEditing] = useState<string | null>(null);
  const draftKey = unsentKey(diagramId, point.id);
  const [asked, setAsked] = useState<'pressed' | 'unsent' | null>(() => (unsent.has(draftKey) ? 'unsent' : null));
  const full = replies.length >= LIMITS.maxOpenPointReplies;
  const showField = !readOnly && !full && (field === 'open' || asked !== null);
  const box = useRef<HTMLDivElement>(null);
  // A reply deleted takes the button pressed with it: the keyboard goes on to the field (or Reply),
  // never back to the top of the page.
  const afterDelete = () =>
    requestAnimationFrame(() => box.current?.querySelector<HTMLElement>('.dc-open-point-reply-field, .dc-open-point-reply-ask, button')?.focus({ preventScroll: true }));

  if (replies.length === 0 && readOnly) return null;
  return (
    <div ref={box} className="dc-open-point-replies">
      {replies.length > 0 && (
        <ol className="dc-open-point-reply-list" aria-label={`Replies (${replies.length})`}>
          {replies.map((reply) => (
            <ReplyItem
              key={reply.id}
              pointId={point.id}
              reply={reply}
              mine={!readOnly && replyIsFrom(reply, tag)}
              editing={editing === reply.id}
              onEdit={() => setEditing(reply.id)}
              onDone={() => setEditing(null)}
              onDeleted={afterDelete}
            />
          ))}
        </ol>
      )}
      {showField ? (
        <ReplyField pointId={point.id} draftKey={draftKey} autoFocus={asked === 'pressed'} onDone={() => setAsked(null)} />
      ) : (
        !readOnly && !full && field === 'asked' && (
          <button type="button" className="dc-open-point-link dc-open-point-reply-ask" onClick={() => setAsked('pressed')}>
            Reply
          </button>
        )
      )}
    </div>
  );
}

function ReplyItem({
  pointId,
  reply,
  mine,
  editing,
  onEdit,
  onDone,
  onDeleted,
}: {
  pointId: string;
  reply: OpenPointReply;
  mine: boolean;
  editing: boolean;
  onEdit: () => void;
  onDone: () => void;
  onDeleted: () => void;
}) {
  // Done with Enter, the keyboard comes back to Edit; left by a click elsewhere, it stays there.
  const edit = useRef<HTMLButtonElement>(null);
  const restore = useRef(false);
  useLayoutEffect(() => {
    if (editing || !restore.current) return;
    restore.current = false;
    edit.current?.focus({ preventScroll: true });
  }, [editing]);
  return (
    <li className="dc-open-point-reply">
      <div className="dc-open-point-reply-meta">
        {reply.by && <span className="dc-open-point-reply-by">{reply.by}</span>}
        <time dateTime={new Date(reply.at).toISOString()} title={FULL.format(reply.at)}>
          {whenWritten(reply.at)}
        </time>
        {mine && !editing && (
          <span className="dc-open-point-reply-own" title={WRITTEN_HERE}>
            <button ref={edit} type="button" className="dc-open-point-link" aria-label="Edit reply" onClick={onEdit}>
              Edit
            </button>
            <button type="button" className="dc-open-point-link" aria-label="Delete reply" onClick={() => {
                useEditorStore.getState().removeOpenPointReply(pointId, reply.id);
                onDeleted();
              }}>
              Delete
            </button>
          </span>
        )}
      </div>
      {editing ? (
        <ReplyEditor
          pointId={pointId}
          reply={reply}
          onDone={(byKey, removed) => {
            // Only Enter decides: the blur its own removal can send must not take it back.
            if (byKey) restore.current = !removed;
            onDone();
            if (byKey && removed) onDeleted();
          }}
        />
      ) : (
        <p className="dc-open-point-text dc-open-point-reply-text" dir="auto">
          {reply.text}
        </p>
      )}
    </li>
  );
}

/**
 * Enter sends (or keeps the edit), Shift+Enter is a new line, and no key but Escape reaches the
 * canvas's shortcuts: Escape closes whatever the field is in, as it does from anywhere in it.
 */
function replyKeys(event: ReactKeyboardEvent<HTMLTextAreaElement>, onEnter: () => void): void {
  if (event.key === 'Escape') return;
  event.stopPropagation();
  if (isImeKeyEvent(event)) return;
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    onEnter();
  }
}

/** Grows with what is typed, from one line: a reply field is a line until it is more. */
function useGrow(ref: RefObject<HTMLTextAreaElement | null>, value: string): void {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = '';
    el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
  }, [ref, value]);
}

function ReplyField({ pointId, draftKey, autoFocus, onDone }: { pointId: string; draftKey: string; autoFocus: boolean; onDone: () => void }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [draft, showDraft] = useState(() => unsent.get(draftKey) ?? '');
  const setDraft = (text: string) => {
    showDraft(text);
    if (normalizeReplyText(text)) unsent.set(draftKey, text);
    else unsent.delete(draftKey);
  };
  useGrow(ref, draft);
  useLayoutEffect(() => {
    if (autoFocus) ref.current?.focus({ preventScroll: true });
  }, [autoFocus]);
  const send = () => {
    const editor = useEditorStore.getState();
    const reply = createReply(draft, { tag: replyTag(editor.document.metadata.id, true)!, by: replyAuthorName() });
    if (!reply) return;
    if (!editor.addOpenPointReply(pointId, reply)) {
      useUiStore.getState().notify('This point is holding as many replies as it can.', 'error');
      return;
    }
    setDraft('');
  };
  return (
    <textarea
      ref={ref}
      dir="auto"
      rows={1}
      className="dc-open-point-context dc-open-point-reply-field nowheel"
      value={draft}
      maxLength={LIMITS.maxOpenPointReplyLength}
      placeholder="Reply…"
      aria-label="Reply to this point"
      spellCheck={false}
      onChange={(event) => setDraft(event.target.value)}
      onKeyDown={(event) => replyKeys(event, send)}
      onBlur={() => {
        if (!normalizeReplyText(draft)) onDone();
      }}
    />
  );
}

/**
 * A reply being reworded. Typing writes to the document as it goes, coalesced into one undo step
 * (`editOpenPointReply`); the draft is local for the reason `ContextField`'s is, so a trimmed space
 * is not lost under the cursor. Enter or leaving it is done. Down to nothing, the reply is removed
 * when it is left, never under the cursor while it is typed.
 */
function ReplyEditor({ pointId, reply, onDone }: { pointId: string; reply: OpenPointReply; onDone: (byKey: boolean, removed: boolean) => void }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [draft, setDraft] = useState(reply.text);
  useGrow(ref, draft);
  useEffect(() => {
    if (normalizeReplyText(draft) !== reply.text && normalizeReplyText(draft)) setDraft(reply.text);
    // Only the document changing under the field matters.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [reply.text]);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);
  const finish = (byKey: boolean) => {
    const removed = !normalizeReplyText(draft);
    if (removed) useEditorStore.getState().removeOpenPointReply(pointId, reply.id);
    onDone(byKey, removed);
  };
  return (
    <textarea
      ref={ref}
      dir="auto"
      rows={1}
      className="dc-open-point-context dc-open-point-reply-field nowheel"
      value={draft}
      maxLength={LIMITS.maxOpenPointReplyLength}
      aria-label="Edit reply"
      spellCheck={false}
      onChange={(event) => {
        setDraft(event.target.value);
        if (normalizeReplyText(event.target.value)) useEditorStore.getState().editOpenPointReply(pointId, reply.id, event.target.value);
      }}
      onKeyDown={(event) => replyKeys(event, () => finish(true))}
      onBlur={() => finish(false)}
    />
  );
}
