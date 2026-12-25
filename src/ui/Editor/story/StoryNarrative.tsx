import { outageIn } from '../../../store/outage';
import { displayNameFor } from '../../../document/factory';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useReactFlowStoreApi, useViewportStore } from '@xyflow/react';
import type { DraftFlow, DraftNode } from '../../../document/types';
import { crossedBoundaries } from '../../../presentation/composition';
import { technologiesOf } from '../../../presentation/interaction';
import { chipsFor, parallelOf, stepDetailKey } from '../../../presentation/stepChips';
import { drawnAsProposed } from '../../../store/proposed';
import { routeOf, wayOf, type StepStory, type StepVoice } from '../../../presentation/flowChrome';
import { narrativeFootprint, narrativeScale, PRESENTATION_INSETS } from '../../../presentation/insets';
import { regionFor } from '../../../presentation/narrativePlacement';
import type { FlowPlaybackController, FlowPlaybackStep } from '../../../presentation/useFlowPlayback';
import { useEditorStore } from '../../../store/editorStore';
import { useUiStore } from '../../../store/uiStore';
import { Button } from '../../common/Button';
import { Icon } from '../../common/Icon';
import { ReadOnlyCode } from '../../../canvas/AttachmentPresentation';

/**
 * The words of a presentation: a chapter's title while a flow opens and closes, and a step's words
 * while it is told. Type on the picture, not a panel beside it (`styles/presentation.css`).
 *
 * They say each thing once. Which step this is, and of how many, is the control strip's to say, so
 * a step's words do not repeat it; the strip names the flow, so they do not repeat that either.
 * What is left is the story: who to whom, what the step says, and the connector's own meaning.
 */

/** How large the words are set for the window they are shown in, as the style the surface reads. */
function useNarrativeScale(): CSSProperties {
  const width = useViewportStore((state) => state.width);
  const height = useViewportStore((state) => state.height);
  const scale = narrativeScale({ width, height });
  return useMemo(() => ({ '--dc-narrative-scale': scale }) as CSSProperties, [scale]);
}

/**
 * A step's words: who to whom, what the step says, and the chips that carry the connector's
 * meaning, in the part of the picture the step leaves clear (`presentation.narrative`), and moved
 * out of the way again if the presenter pans the interaction under them.
 *
 * `counted` is for someone following a presenter, whose bar is these words alone: with no strip to
 * say which step this is, the words say it.
 */
