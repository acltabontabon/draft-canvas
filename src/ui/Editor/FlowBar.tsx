import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { CONTEXTUAL_MAX_MS } from '../../camera/moves';
import { DepthGlyph } from '../../canvas/DepthGlyph';
import { useDiagramStyle } from '../../canvas/useDiagramStyle';
import { useExplainAccent } from '../../canvas/useExplainAccent';
import { announce } from '../../lib/announce';
import { fullscreenAvailable, isFullscreen, onFullscreenChange, syncFullscreen, toggleFullscreen } from '../../lib/fullscreen';
import { motionMs } from '../../lib/motion';
import type { DraftNode } from '../../document/types';
import { namedKey } from '../../commands/chords';
import { betweenRooms, stepGoesInside } from '../../commands/presentation';
import { ownerAt } from '../../depth/tree';
import { displayNameFor } from '../../document/factory';
import { isActivatableTarget, isEditableTarget, overlayAboveCanvasIsOpen } from '../../lib/isEditableTarget';
import { count } from '../../lib/plural';
import { edgeIndex, nodeIndex } from '../../store/selectors';
import { describeFlowStep as describeStep, orderedWithVariants, unplayedNotice, wayOf, type StepVoice } from '../../presentation/flowChrome';
import { useStepVoice } from '../../presentation/useStepVoice';
import {
  describePresentationSubject,
  presentationScope,
  resolvePresentationSubject,
  revealIn,
} from '../../presentation/presentationAttachments';
import type { FlowPlaybackController } from '../../presentation/useFlowPlayback';
import { useEditorStore } from '../../store/editorStore';
import { useUiStore } from '../../store/uiStore';
import { Button } from '../common/Button';
import { Icon } from '../common/Icon';
import { Tooltip } from '../common/Tooltip';
import { useFocusReturn } from '../common/useFocusReturn';
import { FOCUS_LOCKED, FOCUS_MODES, focusItems, nextFocus } from './story/focusModes';
import { StoryMenu, type StoryMenuItem } from './story/StoryMenu';
import { stepDetailKey } from '../../presentation/stepChips';
import { ChapterTitle, StepNarrative } from './story/StoryNarrative';
import { useChromeRest } from './story/useChromeRest';

/** Past this many steps the timeline is a scrubber rather than a row of chapter marks. */
const TIMELINE_TICK_LIMIT = 14;

/**
 * Presentation Mode's chrome — the one thing on screen besides the diagram, in four pieces that
 * never show at once with each other except the strip:
 *
 *   - the opening title (the flow's title under its whole path, before step 1),
 *   - the step's words (who to whom, what the step says, the chips that carry its meaning),
 *   - the closing title (the end of the flow: replay, or on to the next),
 *     all three in `story/StoryNarrative.tsx`,
 *   - the control strip, which recedes while the presenter talks and returns on any movement.
 *
 * Two kinds of movement live on the strip, and keeping them legibly apart is most of its design:
 * stepping *within* a flow (the chevrons and timeline in the middle, `→`/`←`/`Space`) and leaving
 * one flow for *another* (the flow controls on the left, `Shift+→`/`Shift+←`). A presenter answering
 * a question mid-sentence has to reach for the second without thinking, and without landing on the
 * first by mistake. The camera has its own two: Overview (`O`) pulls back with the step kept, and
 * Re-centre (`R`) hands the camera back after a manual pan. The pointer (`P`) is for pointing.
 *
 * The presenter's own notes (`N`) are the one thing here that is not for the audience: off until
 * asked for, set in the strip itself and never over the diagram, and never shown to someone
 * following (their bar is the caption alone) or to a shared reader (which has no strip).
 */

/** What the Notes control says it does, in full: where notes show is part of what it is. */
const NOTES_DESCRIPTION = 'Your notes for each step show on this screen, so anyone who can see it can read them.';

/**
 * The chrome, in the presentation's own accent. The canvas carries `--dc-explain-accent` for what
 * is drawn on it; the bar and the words are beside the canvas, not inside it, so they are handed
 * the same colour here. The wrapper takes no box of its own: everything in it is still placed
 * against the canvas's column. It is there whether or not anything is presented, so the chrome
 * inside it is one component for the whole of an editor's life and lets go of what it holds when a
 * presentation ends, as it always has.
 */
export function FlowBar(props: { playback: FlowPlaybackController; follower?: boolean }) {
  const accent = useExplainAccent();
  return (
    <div className="dc-present-chrome" style={accent ? ({ '--dc-explain-accent': accent } as CSSProperties) : undefined}>
      <FlowBarChrome {...props} />
    </div>
  );
}

