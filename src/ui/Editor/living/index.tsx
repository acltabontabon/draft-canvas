import { useReactFlow, useViewportStore as useReactFlowStore } from '@xyflow/react';
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { CAMERA_MS } from '../../../camera/moves';
import { jumpCamera } from '../../../commands/search';
import { navigateToElement } from '../../../commands/depthNavigation';
import type { CommandContext } from '../../../commands/types';
import { samePath, viewOf } from '../../../depth/tree';
import type { ChangeRecord } from '../../../living/contract';
import { inBulk } from '../../../living/review';
import { motionMs } from '../../../lib/motion';
import { useEditorStore } from '../../../store/editorStore';
import { applyRecords, keepAsDrawn, leaveOut, previewRecords, putOffForLater } from '../../../store/living/actions';
import { stepReview, waitingRecords } from '../../../store/living/review';
import { useLivingStore } from '../../../store/livingStore';
import { useUiStore, type LivingShow } from '../../../store/uiStore';
import { Button } from '../../common/Button';
import livingCss from '../../../styles/living.css?inline';

const SHOWS: readonly { show: LivingShow; label: string; title: string }[] = [
  { show: 'existing', label: 'Existing', title: 'The diagram as it is' },
  { show: 'proposed', label: 'Proposed', title: 'What the source reads differently, over the diagram' },
  { show: 'result', label: 'Result', title: 'The diagram as it would be' },
];

/** Where a record is drawn: its subjects' view, or for something new the view of what it joins. */
const pathOf = (record: ChangeRecord): readonly string[] => record.subjects[0]?.path ?? record.anchor?.path ?? [];

/**
 * Reviewing what a connected source reads differently, on the canvas: one change at a time, with
 * what it would do drawn over the diagram, and the person's choices for it. Mounted only while a
 * review is open (`uiStore.livingReview`), with its stylesheet.
 */
