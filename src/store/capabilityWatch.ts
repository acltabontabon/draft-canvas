/**
 * Measures the window and tells `uiStore.workspace` whether the editor fits in it
 * (`capability/policy.ts` decides; this only measures and waits).
 *
 * What is measured is the window's own layout box, the one boundary that does not move when the
 * app's chrome does: measuring the canvas would let the answer change the thing measured. Fractions
 * are kept (a zoomed browser reports them), and the visual viewport is not used: pinching in to
 * read a label is not a smaller workspace.
 *
 * It only reports. Whether and when what is on screen follows is `commands/experience.ts`.
 */
import { evaluateWorkspace, type WorkspaceMeasure } from '../capability/policy';
import { isEditableTarget } from '../lib/isEditableTarget';
import { coarsePointer, coarsePointerQuery } from '../lib/pointer';
import { useUiStore } from './uiStore';

/**
 * How long a size must hold before it is believed. A window being dragged, a phone turning and a
 * browser's bars sliding report a run of sizes; the experience changes once, for where they stop.
 */
export const SETTLE_MS = 200;

/** The window as the policy reads it, or `null` where there is none to measure. */
export function measureWorkspace(): WorkspaceMeasure | null {
  if (typeof document === 'undefined') return null;
  const box = document.documentElement.getBoundingClientRect();
  return { width: box.width, height: box.height, coarse: coarsePointer() };
}

/**
 * Starts watching. The first measure is taken here, before this returns, so the caller
 * (`main.tsx`) has the answer before anything is rendered. Returns the function that stops it.
 */
export function installCapabilityWatch(read: () => WorkspaceMeasure | null = measureWorkspace): () => void {
  if (typeof window === 'undefined') return () => {};
  let timer: ReturnType<typeof setTimeout> | null = null;
  /** The size last believed. A keyboard is told from a real resize by comparing with it. */
  let believed: WorkspaceMeasure | null = null;
  /** A shrink put aside because a field was being typed in: looked at again when the field is left. */
  let held = false;

  const apply = () => {
    timer = null;
    const measure = read();
    if (!measure) return;
    // An on-screen keyboard takes height and nothing else, while a field has the caret. Where a
    // browser reports that as a shorter window, it is not a smaller workspace: the editor must not
    // be taken away because someone began to type in it. Looked at again when the field is left.
    const typing = isEditableTarget(document.activeElement);
    if (typing && believed && measure.width === believed.width && measure.coarse === believed.coarse && measure.height < believed.height) {
      held = true;
      return;
    }
    held = false;
    believed = measure;
    const ui = useUiStore.getState();
    ui.setWorkspace(evaluateWorkspace(measure, ui.workspace));
  };
  const schedule = () => {
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(apply, SETTLE_MS);
  };
  const left = () => {
    if (held) schedule();
  };

  // The first look has no earlier answer to remember: the minimum itself decides.
  const first = read();
  if (first) {
    believed = first;
    useUiStore.getState().setWorkspace(evaluateWorkspace(first));
  }

  window.addEventListener('resize', schedule);
  window.addEventListener('focusout', left);
  const query = coarsePointerQuery();
  query?.addEventListener('change', schedule);
  return () => {
    if (timer !== null) clearTimeout(timer);
    window.removeEventListener('resize', schedule);
    window.removeEventListener('focusout', left);
    query?.removeEventListener('change', schedule);
  };
}