export function StepNarrative({
  step,
  story,
  total,
  flow,
  nodes,
  counted = false,
}: {
  step: FlowPlaybackStep;
  story: StepStory;
  total: number;
  flow: DraftFlow;
  nodes: ReadonlyMap<string, DraftNode>;
  counted?: boolean;
}) {
  const region = useUiStore((state) => state.presentation.narrative);
  const scale = useNarrativeScale();
  const captionRef = useRef<HTMLDivElement>(null);
  const restoreCaptionFocus = useRef(false);
  const setCaptionRef = useCallback((caption: HTMLDivElement | null) => {
    if (!caption) {
      const previous = captionRef.current;
      restoreCaptionFocus.current = !!previous && previous.contains(document.activeElement);
    }
    captionRef.current = caption;
  }, []);
  const [scrollable, setScrollable] = useState(false);
  useLayoutEffect(() => {
    const caption = captionRef.current;
    if (!caption) return;
    if (restoreCaptionFocus.current) {
      caption.focus({ preventScroll: true });
      restoreCaptionFocus.current = false;
    }
    caption.scrollTop = 0;
    const measure = () => setScrollable(caption.scrollHeight > caption.clientHeight + 1);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(caption);
    return () => observer.disconnect();
  }, [step.step, story.caption, story.from, story.to, story.headline, flow.id, flow.title, region]);
  useNarrativeFollowsCamera(step.scene);
  const crossed = useMemo(
    () => (step.edge ? crossedBoundaries(nodes, step.edge.source, step.edge.target) : []),
    [nodes, step.edge],
  );
  const proposed = useEditorStore((state) => !!step.edge && drawnAsProposed(state, step.edge.id));
  const chips = chipsFor(step.edge, parallelOf(step.edges, nodes), crossed, {
    proposed,
    technologies: step.edge ? technologiesOf(nodes.get(step.edge.source), nodes.get(step.edge.target)) : [],
    ...(step.down ? { down: step.down.map((node) => displayNameFor(node)) } : {}),
  });
  // A step that takes something down is told in the outage's own sentence, under the author's:
  // what the drawing says follows, read the way a walk reads it and worded by it.
  const outage = useEditorStore((state) => (step.down ? (outageIn(state)?.headline ?? null) : null));
  const way = wayOf(story);
  // The code the step's connector carries, shown when asked for and only for this step.
  const detail = step.edge?.details?.code.trim() ? step.edge.details : undefined;
  const detailKey = stepDetailKey(flow.id, step.step);
  const detailOpen = useUiStore((state) => !!detail && state.presentation.detail === detailKey);
  const base = useEditorStore((state) => (flow.variantOf ? state.document.flows.find((f) => f.id === flow.variantOf) : undefined));
  return (
    <div
      // A browser's pending keyboard scroll belongs to one step. Replacing its scroll surface
      // prevents that motion reaching the next explanation, while the ref carries focus forward.
      key={`${flow.id}:${step.step}`}
      className="dc-present-caption nowheel nopan"
      ref={setCaptionRef}
      data-region={region}
      data-detail={detailOpen ? 'open' : undefined}
      style={scale}
      role="region"
      aria-label="Step details"
      tabIndex={0}
      onKeyDown={(event) => {
        if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)) event.stopPropagation();
      }}
    >
      {scrollable && (
        <button
          type="button"
          className="dc-present-read-more"
          aria-label="Read full step details"
          title="Read full step details"
          onClick={() => captionRef.current?.focus()}
        >
          <Icon name="down" size={12} />
        </button>
      )}
      {(counted || base) && (
        <span className="dc-present-eyebrow">
          {counted ? `Step ${step.step} of ${total}` : null}
          {counted && base ? ' · ' : null}
          {base ? `Variant of ${base.title}` : null}
        </span>
      )}
      <span className="dc-present-headline">
        {story.from && story.to ? (
          <>
            <span className="dc-present-name">{story.from}</span>
            <span className="dc-present-arrow">→</span>
            <span className="dc-present-name">{story.to}</span>
          </>
        ) : step.scene ? null : (
          <span className="dc-present-name">{story.headline}</span>
        )}
      </span>
      {/* A Junction on the way is said as the way, under the two shapes the line really joins. */}
      {way && <span className="dc-present-way">{way}</span>}
      {story.caption && <span className="dc-present-text">{story.caption}</span>}
      {outage && <span className="dc-present-text dc-present-outage">{outage}</span>}
      {chips.length > 0 && (
        <span className="dc-present-chips">
          {chips.map((chip) => (
            <span key={chip.key} className="dc-present-chip" data-tone={chip.tone}>
              {chip.text}
            </span>
          ))}
        </span>
      )}
      {detail && (
        <>
          <button
            type="button"
            className="dc-present-detail-toggle"
            aria-expanded={detailOpen}
            title={detailOpen ? 'Hide detail (D)' : 'Show detail (D)'}
            onClick={() => useUiStore.getState().setPresentation({ detail: detailOpen ? null : detailKey })}
          >
            <Icon name="down" size={10} />
            {detailOpen ? 'Hide detail' : 'Show detail'}
          </button>
          {detailOpen && (
            // Focusable so its own overflow can be read with the keyboard (`data-callout-scroll`:
            // the arrows scroll it and do not step the walkthrough).
            <div className="dc-present-detail" data-callout-scroll="" tabIndex={0} role="group" aria-label="Detail attached to this connector">
              <ReadOnlyCode language={detail.language} code={detail.code} />
            </div>
          )}
        </>
      )}
    </div>
  );
}

/**
 * Keeps the words off the interaction while the presenter moves the camera by hand. Guided moves
 * choose the place as they frame; a manual pan can slide the interaction under the words, so the
 * camera is watched: a store subscription, no React render per frame, and a write only when the
 * place actually changes. The place held is kept while it still reads (`narrativePlacement.ts`),
 * so a small pan moves nothing.
 */