export function ReviewSurface({ buildCommandContext }: { buildCommandContext: () => CommandContext }) {
  const review = useUiStore((state) => state.livingReview);
  const readOnly = useUiStore((state) => state.readOnly !== null);
  const bySource = useLivingStore((state) => state.bySource);
  const all = useMemo(() => waitingRecords(bySource), [bySource]);
  const index = review ? all.findIndex((entry) => entry.record.id === review.recordId) : -1;
  const entry = index === -1 ? undefined : all[index];
  const record = entry?.record;
  const revision = useEditorStore((state) => state.revision);
  const { setViewport } = useReactFlow();
  const viewWidth = useReactFlowStore((state) => state.width);
  const viewHeight = useReactFlowStore((state) => state.height);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const lastIndex = useRef(0);
  /** The change the camera was last brought to: see the framing below. */
  const framedFor = useRef<string | null>(null);
  const bar = useRef<HTMLDivElement>(null);
  const focused = useRef(false);
  if (index !== -1) lastIndex.current = index;

  // The record that was reviewed went (applied, kept, put off): the one now in its place.
  useEffect(() => {
    if (review && !record && !busy) stepReview(0, { sourceId: review.sourceId, recordId: review.recordId, index: lastIndex.current });
  }, [review, record, busy]);

  // What it would do, worked out on the diagram as it is, and the camera on it: the person asked.
  useEffect(() => {
    if (!entry || !record) return;
    let live = true;
    void (async () => {
      const path = pathOf(record);
      const editor = useEditorStore.getState();
      if (!samePath(editor.path, path)) {
        const subject = record.subjects[0] ?? record.anchor;
        if (subject) await navigateToElement(subject, buildCommandContext);
      }
      const preview = await previewRecords(entry.sourceId, [record.id]);
      if (!live) return;
      const view = preview.after ? viewOf(preview.after, path) : null;
      const before = viewOf(preview.before, path);
      const renames = (record.fields ?? []).filter((field) => field.field === 'name').flatMap((field) => record.subjects.filter((subject) => subject.kind === 'node').map((subject) => ({ id: subject.id, before: field.before ?? '', after: field.after ?? '' })));
      useUiStore.getState().setLivingPreview(
        view ? { recordId: record.id, path, nodes: view.nodes, edges: view.edges, revision: preview.revision, renames, uncertain: record.certainty === 'potential' } : null,
      );
      // Framed on what it is about: what it adds, and what it changes or no longer finds.
      const ids = new Set([...record.subjects.map((subject) => subject.id), ...(record.anchor ? [record.anchor.id] : [])]);
      const known = new Set((before?.nodes ?? []).map((node) => node.id));
      const shapes = [...(view?.nodes ?? []).filter((node) => ids.has(node.id) || !known.has(node.id)), ...(before?.nodes ?? []).filter((node) => ids.has(node.id))];
      const edgesOf = [...(view?.edges ?? []), ...(before?.edges ?? [])].filter((edge) => ids.has(edge.id));
      const ends = new Set(edgesOf.flatMap((edge) => [edge.source, edge.target]));
      const framed = [...shapes, ...(before?.nodes ?? []).filter((node) => ends.has(node.id))];
      // The camera comes to a change once, when the person arrives at it. The diagram changing under
      // the same change (Apply writes before the change is gone from the list, and an undo while
      // reviewing) works the preview out again and leaves the view alone: framed a second time on
      // what Apply had just added, the view slid sideways by about a shape's width as review closed.
      const arrival = `${record.id}:${record.fingerprint}`;
      if (framed.length > 0 && framedFor.current !== arrival) {
        framedFor.current = arrival;
        const bounds = framed.reduce(
          (box, node) => ({ x: Math.min(box.x, node.x), y: Math.min(box.y, node.y), right: Math.max(box.right, node.x + node.width), bottom: Math.max(box.bottom, node.y + node.height) }),
          { x: Infinity, y: Infinity, right: -Infinity, bottom: -Infinity },
        );
        const viewport = jumpCamera({ x: bounds.x, y: bounds.y, width: bounds.right - bounds.x, height: bounds.bottom - bounds.y }, { width: viewWidth, height: Math.max(200, viewHeight - 96) });
        if (viewport) void setViewport(viewport, { duration: motionMs(CAMERA_MS.seek) });
      }
    })();
    return () => {
      live = false;
    };
    // Worked out again when the record or the diagram changes, never on a camera move.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [record?.id, record?.fingerprint, revision, entry?.sourceId]);

  // Review is where the person is now: focus comes to the bar once, so the keyboard is in it and
  // what was focused to open it (the chip, with its tooltip) lets go.
  useEffect(() => {
    if (focused.current || !bar.current) return;
    focused.current = true;
    bar.current.focus({ preventScroll: true });
  });

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && !event.defaultPrevented) useUiStore.getState().setLivingReview(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  if (!review) return null;
  if (!entry || !record) return <style data-dc-living="">{livingCss}</style>;

  const act = async (run: () => Promise<{ done: boolean; refused?: string; repaired?: readonly unknown[] }>, done: string): Promise<void> => {
    setBusy(true);
    setSaid(null);
    const outcome = await run();
    setBusy(false);
    if (!outcome.done) {
      setSaid(outcome.refused ?? 'Nothing was changed.');
      return;
    }
    const moved = outcome.repaired?.length ?? 0;
    useUiStore.getState().notify(moved > 0 ? `${done} ${moved === 1 ? 'One reference moved with it.' : `${moved} references moved with it.`}` : done, 'info');
  };
  const isNew = record.kind === 'part-new' || record.kind === 'link-new';
  const question = record.kind === 'reference-unresolved' || record.kind === 'evidence-unavailable';
  const alike = all.filter((other) => other.sourceId === entry.sourceId && inBulk(other.record) && other.record.kind === record.kind);
  const setShow = (show: LivingShow) => useUiStore.getState().setLivingReview({ ...review, show });

  return (
    <Fragment>
      <style data-dc-living="">{livingCss}</style>
      <div ref={bar} tabIndex={-1} className="dc-tidy-bar dc-living-bar" role="region" aria-label="Review changes from source" data-certainty={record.certainty}>
        <span className="dc-living-step">
          <button type="button" className="dc-living-arrow" aria-label="Previous change" disabled={all.length < 2} onClick={() => stepReview(-1)}>
            ‹
          </button>
          <span className="dc-living-count" aria-live="polite">
            {index + 1} of {all.length}
          </span>
          <button type="button" className="dc-living-arrow" aria-label="Next change" disabled={all.length < 2} onClick={() => stepReview(1)}>
            ›
          </button>
        </span>
        <span className="dc-tidy-bar-text dc-living-says" role="status">
          {record.certainty === 'potential' && (
            <span className="dc-living-maybe" title="Read from a pairing or a reader that changed: look at it on its own">
              ?
            </span>
          )}
          {/* The bar keeps one width; a sentence it cuts short is read whole on hover and by a screen reader. */}
          <span className="dc-tidy-bar-summary" title={said ?? record.says}>
            {said ?? record.says}
          </span>
        </span>
        <span className="dc-living-shows" role="group" aria-label="Show">
          {SHOWS.map((option) => (
            <button key={option.show} type="button" className="dc-living-show" aria-pressed={review.show === option.show} title={option.title} onClick={() => setShow(option.show)}>
              {option.label}
            </button>
          ))}
        </span>
        <span className="dc-tidy-bar-actions">
          <Button variant="quiet" title="Not counted on this device until it reads differently" disabled={busy} onClick={() => void act(() => putOffForLater(entry.sourceId, record.id), 'Put off for later.')}>
            Later
          </Button>
          {!readOnly && isNew && (
            <Button variant="quiet" title="Leave it out of this diagram: it is not offered again" disabled={busy} onClick={() => void act(() => leaveOut(entry.sourceId, record.id), 'Left out of this diagram.')}>
              Not relevant here
            </Button>
          )}
          {!readOnly && !isNew && !question && (
            <Button variant="quiet" title="Keep the drawing as it is: this is not offered again" disabled={busy} onClick={() => void act(() => keepAsDrawn(entry.sourceId, record.id), 'Kept as drawn.')}>
              Keep as drawn
            </Button>
          )}
          {!readOnly && question && (
            <Button variant="quiet" title="Open the Sources panel at what this cites" onClick={() => useUiStore.getState().setSourcesPanelOpen(true)}>
              Review evidence
            </Button>
          )}
          {!readOnly && !question && alike.length > 1 && inBulk(record) && (
            <Button variant="ghost" title="Apply every change like this one, as one undo step" disabled={busy} onClick={() => void act(() => applyRecords(entry.sourceId, alike.map((other) => other.record.id)), `Applied ${alike.length} changes.`)}>
              Apply {alike.length}
            </Button>
          )}
          {!readOnly && !question && (
            <Button variant="solid" title="Apply this change as one undo step" disabled={busy} onClick={() => void act(() => applyRecords(entry.sourceId, [record.id]), 'Applied.')}>
              Apply
            </Button>
          )}
          <button type="button" className="dc-living-close" aria-label="Close review (Esc)" onClick={() => useUiStore.getState().setLivingReview(null)}>
            ×
          </button>
        </span>
      </div>
    </Fragment>
  );
}