function FlowBarChrome({ playback, follower = false }: { playback: FlowPlaybackController; follower?: boolean }) {
  // Only while presenting — the bar isn't shown otherwise, so it needn't follow every edit.
  const document = useEditorStore((state) => (playback.active ? state.document : null));
  const mode = useEditorStore((state) => state.mode);
  // What a Junction on the way stands for is read against the room and the flow's own steps.
  const voice = useStepVoice(playback.steps, playback.active);
  const reveal = useUiStore((state) =>
    playback.active ? revealIn(state.presentationReveal, presentationScope({ ...playback, flowId: playback.flow?.id ?? null })) : null,
  );
  const framing = useUiStore((state) => state.presentation.framing);
  const pointer = useUiStore((state) => state.presentation.pointer);
  const idle = useUiStore((state) => state.presentation.idle);
  const notes = useUiStore((state) => state.presentation.notes);
  // Between rooms the words wait for the picture (`PresentationState.crossing`): no caption, and
  // the strip as it last was, until the room the walkthrough is going to has landed.
  const crossing = useUiStore((state) => state.presentation.crossing);
  const diagramStyle = useDiagramStyle();
  // The shape whose inside this is, while a step of a walkthrough has gone into it.
  const insideOf = useEditorStore((state) => {
    if (!playback.active || playback.depth === 0 || state.path.length === 0 || !state.outer) return null;
    // The room above as it was entered is enough for a name: no need to put the file back together.
    const owner = ownerAt(state.outer, state.path);
    return owner ? displayNameFor(owner) : null;
  });
  // Which flow the picker was opened over, rather than a bare boolean — so "the question has been
  // answered" is *derived* from arriving somewhere else rather than swept up by an effect after
  // the fact. Switching flow, ending the walkthrough and leaving presentation all close it for
  // free, including the one that bit: exiting with it open and presenting again later.
  const [pickerFor, setPickerFor] = useState<string | null>(null);
  // The strip's own short menus, held the same way (below).
  const [menuFor, setMenuFor] = useState<{ kind: 'focus' | 'more'; flowId: string | null } | null>(null);
  const pickerOpen = playback.active && pickerFor !== null && pickerFor === playback.flow?.id;
  const closePicker = useCallback(() => setPickerFor(null), []);
  // Not between rooms: the strip is held as it was until the room has landed, so a picker asked for
  // then opened late, over the room arrived in, when that room's flow happened to be the same one.
  const openPicker = useCallback((flowId: string | null) => {
    if (betweenRooms()) return;
    setMenuFor(null);
    setPickerFor(flowId);
  }, []);
  // The strip's two short menus (how much of the diagram stays in the picture, and the few things
  // reached for once a talk), kept the way the picker is: by the flow they were opened over, so
  // leaving a presentation with one open does not open it again on the next.
  const menu = playback.active && menuFor !== null && menuFor.flowId === (playback.flow?.id ?? null) ? menuFor.kind : null;
  const closeMenu = useCallback(() => setMenuFor(null), []);
  const toggleMenu = (kind: 'focus' | 'more') => {
    if (betweenRooms()) return;
    setPickerFor(null);
    setMenuFor(menu === kind ? null : { kind, flowId: playback.flow?.id ?? null });
  };
  const focusToggleRef = useRef<HTMLButtonElement>(null);
  const moreToggleRef = useRef<HTMLButtonElement>(null);
  // How deep the room being told is: a step goes inside only above the deepest a file goes.
  const depth = useEditorStore((state) => state.path.length);
  const pickToggleRef = useRef<HTMLButtonElement>(null);

  const leave = useCallback(() => {
    setPickerFor(null);
    setMenuFor(null);
    playback.stop();
    if (useEditorStore.getState().mode === 'present') useEditorStore.getState().setMode('edit');
  }, [playback]);

  // A walk (`presentation/walk.ts`) is nobody's until it is kept: one press makes it a flow of the
  // file, and the presentation carries on from the same moment. Not offered to a shared reader,
  // whose file can't take it.
  const canKeep = useUiStore((state) => playback.derived && !state.readOnly);
  const keep = useCallback(() => {
    useEditorStore.getState().keepWalk();
  }, []);

  const togglePointer = useCallback(() => {
    const ui = useUiStore.getState();
    ui.setPresentation({ pointer: !ui.presentation.pointer });
  }, []);
  const toggleNotes = useCallback(() => {
    const ui = useUiStore.getState();
    ui.setPresentation({ notes: !ui.presentation.notes });
  }, []);
  // One key steps through the three, and says which it landed on: the change is on the canvas, and
  // someone not looking at it has no other way to know.
  const cycleFocus = useCallback(() => {
    if (playback.stagingLocked) {
      announce(FOCUS_LOCKED);
      return;
    }
    const next = nextFocus(playback.staging);
    playback.setStaging(next);
    announce(`Focus: ${FOCUS_MODES[next].label}`);
  }, [playback]);
  // The window as the whole screen: followed, not held, because the browser's own key and the
  // system's own controls change it without asking anyone here.
  const fullscreen = useSyncExternalStore(onFullscreenChange, isFullscreen, () => false);
  const canFullscreen = fullscreenAvailable();
  const presentingNow = playback.active && !follower;
  useEffect(() => {
    // Where a shell is asked, what it last said may be old by the time a presentation starts.
    if (presentingNow) void syncFullscreen();
  }, [presentingNow]);
  const toggleScreen = useCallback(() => {
    if (!fullscreenAvailable()) return;
    void toggleFullscreen().then((on) => announce(on ? 'Full screen' : 'Full screen off'));
  }, []);
  const toggleOverview = useCallback(() => {
    if (useUiStore.getState().presentation.framing === 'overview') playback.resumeFraming();
    else playback.overview();
  }, [playback]);

  useEffect(() => {
    // A follower's steps are the presenter's to take: no key here moves them.
    if (!playback.active || follower) return;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      // No editable surface is actually reachable while presenting today, but every other
      // shortcut listener in the app guards against one the same way (`EditorScreen.tsx`) — kept
      // consistent here as defense-in-depth for whatever's added next.
      if (isEditableTarget(event.target)) return;
      // Escape is deliberately NOT handled here — `EditorScreen.tsx`'s own central Escape
      // cascade already stops playback (and exits present mode) whenever `playback.active` is
      // true, which covers `picking` too (a `flowId === null` sub-state of `active`, not a
      // separate one). A second listener here used to race it; one owner is enough. The flow
      // picker is the same rule from the other side: it owns its own Escape on a React handler
      // that stops the event dead, so the cascade never sees a press meant for it.
      if (playback.picking) return;
      // ⌘E and ? stay live while presenting, and their dialogs own the arrows and Space: without
      // this the walkthrough stepped on behind the Export sheet. The open flow picker is a
      // `role="menu"`, so this stands the whole bar down while it is up — a stray arrow with
      // focus somewhere else can't step the walkthrough behind it either.
      if (overlayAboveCanvasIsOpen()) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const letter = namedKey(event).toLowerCase();
      // Space on a focused bar button (Previous, Exit…) is that button's click, not "next".
      if (event.key === ' ' && isActivatableTarget(event.target)) return;
      // Arrows and Space on a focused, scrollable callout code block scroll it.
      if (event.target instanceof Element && event.target.closest('[data-callout-scroll]')) return;
      // Shift first, and returning either way: the same axis, a bigger move. Checked ahead of the
      // plain arrows so the modifier can't fall through to stepping, which is what it used to do.
      if (event.shiftKey) {
        if (event.key === 'ArrowRight') {
          event.preventDefault();
          playback.nextFlow();
        } else if (event.key === 'ArrowLeft') {
          event.preventDefault();
          playback.previousFlow();
        } else if (letter === 'f') {
          // Not bare `F`: that is the editor's Flows panel while editing, and full screen here
          // (below; `EditorScreen.tsx` keeps its own bare keys out of a presentation on purpose).
          // With Shift it is the presentation's way to the flows, which is what someone who knows
          // the editor reaches for.
          event.preventDefault();
          // A walk of a diagram with no flows has nothing to pick: an empty menu would take the
          // keys and leave Escape ending the presentation.
          if (playback.flows.length > 0) openPicker(playback.flow?.id ?? null);
        } else if (letter === 'r') {
          // Beside bare `R`, which hands the camera back: the same step, told once more.
          event.preventDefault();
          playback.replayStep();
        }
        return;
      }
      // The arrows on a focused scrubber are the scrubber's own (`isEditableTarget` knows a range
      // input); everything below is for the rest of the screen.
      switch (/^[a-z]$/.test(letter) ? letter : event.key) {
        case 'ArrowRight':
        case ' ':
          event.preventDefault();
          playback.next();
          return;
        case 'ArrowLeft':
          event.preventDefault();
          playback.previous();
          return;
        case 'Home':
          event.preventDefault();
          playback.first();
          return;
        case 'End':
          event.preventDefault();
          playback.last();
          return;
        case 'o':
          event.preventDefault();
          toggleOverview();
          return;
        case 'r':
          event.preventDefault();
          playback.resumeFraming();
          return;
        case 'p':
          event.preventDefault();
          togglePointer();
          return;
        case 'n':
          event.preventDefault();
          toggleNotes();
          return;
        case 'm':
          event.preventDefault();
          cycleFocus();
          return;
        case 'd': {
          // The code the step's connector carries: shown when asked for, never by itself.
          const told = playback.current;
          if (!playback.flow || !told?.edge?.details?.code.trim()) return;
          event.preventDefault();
          const key = stepDetailKey(playback.flow.id, told.step);
          const ui = useUiStore.getState();
          ui.setPresentation({ detail: ui.presentation.detail === key ? null : key });
          return;
        }
        case 'f':
          // Bare `F` is the Flows panel while editing, and free while presenting.
          event.preventDefault();
          toggleScreen();
          return;
        case 'k':
          if (!canKeep) return;
          event.preventDefault();
          keep();
          return;
        default: {
          // A digit jumps straight to that step — the way a chapter number does — when there is one.
          const digit = /^[1-9]$/.test(event.key) ? Number(event.key) : 0;
          if (digit > 0 && digit <= playback.steps.length) {
            event.preventDefault();
            playback.goTo(digit);
          }
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [playback, follower, toggleOverview, togglePointer, toggleNotes, cycleFocus, toggleScreen, canKeep, keep, openPicker]);

  // A presenter's reveal (a chip or badge clicked while presenting — see `presentationReveal`) is
  // scoped to the step it was made on (`revealIn` ignores it elsewhere, from the very first render),
  // and this lets it go too: stepping, starting or stopping a flow, or leaving presentation, so a
  // stale one isn't kept around to match again by coincidence.
  useEffect(() => {
    useUiStore.getState().setPresentationReveal(null);
  }, [playback.step, playback.stage, playback.flow?.id, playback.active, mode]);

  // The note that was showing, kept for as long as its line takes to close: the strip gives its
  // height back over one contextual beat and does not drop it.
  const noteNow = notes && playback.stage === 'step' ? (playback.current?.note ?? null) : null;
  // The controls rest while the presenter talks, and stay up while they are in use: a menu open over
  // them, a note being read, a plain fact being said, or the camera in the presenter's hands (the
  // way back is one of them).
  useChromeRest(playback.active && !follower, pickerOpen || menu !== null || noteNow !== null || framing === 'manual' || playback.unplayed !== null);
  const [closingNote, setClosingNote] = useState<string | null>(null);
  const [noteBefore, setNoteBefore] = useState<string | null>(noteNow);
  if (noteBefore !== noteNow) {
    setNoteBefore(noteNow);
    setClosingNote(noteNow === null ? noteBefore : null);
  }
  useEffect(() => {
    if (closingNote === null) return;
    const timer = window.setTimeout(() => setClosingNote(null), motionMs(CONTEXTUAL_MAX_MS));
    return () => window.clearTimeout(timer);
  }, [closingNote]);
  // A long note scrolls inside its line, and what scrolls must be in a keyboard's reach: it takes a
  // Tab stop only then, so a short note adds none to the bar.
  const noteRef = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const line = noteRef.current;
    if (!line) return;
    line.removeAttribute('tabindex');
    if (noteNow === null) return;
    let live = true;
    // Measured once it has opened: it opens from no height at all.
    void Promise.all((line.getAnimations?.() ?? []).map((animation) => animation.finished.catch(() => undefined))).then(() => {
      if (live && line.isConnected && line.scrollHeight > line.clientHeight + 1) line.tabIndex = 0;
    });
    return () => {
      live = false;
    };
  }, [noteNow]);

  if (!playback.active) return null;
  // Following a presenter (`useFollowPresenter`) lights their step on this canvas, and the step's
  // caption is all of the bar that belongs here: the controls are the presenter's, and the follow
  // pill already says which moment this is and how to let go.
  if (follower) {
    if (!playback.flow || !document || playback.stage !== 'step' || !playback.current) return null;
    const followed = nodeIndex(document.nodes);
    return (
      <StepNarrative
        step={playback.current}
        story={describeStep(playback.current, followed, voice)}
        total={playback.steps.length}
        flow={playback.flow}
        nodes={followed}
        // The follower has no strip to say which step this is.
        counted
      />
    );
  }

  // Before any flow has been chosen, the picker *is* the bar — the same list and the same keys, so
  // the choice made on the way in and the one made mid-presentation are one gesture to learn.
  if (playback.picking) {
    return (
      <div className="dc-explain" role="region" aria-label="Choose a flow">
        <FlowPicker playback={playback} onClose={leave} closeLabel="Exit" closeName="Exit presentation" heading="Present which flow?" />
      </div>
    );
  }

  // Inside a shape a step went into, with no flow of that room to tell: the room as a whole is the
  // moment, and the strip is the way on (back out to the step after) and the way back.
  if (playback.wholeRoom) {
    const where = insideOf ? `Inside ${insideOf}` : 'Inside';
    const notice = playback.unplayed ? unplayedNotice(playback.unplayed) : null;
    const strip = (
      <div key="strip" className="dc-explain" role="region" aria-label="Flow playback" data-receded={idle ? 'true' : undefined} data-stage="room">
        <span className="dc-sr-only" role="status">
          {`${where}: the whole view.${notice ? ` ${notice}.` : ''} Press the right arrow to carry on.`}
        </span>
        <div className="dc-explain-bar" data-note={notice ? 'true' : undefined}>
          {notice && (
            <span className="dc-explain-note" data-kind="notice">
              {notice}
            </span>
          )}
          <span className="dc-explain-flow-pick dc-explain-flow-name" title={where}>
            <span className="dc-explain-flow-title">{where}</span>
          </span>
          <span className="dc-inspector-divider" />
          <Tooltip content={{ title: 'Back out, to the step that came in here', shortcut: '←' }}>
            {(tip) => <Button {...tip} icon="back" variant="quiet" aria-label="Previous step" onClick={playback.previous} />}
          </Tooltip>
          <Tooltip content={{ title: 'Carry on, back outside', shortcut: '→' }}>
            {(tip) => <Button {...tip} icon="forward" variant="quiet" aria-label="Next step" onClick={playback.next} />}
          </Tooltip>
          <span className="dc-explain-count" aria-hidden="true">
            The whole view
          </span>
          <span className="dc-inspector-divider" />
          <Tooltip content={{ title: pointer ? 'Pointer off' : 'Pointer', shortcut: 'P' }}>
            {(tip) => <Button {...tip} icon="pointer" variant="quiet" active={pointer} aria-label="Pointer" onClick={togglePointer} />}
          </Tooltip>
          <Tooltip content={{ title: 'Exit presentation', shortcut: 'Esc' }}>
            {(tip) => (
              <Button {...tip} variant="quiet" aria-label="Exit presentation" onClick={leave}>
                Exit
              </Button>
            )}
          </Tooltip>
        </div>
      </div>
    );
    return <BetweenRooms crossing={crossing} cards={null} strip={strip} />;
  }

  if (!playback.flow || !document) return null;

  const nodes = nodeIndex(document.nodes);
  const { flows, flowIndex, stage } = playback;
  // One flow is just a walkthrough: no position to report and nowhere to skip to, so none of the
  // flow chrome appears at all and the bar stays as small as it was.
  // A walk or a sequence's own telling is not one of the file's flows: there is no "2 of 5" for it.
  const manyFlows = flows.length > 1 && flowIndex >= 0;
  const upcoming = flowIndex >= 0 ? flows[flowIndex + 1] : undefined;
  const total = playback.steps.length;
  // What the step's callout shows (`PresentationCalloutLayer`), folded into the one announcement.
  const spoken = playback.current
    ? resolvePresentationSubject({
        flowId: playback.flow.id,
        steps: playback.steps,
        step: playback.step,
        nodesById: nodes,
        edgesById: edgeIndex(document.edges),
        reveal,
      })
    : null;
  const story = playback.current ? describeStep(playback.current, nodes, voice) : null;
  // The presenter's note for the step, only while they have asked to see their notes; and, for one
  // beat after it goes, the note that was there, closing.
  const note = noteNow ?? closingNote;
  const noteState = noteNow !== null ? 'true' : closingNote !== null ? 'closing' : undefined;
  const hasNotes = playback.steps.some((entry) => entry.note);
  // Stepping on from this step goes inside its shape: `crossingFor`'s own rule, asked of it, so the
  // control never promises a move that will not happen.
  const goesInside = stage === 'step' && stepGoesInside(playback.current, depth) ? displayNameFor(playback.current.enter.node) : null;
  // In the room presenting began in the opening is as far back as it goes; inside a shape a step
  // went into, back from the start is the way out, for a flow of that room (a walk or a sequence
  // told in there is left alone by the walkthrough, and its opening is as far back as it goes).
  const atStart = stage === 'opening' && (playback.depth === 0 || flowIndex < 0);
  const position = manyFlows ? `${playback.flow.title}, flow ${flowIndex + 1} of ${flows.length}. ` : '';
  const announcement =
    stage === 'opening'
      ? `${position}${playback.flow.title}: ${count(total, 'step')}. Press the right arrow to begin.`
      : stage === 'closing'
        ? `${position}End of ${playback.flow.title}.${upcoming ? ` Next flow: ${upcoming.title}.` : ' End of the presentation.'}`
        : `${position}Step ${playback.step} of ${total}: ${story?.headline ?? ''}${story && wayOf(story) ? `, ${wayOf(story)}` : ''}${story?.caption ? `. ${story.caption}` : ''}${spoken ? `. ${describePresentationSubject(spoken)}` : ''}${goesInside ? `. The next step goes inside ${goesInside}` : ''}`;

  // What a presenter reaches for once a talk, kept off the strip: each has its key, and the strip
  // is what stays on screen over the diagram the whole time.
  const more: StoryMenuItem[] = [
    { key: 'pointer', label: pointer ? 'Pointer off' : 'Pointer', hint: 'A soft ring that follows the cursor.', shortcut: 'P', onSelect: togglePointer },
    ...(stage === 'step' ? [{ key: 'again', label: 'Play this step again', shortcut: 'Shift R', onSelect: playback.replayStep }] : []),
    ...(manyFlows
      ? [
          { key: 'previous-flow', label: 'Previous flow', shortcut: 'Shift ←', disabled: flowIndex <= 0, onSelect: playback.previousFlow },
          { key: 'next-flow', label: upcoming ? `Next flow: ${upcoming.title}` : 'Next flow', shortcut: 'Shift →', disabled: !upcoming, onSelect: playback.nextFlow },
        ]
      : []),
    { key: 'shortcuts', label: 'Keyboard shortcuts', shortcut: '?', onSelect: () => useUiStore.getState().setShortcutsOpen(true) },
  ];
  const focus = FOCUS_MODES[playback.staging];

  const strip = (
      <div
        key="strip"
        className="dc-explain"
        role="region"
        aria-label="Flow playback"
        data-receded={idle ? 'true' : undefined}
        data-stage={stage}
      >
        {pickerOpen && (
          <FlowPicker
            playback={playback}
            onClose={closePicker}
            toggleRef={pickToggleRef}
            closeLabel="Close"
            heading="Flows you can present"
          />
        )}
        {menu === 'focus' && (
          <StoryMenu
            heading="Focus"
            items={focusItems(playback.staging, playback.stagingLocked, playback.setStaging)}
            note={playback.stagingLocked ? FOCUS_LOCKED : undefined}
            onClose={closeMenu}
            toggleRef={focusToggleRef}
          />
        )}
        {menu === 'more' && <StoryMenu heading="More" items={more} onClose={closeMenu} toggleRef={moreToggleRef} />}

        {/* The bar changes in place as the presenter steps, which a screen reader wouldn't notice. */}
        <span className="dc-sr-only" role="status">
          {announcement}
        </span>
        <div className="dc-explain-bar" data-note={noteState}>
          {/* In the strip itself, as its secondary text: never a card over the diagram. Not announced
              (the status above is the audience's): it is on screen for the presenter to read. It
              opens upward and closes again over a beat, so the controls under it never move. */}
          {note && (
            <span ref={noteRef} className="dc-explain-note" role="note" aria-label="Your note for this step" aria-hidden={noteNow === null ? true : undefined}>
              {note}
            </span>
          )}
          {playback.derived && flows.length === 0 ? (
            // Nothing else to switch to: the walk's name is a label, not a menu with nothing in it.
            <span className="dc-explain-flow-pick dc-explain-flow-name" title={playback.flow.title}>
              <span className="dc-explain-flow-title">{playback.flow.title}</span>
            </span>
          ) : (
            <button
              ref={pickToggleRef}
              type="button"
              className="dc-explain-flow-pick"
              aria-haspopup="menu"
              aria-expanded={pickerOpen}
              title={playback.flow.title}
              onClick={() => (pickerOpen ? closePicker() : openPicker(playback.flow?.id ?? null))}
            >
              <span className="dc-explain-flow-title">{playback.flow.title}</span>
              {manyFlows && (
                <span className="dc-explain-flow-pos">
                  Flow {flowIndex + 1} of {flows.length}
                </span>
              )}
              <Icon name="down" size={13} />
            </button>
          )}
          {canKeep && (
            <Tooltip content={{ title: 'Keep as a flow', shortcut: 'K', description: 'Saves these steps so you can rename, reorder and present them again.' }}>
              {(tip) => (
                <Button {...tip} icon="plus" variant="quiet" className="dc-explain-keep" onClick={keep}>
                  Keep as a flow
                </Button>
              )}
            </Tooltip>
          )}
          <span className="dc-inspector-divider" />
          <Tooltip content={{ title: 'Previous step', shortcut: '←' }}>
            {(tip) => (
              <Button
                {...tip}
                icon="back"
                variant="quiet"
                aria-label="Previous step"
                disabled={atStart}
                onClick={playback.previous}
              />
            )}
          </Tooltip>
          <Timeline playback={playback} nodes={nodes} voice={voice} />
          {playback.atEnd ? (
            <span className="dc-explain-end">End</span>
          ) : (
            <Tooltip content={{ title: stage === 'opening' ? 'Begin' : goesInside ? `Next step: inside ${goesInside}` : 'Next step', shortcut: '→' }}>
              {(tip) => (
                <Button
                  {...tip}
                  // Where the presenter looks: when the next press goes inside a shape, the control
                  // wears the mark a shape with an inside wears, in place of the chevron.
                  icon={goesInside ? undefined : 'forward'}
                  variant="quiet"
                  className={goesInside ? 'dc-explain-inside' : undefined}
                  aria-label={stage === 'opening' ? 'Begin' : stage === 'closing' ? (upcoming ? `Next flow: ${upcoming.title}` : 'Next step') : goesInside ? `Next step: inside ${goesInside}` : 'Next step'}
                  onClick={playback.next}
                >
                  {goesInside ? <DepthGlyph diagramStyle={diagramStyle} seedId="present-next-inside" /> : undefined}
                </Button>
              )}
            </Tooltip>
          )}
          <span className="dc-explain-count" aria-hidden="true">
            {stage === 'step' ? `Step ${playback.step} / ${total}` : count(total, 'step')}
          </span>
          <span className="dc-inspector-divider" />
          {framing === 'manual' ? (
            <Tooltip content={{ title: 'Re-centre on the step', shortcut: 'R' }}>
              {(tip) => (
                <Button
                  {...tip}
                  icon="overview"
                  variant="quiet"
                  aria-label="Re-centre on the step"
                  className="dc-explain-reframe"
                  onClick={playback.resumeFraming}
                >
                  Re-centre
                </Button>
              )}
            </Tooltip>
          ) : (
            <Tooltip content={{ title: framing === 'overview' ? 'Back to the step' : 'Overview, keeping the step', shortcut: 'O' }}>
              {(tip) => (
                <Button
                  {...tip}
                  icon="overview"
                  variant="quiet"
                  active={framing === 'overview'}
                  aria-label={framing === 'overview' ? 'Back to the step' : 'Overview'}
                  onClick={toggleOverview}
                />
              )}
            </Tooltip>
          )}
          <Tooltip content={{ title: playback.stagingLocked ? FOCUS_LOCKED : 'Focus: how much of the diagram stays in the picture', shortcut: 'M' }}>
            {(tip) => (
              <Button
                {...tip}
                ref={focusToggleRef}
                icon="layers"
                variant="quiet"
                className="dc-explain-focus"
                aria-label={`Focus: ${focus.label}`}
                aria-haspopup="menu"
                aria-expanded={menu === 'focus'}
                onClick={() => toggleMenu('focus')}
              >
                {focus.label}
              </Button>
            )}
          </Tooltip>
          {/* Only where there is one to show: a flow nobody wrote notes for has no use for the control
              (`N` still answers, and says nothing). */}
          {(hasNotes || notes) && (
            <Tooltip content={{ title: notes ? 'Hide your notes' : 'Show your notes', shortcut: 'N', description: NOTES_DESCRIPTION }}>
              {(tip) => (
                <Button {...tip} variant="quiet" active={notes} className="dc-explain-notes" data-label="Notes" onClick={toggleNotes}>
                  Notes
                </Button>
              )}
            </Tooltip>
          )}
          <Tooltip content={{ title: 'More' }}>
            {(tip) => (
              <Button {...tip} ref={moreToggleRef} icon="more" variant="quiet" aria-label="More" aria-haspopup="menu" aria-expanded={menu === 'more'} onClick={() => toggleMenu('more')} />
            )}
          </Tooltip>
          {/* Only where the window can be made the whole screen: a browser that will not, or a page
              framed inside another, shows no control for it. */}
          {canFullscreen && (
            <Tooltip content={{ title: fullscreen ? 'Leave full screen' : 'Full screen', shortcut: 'F' }}>
              {(tip) => (
                <Button
                  {...tip}
                  icon={fullscreen ? 'fullscreenExit' : 'fullscreen'}
                  variant="quiet"
                  active={fullscreen}
                  className="dc-explain-fullscreen"
                  aria-label={fullscreen ? 'Leave full screen' : 'Full screen'}
                  onClick={toggleScreen}
                />
              )}
            </Tooltip>
          )}
          {/* The one way out on screen while a flow is told, named in full for whoever cannot see where it is. */}
          <Tooltip content={{ title: 'Exit presentation', shortcut: 'Esc' }}>
            {(tip) => (
              <Button {...tip} variant="quiet" className="dc-explain-exit" aria-label="Exit presentation" onClick={leave}>
                Exit
              </Button>
            )}
          </Tooltip>
        </div>
      </div>
  );
  return (
    <BetweenRooms
      crossing={crossing}
      strip={strip}
      cards={
        <>
      {stage === 'opening' && (
        <ChapterTitle kind="opening" flow={playback.flow} playback={playback} title={document.metadata.title} nodes={nodes} voice={voice} onKeep={canKeep ? keep : undefined} />
      )}
      {stage === 'closing' && (
        <ChapterTitle kind="closing" flow={playback.flow} playback={playback} title={document.metadata.title} nodes={nodes} voice={voice} onKeep={canKeep ? keep : undefined} />
      )}
      {/* A scene with nothing to say is the picture and nothing else: no card over it. */}
      {stage === 'step' && playback.current && story && !(playback.current.scene && !story.caption) && (
        <StepNarrative step={playback.current} story={story} total={total} flow={playback.flow} nodes={nodes} />
      )}
        </>
      }
    />
  );
}

/**
 * The cards and the strip, with the words waiting for the picture. While a walkthrough is between
 * rooms (`PresentationState.crossing`) no card shows, and the strip is the one that was showing
 * when the move began: its flow, its count, its marks. They change when the room has landed, and
 * the audience is looking at what they are about.
 */
function BetweenRooms({ crossing, cards, strip }: { crossing: boolean; cards: ReactNode; strip: ReactNode }) {
  const held = useHeldWhile(strip, crossing);
  return (
    <>
      <Fragment key="cards">{crossing ? null : cards}</Fragment>
      {held}
    </>
  );
}

/** `value`, or while `hold` is set, what it was when the hold began. */
function useHeldWhile<T>(value: T, hold: boolean): T {
  const [held, setHeld] = useState(value);
  // Kept up to date during render while nothing is held: no effect a frame late.
  if (!hold && held !== value) setHeld(value);
  return hold ? held : value;
}

/**
 * Direct navigation: a chapter mark per step (each a button naming its step), or a scrubber once
 * there are too many to tell apart. The current one is the accent; the ones already told are
 * filled; the rest are outlines — the story's shape at a glance, and a way to jump anywhere in it.
 */
function Timeline({ playback, nodes, voice }: { playback: FlowPlaybackController; nodes: ReadonlyMap<string, DraftNode>; voice: StepVoice }) {
  const { steps, step, stage } = playback;
  if (steps.length === 0) return null;
  const covered = stage === 'closing' ? steps.length : stage === 'opening' ? 0 : step;
  if (steps.length > TIMELINE_TICK_LIMIT) {
    return (
      <input
        className="dc-present-scrubber"
        type="range"
        min={1}
        max={steps.length}
        value={Math.max(1, covered)}
        aria-label="Step"
        aria-valuetext={stage === 'step' ? `Step ${step} of ${steps.length}` : stage === 'opening' ? 'Opening' : 'End'}
        onChange={(event) => playback.goTo(Number(event.target.value))}
      />
    );
  }
  return (
    <ol className="dc-present-timeline" aria-label="Steps">
      {steps.map((entry) => {
        const current = stage === 'step' && entry.step === step;
        return (
          <li key={entry.step}>
            <button
              type="button"
              className="dc-present-tick"
              data-covered={entry.step <= covered ? 'true' : undefined}
              aria-current={current ? 'step' : undefined}
              aria-label={`Step ${entry.step}: ${describeStep(entry, nodes, voice).headline}`}
              title={`${entry.step}. ${describeStep(entry, nodes, voice).headline}`}
              onClick={() => playback.goTo(entry.step)}
            />
          </li>
        );
      })}
    </ol>
  );
}

/**
 * The list of flows worth presenting — the one surface for both "which flow shall I start with?"
 * and "let me jump to the one they just asked about", so the two can't drift apart.
 *
 * It is a `role="menu"`, which is load-bearing beyond semantics: `overlayAboveCanvasIsOpen`
 * already matches one, so while it is up the bar's own arrow keys stand down and a press can't
 * step the walkthrough behind it. It owns Escape on a React handler that stops the event dead,
 * rather than adding a second `window` listener to race `EditorScreen`'s Escape cascade — a bug
 * this file has had before.
 *
 * Titled by what it actually offers: a flow with no steps yet cannot be presented and isn't here,
 * so a document with five flows can legitimately show three rows. Saying "flows you can present"
 * is what makes that read as a fact about them rather than as something missing.
 */

function FlowPicker({
  playback,
  onClose,
  toggleRef,
  closeLabel,
  closeName,
  heading,
}: {
  playback: FlowPlaybackController;
  onClose: () => void;
  /** The control that opens this, which closes it on its own click. */
  toggleRef?: RefObject<HTMLElement | null>;
  closeLabel: string;
  /** What the close control is called by a screen reader, where its word alone would not say. */
  closeName?: string;
  heading: string;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  useFocusReturn(true);

  // Focus lands inside on open — both so the arrow keys below reach it, and because the Escape
  // handler is a React one: with focus left outside, a press would fall through to the editor's
  // cascade and end the presentation instead of closing this. A layout effect, so focus is inside
  // before the picker is first painted: a passive effect runs after paint, and an Escape pressed in
  // that gap — the picker on screen, focus still behind it — ended the walkthrough (seen on WebKit).
  useLayoutEffect(() => {
    const current =
      rootRef.current?.querySelector<HTMLElement>('[aria-checked="true"]') ??
      rootRef.current?.querySelector<HTMLElement>('[role="menuitemradio"]');
    current?.focus();
  }, []);

  // A click anywhere else is an answer too — "not this one, carry on".
  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && rootRef.current?.contains(event.target)) return;
      // …except on the toggle itself: closing here re-rendered it closed before its click, which
      // then opened the picker again, so the title could never close what it opened.
      if (event.target instanceof Node && toggleRef?.current?.contains(event.target)) return;
      onClose();
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    return () => window.removeEventListener('pointerdown', onPointerDown, true);
  }, [onClose, toggleRef]);

  const items = () => Array.from(rootRef.current?.querySelectorAll<HTMLElement>('[role="menuitemradio"]') ?? []);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const consume = () => {
      event.preventDefault();
      event.stopPropagation();
    };
    switch (event.key) {
      case 'Escape':
        consume();
        onClose();
        return;
      case 'ArrowDown':
      case 'ArrowUp': {
        // Consumed even with nowhere to go: an arrow that escaped this would step the walkthrough
        // underneath, which is the opposite of what the presenter just asked for.
        consume();
        const all = items();
        const at = all.indexOf(event.target as HTMLElement);
        all[at + (event.key === 'ArrowDown' ? 1 : -1)]?.focus();
        return;
      }
      case 'Home':
      case 'End': {
        consume();
        const all = items();
        (event.key === 'Home' ? all[0] : all[all.length - 1])?.focus();
        return;
      }
      case 'Tab':
        // A menu is left by choosing or by Escape; Tab out of it left it open behind the focus.
        consume();
        onClose();
        return;
      default:
        // Left/Right are deliberately not handled: they belong to the walkthrough, and a vertical
        // list claiming them would make one key mean two things on the same screen.
        return;
    }
  };

  return (
    <div className="dc-flow-picker" ref={rootRef} role="menu" aria-label={heading} tabIndex={-1} onKeyDown={onKeyDown}>
      <div className="dc-flow-picker-head">
        <span className="dc-flow-picker-title">{heading}</span>
        <Button variant="quiet" aria-label={closeName} onClick={onClose}>
          {closeLabel}
        </Button>
      </div>
      <div className="dc-flow-picker-list">
        {orderedWithVariants(playback.flows).map(({ flow, variant }, index) => {
          const current = flow.id === playback.flow?.id;
          return (
            <button
              key={flow.id}
              type="button"
              role="menuitemradio"
              aria-checked={current}
              // The flow's own name, and only that: the position and step count beside it are
              // orientation for the eye, not part of what this row is called.
              aria-label={flow.title}
              className={variant ? 'dc-flow-picker-item dc-flow-picker-item-variant' : 'dc-flow-picker-item'}
              title={flow.title}
              onClick={() => {
                if (current) onClose();
                else playback.pickFlow(flow.id);
              }}
            >
              <span className="dc-flow-picker-mark" aria-hidden="true">
                {current ? <Icon name="check" size={13} /> : index + 1}
              </span>
              <span className="dc-flow-picker-name">{flow.title}</span>
              <span className="dc-flow-picker-steps">{count(flow.steps.length, 'step')}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