function useNarrativeFollowsCamera(scene: boolean) {
  const storeApi = useReactFlowStoreApi().viewportStore;
  const viewWidth = useViewportStore((state) => state.width);
  const viewHeight = useViewportStore((state) => state.height);
  useEffect(() => {
    let frame = 0;
    const place = () => {
      frame = 0;
      const ui = useUiStore.getState();
      const { framing, told, narrative } = ui.presentation;
      if (framing !== 'manual' || !told) return;
      const [x, y, zoom] = storeApi.getState().transform;
      const view = { width: viewWidth, height: viewHeight };
      const region = regionFor(told, { x, y, zoom }, view, PRESENTATION_INSETS, narrativeFootprint(view, scene), narrative);
      if (region !== narrative) ui.setPresentation({ narrative: region });
    };
    const unsubscribe = storeApi.subscribe((state, previous) => {
      if (state.transform === previous.transform) return;
      if (!frame) frame = requestAnimationFrame(place);
    });
    return () => {
      unsubscribe();
      if (frame) cancelAnimationFrame(frame);
    };
  }, [scene, storeApi, viewHeight, viewWidth]);
}

/**
 * A chapter's title: the opening and the closing, in a band under the picture while the whole flow
 * is on screen. The opening says what is about to be told — the flow's title and the shapes its
 * path passes through, read from the flow itself; the closing says it has been, and offers to tell
 * it again or go on to the next.
 */
export function ChapterTitle({
  kind,
  flow,
  playback,
  title,
  nodes,
  voice,
  onKeep,
}: {
  kind: 'opening' | 'closing';
  flow: DraftFlow;
  playback: FlowPlaybackController;
  /** The diagram's own title: which architecture this chapter is of. */
  title: string;
  nodes: ReadonlyMap<string, DraftNode>;
  voice: StepVoice;
  /** Present while the flow is a walk the file can take — see `FlowBar`'s `keep`. */
  onKeep?: () => void;
}) {
  const scale = useNarrativeScale();
  const route = useMemo(() => routeOf(playback.steps, nodes, voice), [playback.steps, nodes, voice]);
  const upcoming = playback.flowIndex >= 0 ? playback.flows[playback.flowIndex + 1] : undefined;
  const base = useEditorStore((state) => (flow.variantOf ? state.document.flows.find((f) => f.id === flow.variantOf) : undefined));
  return (
    <div className="dc-present-card" data-kind={kind} style={scale} role={kind === 'closing' ? 'group' : undefined} aria-label={kind === 'closing' ? 'End of flow' : undefined}>
      <div className="dc-present-card-lead">
        <span className="dc-present-eyebrow">{kind === 'opening' ? title : playback.derived ? 'End of the walk' : 'End of flow'}</span>
        <span className="dc-present-title">{flow.title}</span>
        {base && <span className="dc-present-text">A variant of {base.title}</span>}
        {/* Says what this is, once, where the presenter is still reading: an order nobody chose. */}
        {playback.derived && kind === 'opening' && <span className="dc-present-text">Following the arrows. Click a connector to tell it next.</span>}
      </div>
      <div className="dc-present-card-rest">
        {/* A flow that builds its picture up says nothing at its opening of what is about to appear:
            the canvas is nearly empty, and the names would give the story away before it is told. */}
        {route.length > 0 && !(kind === 'opening' && flow.buildUp) && (
          <span className="dc-present-route" aria-hidden={kind === 'closing' ? true : undefined}>
            {route.map(({ name, joined }, index) => (
              <span key={`${name}:${index}`} className="dc-present-route-stop">
                {/* An arrow only where a step goes from the one to the other. */}
                {index > 0 && (joined ? <span className="dc-present-arrow">→</span> : <span>·</span>)}
                {name}
              </span>
            ))}
          </span>
        )}
        {kind === 'opening' ? (
          <span className="dc-present-meta">
            <span className="dc-present-hint">
              <kbd>→</kbd> to begin
            </span>
          </span>
        ) : (
          <span className="dc-present-actions">
            <Button variant="ghost" icon="undo" onClick={playback.replay}>
              Replay
            </Button>
            {onKeep && (
              <Button variant="solid" icon="plus" onClick={onKeep}>
                Keep as a flow
              </Button>
            )}
            {upcoming && (
              <Button variant="solid" icon="flowNext" onClick={playback.nextFlow}>
                <span className="dc-present-next">Next: {upcoming.title}</span>
              </Button>
            )}
          </span>
        )}
      </div>
    </div>
  );
}
