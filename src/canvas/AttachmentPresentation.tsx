import { useCallback, useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { CODE_LANGUAGES, type Attachment, type CodeLanguage, type DraftDocument } from '../document/types';
import { LANGUAGE_LABELS, tokenizeCode } from '../render/code/highlight';
import { CODE_THEMES, colorForScope } from '../render/code/theme';
import { useEditorStore } from '../store/editorStore';
import { onSettle } from '../store/settle';
import { useUiStore } from '../store/uiStore';
import { useWordsInHand } from '../store/useWordsInHand';
import { useTheme, useThemeValue } from '../theme/useTheme';
import { Icon } from '../ui/common/Icon';
import { isImeKeyEvent, overlayAboveCanvasIsOpen } from '../lib/isEditableTarget';
import { motionMs } from '../lib/motion';
import { attachmentLookFor } from '../nodes/attachmentLook';
import { useSettle } from './useContinuation';
import { presentationScope, toggledReveal } from '../presentation/presentationAttachments';

/** Must match the `dc-attachment-card-in`/`-out` keyframe duration in `canvas.css` — the card
 *  stays mounted this long after `visible` goes false so the CSS fade-out has time to play
 *  instead of the DOM node just vanishing mid-animation. */
const ATTACHMENT_CARD_EXIT_MS = 120;

/**
 * Module-level, not component state: `AttachmentChip` needs to tell "closed via Escape" (discard
 * an in-progress edit) apart from "closed via an outside click or re-clicking the chip" (commit
 * it) — but it cannot reliably observe that itself. The host popover (`AttachmentPopover.tsx`/
 * `EdgeInspectorPopover.tsx`) has its *own* capture-phase Escape listener on `window`, mounted
 * before any chip exists (a chip only renders once the popover is already open) — so on Escape,
 * that ancestor's `setOpenAttachmentDetail(null)`/`setPresentationReveal(null)` call can win the
 * race and, via Zustand's synchronous React binding, unmount the whole popover (every chip with
 * it) before the browser's own event-dispatch loop ever reaches a chip's own conditionally-mounted
 * listener for the same keydown — so it silently never fires, and no ref or state living inside
 * the about-to-unmount component can catch it either. A listener registered once here, outside any
 * component's lifecycle entirely, can't be raced out of existence by that unmount.
 */
let lastKeydownWasEscape = false;
if (typeof window !== 'undefined') {
  window.addEventListener('keydown', (event) => {
    lastKeydownWasEscape = event.key === 'Escape';
  }, true);
  // An Escape press elsewhere in the app (e.g. leaving a just-created note's own auto-edit mode)
  // must not be mistaken for the Escape that closes a *later*, unrelated attachment edit — any
  // pointer interaction in between means whatever comes next was not caused by that stale Escape.
  window.addEventListener('pointerdown', () => {
    lastKeydownWasEscape = false;
  }, true);
}

/** Reads and clears the flag above — one-shot, so it reflects only the keydown that (directly or
 *  via the race described above) caused the transition currently being processed. */
function wasLastKeydownEscape(): boolean {
  const was = lastKeydownWasEscape;
  lastKeydownWasEscape = false;
  return was;
}

/**
 * Read-only, syntax-highlighted code — an attachment card's, the presentation callout's, and
 * the step's words for a connection's legacy `details` field while it is told (`StoryNarrative`).
 */
export function ReadOnlyCode({ language, code }: { language: Parameters<typeof tokenizeCode>[1]; code: string }) {
  const { name } = useTheme();
  const codeTheme = CODE_THEMES[name];
  const lines = tokenizeCode(code, language);
  return (
    <pre className="dc-attachment-code">
      <code>
        {lines.map((line, index) => (
          <span className="dc-code-line" key={index}>
            {line.length === 0
              ? '\n'
              : line.map((token, tokenIndex) => (
                  <span key={tokenIndex} style={{ color: colorForScope(codeTheme, token.scope) }}>
                    {token.text}
                  </span>
                ))}
            {line.length > 0 && '\n'}
          </span>
        ))}
      </code>
    </pre>
  );
}

/** The mutations a chip/card can perform on its own attachment, injected by the caller so this
 *  module stays host-agnostic — `DraftEdgeView.tsx` binds these to `updateEdgeAttachment`/
 *  `removeEdgeAttachment`/etc., the node attachment popover binds them to the node-hosted
 *  equivalents. `detach`/`reorder` stay optional even though both hosts provide them today: a
 *  caller that omits either simply doesn't get that action rendered, which keeps this module
 *  usable for a future host that might not have a sensible "detach"/"reorder" concept. */
export interface AttachmentActions {
  update: (attachmentId: string, patch: Partial<Omit<Attachment, 'id'>>) => void;
  remove: (attachmentId: string) => void;
  detach?: (attachmentId: string) => void;
  reorder?: (attachmentId: string, direction: -1 | 1) => void;
  /** What `update` would leave in the room, for what is being typed to be saved meanwhile. */
  put?: (room: DraftDocument, attachmentId: string, patch: Partial<Omit<Attachment, 'id'>>) => DraftDocument;
}

/**
 * The row of small chips floating beside its host — one chip per attachment, each independently
 * clickable, so several attachments sit side by side rather than competing for one card. Host-
 * agnostic: an edge positions this row itself (via `style`, where `connectorMarkRow` puts it beyond
 * its words) and picks `cardSide` from that row's side; a node's attachment popover instead lets the
 * row flow inside its own already-positioned panel (no `style` needed) and picks `cardSide` from
 * whichever side the panel itself resolved to.
 */
export function AttachmentChipRow({
  hostKind,
  hostId,
  messageId,
  attachments,
  cardSide,
  editable,
  actions,
  dimmed,
  explainTier,
  revealed,
  anchor,
  onlyAttachmentId,
  style,
}: {
  hostKind: 'node' | 'edge' | 'message';
  messageId?: string;
  hostId: string;
  attachments: Attachment[];
  cardSide: 'above' | 'below';
  editable: boolean;
  actions: AttachmentActions;
  dimmed?: boolean;
  /** While a flow plays, the row recedes with its connector's own step tier — see `canvas.css`. */
  explainTier?: 'active' | 'shown' | 'hidden';
  /** Whether the host is being reached for (hovered or selected). Only meaningful for a connector
   *  carrying several attachments, where the row rests as dots and names itself on approach. */
  revealed?: boolean;
  /** Where an edge's row is pinned (`connectorMarkRow`), named on the element so Presentation Mode's
   *  callout can find the row's box without working the layout out again. */
  anchor?: { anchor: 'start' | 'middle' | 'end'; anchorX: number; box: { y: number } };
  onlyAttachmentId?: string;
  style?: CSSProperties;
}) {
  if (!attachments.length) return null;
  return (
    <div
      className="dc-attachment-chip-row"
      // Presentation Mode's callout measures the row it threads back to (`presentationAnchor.ts`).
      data-host-id={hostId}
      data-direct-card={onlyAttachmentId ? true : undefined}
      data-flip={cardSide === 'below' ? 'below' : undefined}
      data-lens-dimmed={dimmed ? 'true' : undefined}
      data-explain-tier={explainTier}
      // Several attachments on one connector would otherwise spell themselves out across the
      // diagram — four chips is most of a connector's length. So a connector carrying more than
      // one rests as its colour dots alone and names them when the connector is reached for, the
      // same "compact until approached" contract `.dc-edge-response-label` already keeps. A node's
      // chips live inside their own popover panel, which has the room, so they never compact.
      data-compact={hostKind === 'edge' && attachments.length > 1 ? 'true' : undefined}
      data-revealed={revealed ? 'true' : undefined}
      data-anchor={anchor?.anchor}
      data-anchor-x={anchor?.anchorX}
      data-anchor-y={anchor?.box.y}
      // A connector's chips are one set of things attached to it, named as such for a screen reader;
      // each chip still names itself ("View attached note").
      {...(hostKind === 'edge' ? { role: 'group', 'aria-label': 'Attachments' } : {})}
      style={style}
    >
      {attachments.map((attachment, index) => (
        <AttachmentChip
          key={attachment.id}
          hostKind={hostKind}
          hostId={hostId}
          messageId={messageId}
          attachment={attachment}
          hidden={Boolean(onlyAttachmentId && attachment.id !== onlyAttachmentId)}
          editable={editable}
          actions={actions}
          canMoveUp={index > 0}
          canMoveDown={index < attachments.length - 1}
        />
      ))}
    </div>
  );
}

/**
 * One attachment's chip and its own floating card. The card is a plain CSS-positioned child of
 * the chip (not placed via flow coordinates like the row itself) — `top`/`bottom` off the chip's
 * own box, flipped by `.dc-attachment-chip-row[data-flip]` in `canvas.css` — which is what keeps
 * every card opening away from the row's own anchor regardless of how many chips sit beside it.
 *
 * Visible when `pinned` — a deliberate, purely per-attachment click reveal, not hover
 * and not selection: a card popping open just from resting the pointer nearby (or from every
 * attachment on the host showing at once just because the host itself got selected) read as noisy
 * on a diagram with several attachments. Each chip is a real button (Enter/Space activates it) —
 * in the Tab order whenever it's relevant, see `edgeSelected` — so dropping the old
 * selection-reveals-everything shortcut doesn't cost keyboard access. Pinning (`uiStore`'s `openAttachmentDetail`,
 * naming the host, its kind, and this specific attachment) is the only state that enables editing
 * — and even then, only once the pencil glyph is clicked (see `editing`, below); opening a card
 * first always shows it read-only, only when `editable` (i.e. not presenting) does the pencil
 * glyph appear at all. While presenting, a click never opens this card: it sets
 * `presentationReveal`, and Presentation Mode's callout (`canvas/presentation/`) tells that
 * element's story instead — cleared automatically on the next step.
 */
function AttachmentChip({
  hostKind,
  hostId,
  messageId,
  attachment,
  editable,
  actions,
  hidden,
  canMoveUp,
  canMoveDown,
}: {
  hostKind: 'node' | 'edge' | 'message';
  messageId?: string;
  hostId: string;
  attachment: Attachment;
  editable: boolean;
  actions: AttachmentActions;
  hidden: boolean;
  canMoveUp?: boolean;
  canMoveDown?: boolean;
}) {
  const theme = useThemeValue();
  const look = attachmentLookFor(theme, attachment);
  const pinned = useUiStore(
    (state) =>
      state.openAttachmentDetail?.hostKind === hostKind &&
      state.openAttachmentDetail?.hostId === hostId &&
      state.openAttachmentDetail?.attachmentId === attachment.id &&
      (state.openAttachmentDetail.hostKind !== 'message' || state.openAttachmentDetail.messageId === messageId),
  );
  // A connector's chips sit out on the canvas, and the canvas is one Tab stop — so they join the Tab
  // order only once they're relevant: their connector selected (keyboard users get there through
  // the canvas's own navigation or ⌘K), their card open, or while presenting, when a chip is the
  // only thing on the canvas to act on. A node's chips live inside its attachment popover, which is
  // already the relevant context, so they always do.
  const edgeSelected = useEditorStore(
    (state) => hostKind === 'edge' && state.selection.edges.length === 1 && state.selection.edges[0] === hostId,
  );
  const setOpenAttachmentDetail = useUiStore((state) => state.setOpenAttachmentDetail);

  // Spans the whole chip (icon, label, and — once open — the card itself),
  // not just the card: see the outside-pointerdown effect below for why.
  const chipRef = useRef<HTMLDivElement>(null);
  const cardId = useId();

  // The textarea is uncontrolled (`defaultValue`) for smooth typing, but its live value must
  // survive whatever closes the card — Escape, a click anywhere outside, or the chip itself.
  // None of those reliably fire the textarea's own `blur` before React unmounts it: verified in
  // the browser that both Escape and an outside click discarded an in-progress edit, because the
  // state update that closes the card and the DOM removal happen before any native blur/focusout
  // has a chance to reach a still-live listener. So the live value is tracked here in a ref via
  // `onChange` (cheap — updates a ref, not state, no re-render) and committed by this effect on
  // the transition from pinned to not-pinned, regardless of *what* caused it — decoupled entirely
  // from focus/blur timing.
  const pendingValueRef = useRef<string | null>(null);
  const words = useWordsInHand();
  const type = (value: string) => {
    pendingValueRef.current = value;
    const { put } = actions;
    if (put) words((room) => put(room, attachment.id, { [attachment.type === 'code' ? 'code' : 'text']: value }));
  };
  const wasPinned = useRef(pinned);
  const commitPending = useCallback(
    (discard: boolean) => {
      const pending = pendingValueRef.current;
      if (pending !== null && !discard) {
        const field = attachment.type === 'code' ? 'code' : 'text';
        const current = attachment.type === 'code' ? attachment.code ?? '' : attachment.text ?? '';
        if (pending !== current) actions.update(attachment.id, { [field]: pending });
      }
      pendingValueRef.current = null;
      words(null);
    },
    [attachment, actions, words],
  );
  useEffect(() => {
    // Consumed (and cleared) here regardless of outcome — see `wasLastKeydownEscape`'s own doc
    // comment for why this can't be decided from inside this component at all.
    if (wasPinned.current && !pinned) commitPending(wasLastKeydownEscape());
    wasPinned.current = pinned;
  }, [pinned, commitPending]);
  // The editor being left for the viewer (`commands/experience.ts`) closes this card, and the lock
  // is on before the effect above would run: what was typed is written now, while it still can be.
  useEffect(() => onSettle(() => commitPending(false)), [commitPending]);

  // A click on the chip reveals the card read-only first — the earlier "click opens straight into
  // an editable textarea, cursor already blinking" behavior read as the card silently rewriting
  // itself out from under a click that was only meant to view it. Editing is a deliberate second
  // step (the pencil glyph in the header) — except when the card was just made by "Attach note" /
  // "Attach code", which asks for exactly that (`startEditing`): a new, empty attachment you must
  // click a pencil to type into read as the command not working. It always resets shut the moment
  // the card itself closes, so re-opening a pinned attachment never resumes mid-edit by surprise.
  const editOnOpen = useUiStore((state) =>
    pinned && state.openAttachmentDetail?.startEditing === true && state.openAttachmentDetail.attachmentId === attachment.id,
  );
  const [editing, setEditing] = useState(editOnOpen);
  useEffect(() => {
    if (editOnOpen) setEditing(true);
  }, [editOnOpen]);
  useEffect(() => {
    if (!pinned) setEditing(false);
  }, [pinned]);

  // Same precedent as the node attachment popover: a capture-phase Escape (so it preempts
  // `EditorScreen`'s own bubble-phase chain), plus a click anywhere outside the chip closes it —
  // registered a tick late so the very click that opened the card doesn't immediately close it.
  // Edit-mode pinning only: a presenter's reveal lives in the callout, and lasts until the step moves.
  //
  // Checked against the *whole chip* (`chipRef`), not just the card: a pointerdown on the chip's
  // own icon/label is "outside the card" too, so checking only the card used to close it here on
  // `pointerdown` — then the chip's own `onClick` (which fires after, on `pointerup`) reopened it
  // a moment later using its `pinned` closure from *before* this handler's update landed, netting
  // a no-op. Re-clicking the chip to close it is `onClick`'s job alone; this handler only needs to
  // catch a click genuinely outside the chip altogether (the pane, another chip, and so on).
  useEffect(() => {
    if (!pinned) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || isImeKeyEvent(event) || overlayAboveCanvasIsOpen()) return;
      event.stopPropagation();
      // The actual discard-vs-commit decision for a live edit is made by the commit effect above,
      // reading `wasLastKeydownEscape()` — see its doc comment for why this handler itself often
      // loses the race to an ancestor popover's own Escape listener and never gets to decide it.
      setOpenAttachmentDetail(null);
    };
    const onPointerDown = (event: PointerEvent) => {
      if (chipRef.current && !chipRef.current.contains(event.target as Node)) setOpenAttachmentDetail(null);
    };
    window.addEventListener('keydown', onKeyDown, true);
    const id = window.setTimeout(() => window.addEventListener('pointerdown', onPointerDown), 0);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('pointerdown', onPointerDown);
      window.clearTimeout(id);
    };
  }, [pinned, setOpenAttachmentDetail]);

  const onFieldKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    // Without this, a keystroke here bubbles all the way up to React Flow's own per-edge/per-node
    // keydown handling — Enter/Space there can mean "select this host", popping the host's own
    // selection popover open behind the card the user is mid-edit on.
    event.stopPropagation();
    // ⌘Enter finishes, as it does in a Note or a code card on the canvas: here it did nothing.
    if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey) || isImeKeyEvent(event)) return;
    event.preventDefault();
    setOpenAttachmentDetail(null);
    chipRef.current?.querySelector('button')?.focus();
  };

  const visible = pinned;
  const kind = attachment.type === 'code' ? 'code' : 'note';

  // The card's own reveal animation is a CSS `animation` on mount, but hiding it is not the
  // mirror image of that: React would otherwise remove the DOM node the instant `visible` goes
  // false, cutting off any fade-out mid-frame. So the node stays mounted for one more tick,
  // marked `data-closing`, so `canvas.css` can play the reverse animation before it's gone.
  const [cardMounted, setCardMounted] = useState(visible);
  const [cardClosing, setCardClosing] = useState(false);
  const hideTimer = useRef<number | null>(null);

  useEffect(() => {
    if (visible) {
      if (hideTimer.current !== null) {
        window.clearTimeout(hideTimer.current);
        hideTimer.current = null;
      }
      setCardClosing(false);
      setCardMounted(true);
      return;
    }
    if (!cardMounted) return;
    setCardClosing(true);
    hideTimer.current = window.setTimeout(
      () => {
        setCardMounted(false);
        setCardClosing(false);
        hideTimer.current = null;
      },
      motionMs(ATTACHMENT_CARD_EXIT_MS),
    );
    return () => {
      if (hideTimer.current !== null) {
        window.clearTimeout(hideTimer.current);
        hideTimer.current = null;
      }
    };
    // cardMounted intentionally excluded: it's only ever flipped by this effect's own timeout, so
    // reacting to it here would just re-run the same branch redundantly.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const togglePin = () => {
    // Not presenting: a click pins the card open for editing — the existing
    // edit-mode behavior, unchanged.
    if (hostKind === 'message') {
      if (messageId) setOpenAttachmentDetail(pinned ? { hostKind, hostId, messageId, attachmentId: null } : { hostKind, hostId, messageId, attachmentId: attachment.id });
      return;
    }
    if (editable) {
      setOpenAttachmentDetail(pinned ? null : { hostKind, hostId, attachmentId: attachment.id });
      return;
    }
    // Presenting: the presenter asks this element to speak — the callout shows it, read-only,
    // for this step only; asked again, it lets go. Never unlocks the textarea below: that stays
    // gated on `pinned`, which presentation never sets.
    const ui = useUiStore.getState();
    const scope = presentationScope(useEditorStore.getState().flowPlayback);
    ui.setPresentationReveal(toggledReveal(ui.presentationReveal, hostKind, hostId, scope));
  };

  const chipVars = {
    ['--dc-chip-fill']: look.fill,
    ['--dc-chip-border']: look.border,
    ['--dc-chip-accent']: look.accent,
  } as CSSProperties;

  const chipName = pinned ? 'Close attached detail' : kind === 'code' ? 'View attached code' : 'View attached note';
  const settling = useSettle(attachment.id);

  return (
    // The slot, not the chip, is what the outside-pointerdown check above measures against and what
    // the card is positioned from. The chip is a real button and the card its *sibling*: nested
    // inside a button, the card's own buttons and textarea were presentational to assistive tech.
    <div ref={chipRef} className="dc-attachment-slot" hidden={hidden} data-open={cardMounted ? 'true' : undefined}>
      <button
        type="button"
        className="dc-attachment-chip"
        data-kind={kind}
        // Just arrived from a drag: the capsule that was under the cursor becomes this chip, and
        // a very short scale-in is what ties the two together instead of one blinking into the
        // other. Reuses the same one-shot marker accepted continuation nodes use, which expires
        // on its own — `uiStore`'s `setSettleNodeIds`.
        data-settle={settling ? 'true' : undefined}
        // Suppresses the chip's own hover-pop while its card is showing — without this, the chip's
        // `:hover` scale (which reverts the instant the pointer leaves, ~90ms) and the card's own
        // open/close fade (a separate 120ms animation) run as two unsynchronized transforms, and
        // the chip visibly "un-pops" while the card is still lingering open. See
        // `.dc-attachment-chip:hover:not([data-open])` in `canvas.css`.
        data-open={cardMounted ? 'true' : undefined}
        aria-expanded={visible}
        tabIndex={hostKind !== 'edge' || !editable || visible || edgeSelected ? 0 : -1}
        aria-controls={cardMounted ? cardId : undefined}
        title={chipName}
        aria-label={chipName}
        style={chipVars}
        onClick={(event) => {
          // Without stopping here the click reaches the host and selects it, popping its own
          // selection popover open behind the card that was just opened.
          event.stopPropagation();
          togglePin();
        }}
        onKeyDown={(event) => {
          // A button already clicks on Enter/Space; stopping the key keeps React Flow's own
          // node/edge keyboard handling from also treating it as "select the host".
          if (event.key === 'Enter' || event.key === ' ') event.stopPropagation();
        }}
      >
        <span className="dc-attachment-chip-icon" aria-hidden="true">
          {kind === 'code' ? '{ }' : ''}
        </span>
        <span className="dc-attachment-chip-label">{look.label}</span>
      </button>

      {cardMounted && (
        <div
          id={cardId}
          // `nowheel`: on a connector this card sits inside React Flow's pan-on-scroll pane, which
          // would otherwise take the wheel and pan the canvas instead of scrolling a long note or code.
          className="dc-attachment-card nowheel nodrag"
          role="group"
          aria-label={`${look.label} attachment`}
          data-pinned={pinned ? 'true' : undefined}
          data-closing={cardClosing ? 'true' : undefined}
          onPointerDown={(event) => event.stopPropagation()}
          // A click inside the card must not fall through to the host underneath and select it.
          onClick={(event) => event.stopPropagation()}
        >
          {/* The reveal animation lives on this inner wrapper, not the positioned outer div —
              a CSS animation replaces the whole `transform` property for its duration, so
              animating scale here would otherwise clobber the outer div's own translate. */}
          <div className="dc-attachment-card-inner" data-kind={kind} style={chipVars}>
            <header
              className="dc-attachment-card-header"
              style={look.headerBg ? { background: look.headerBg } : undefined}
            >
              {pinned && editing && editable && hostKind === 'message' && attachment.type === 'code' ? (
                <select
                  aria-label="Code language"
                  value={attachment.language ?? 'plaintext'}
                  onChange={(event) => actions.update(attachment.id, { language: event.currentTarget.value as CodeLanguage })}
                >
                  {CODE_LANGUAGES.map((language) => <option key={language} value={language}>{LANGUAGE_LABELS[language]}</option>)}
                </select>
              ) : <span>{look.label}</span>}
              {pinned && (
                <span className="dc-attachment-card-actions">
                  {!editing && editable && (
                    <button
                      type="button"
                      className="dc-attachment-card-action"
                      aria-label="Edit attached detail"
                      title="Edit"
                      onClick={() => setEditing(true)}
                    >
                      <Icon name="pencil" size={13} />
                    </button>
                  )}
                  {editable && actions.reorder && (
                    <>
                      <button
                        type="button"
                        className="dc-attachment-card-action"
                        aria-label="Move attachment up"
                        title="Move up"
                        disabled={!canMoveUp}
                        onClick={() => actions.reorder?.(attachment.id, -1)}
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        className="dc-attachment-card-action"
                        aria-label="Move attachment down"
                        title="Move down"
                        disabled={!canMoveDown}
                        onClick={() => actions.reorder?.(attachment.id, 1)}
                      >
                        ↓
                      </button>
                    </>
                  )}
                  {editable && actions.detach && (
                    <button
                      type="button"
                      className="dc-attachment-card-action"
                      aria-label="Detach onto the canvas"
                      title="Detach onto the canvas"
                      onClick={() => {
                        // Detach removes the attachment, so the unpin effect above never gets to
                        // commit what was typed — and the new node copies the stored text.
                        commitPending(false);
                        actions.detach?.(attachment.id);
                        setOpenAttachmentDetail(null);
                      }}
                    >
                      Detach
                    </button>
                  )}
                  {editable && <button
                    type="button"
                    className="dc-attachment-card-action"
                    aria-label="Delete attached detail"
                    title="Delete"
                    onClick={() => {
                      actions.remove(attachment.id);
                      setOpenAttachmentDetail(null);
                    }}
                  >
                    <Icon name="trash" size={13} />
                  </button>}
                </span>
              )}
            </header>
            {pinned && editing ? (
              attachment.type === 'code' ? (
                <textarea
                  dir="ltr"
                  autoFocus
                  aria-label="Attached code"
                  className="dc-attachment-editor dc-attachment-editor-code"
                  spellCheck={false}
                  defaultValue={attachment.code ?? ''}
                  onChange={(event) => type(event.currentTarget.value)}
                  onKeyDown={onFieldKeyDown}
                />
              ) : (
                <textarea
                  dir="auto"
                  autoFocus
                  aria-label="Attached note"
                  className="dc-attachment-editor"
                  defaultValue={attachment.text ?? ''}
                  onChange={(event) => type(event.currentTarget.value)}
                  onKeyDown={onFieldKeyDown}
                />
              )
            ) : attachment.type === 'code' ? (
              <ReadOnlyCode language={attachment.language ?? 'plaintext'} code={attachment.code ?? ''} />
            ) : (
              <div className="dc-attachment-note">{attachment.text || 'Empty note'}</div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
