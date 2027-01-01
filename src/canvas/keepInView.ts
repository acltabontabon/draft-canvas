import { useReactFlow } from '@xyflow/react';
import { useEffect } from 'react';
import { CAMERA_MS } from '../camera/moves';
import { inside, leastSlide, onScreen, usableArea } from '../camera/view';
import { drawnLookup } from '../document/folding';
import type { Bounds } from '../document/geometry';
import type { DraftViewport } from '../document/types';
import { motionMs } from '../lib/motion';
import { useEditorStore } from '../store/editorStore';
import { useUiStore } from '../store/uiStore';
import { editorInsets, TOOLBAR_FALLBACK } from './canvasFrame';
import { cameraNow, headingTo } from './liveCamera';

type SetViewport = (viewport: DraftViewport, options?: { duration?: number }) => Promise<boolean>;

/**
 * Slides the view the least distance that shows a shape whole, at the zoom the person is working at.
 * Nothing moves for one that is on screen already, however near an edge it was put.
 */
export function slideIntoView(box: Bounds, setViewport: SetViewport): void {
  const standing = cameraNow();
  if (!standing || standing.view.width === 0 || standing.view.height === 0) return;
  const { camera, view } = standing;
  const insets = editorInsets(useUiStore.getState().flowPanelOpen);
  const seen = usableArea(view, { ...insets, top: TOOLBAR_FALLBACK, left: 0, bottom: 0, right: useUiStore.getState().flowPanelOpen ? insets.right : 0 });
  const at = onScreen(box, camera);
  if (inside(at, seen, 0)) return;
  const { dx, dy } = leastSlide(at, usableArea(view, insets), 0);
  if (dx === 0 && dy === 0) return;
  const to = { x: camera.x + dx, y: camera.y + dy, zoom: camera.zoom };
  const duration = motionMs(CAMERA_MS.nudge);
  headingTo(to, duration);
  void setViewport(to, { duration });
}

/**
 * The words going into a Note or a Text stay on screen as its box grows under them. Near the foot of
 * the window the next line was typed out of sight, and the browser's own scrolling to it is undone by
 * the canvas. A box taller than the room there is shows its end, where the typing is; typed into
 * further up, it is left where it stands.
 */
function followTyping(box: Bounds, setViewport: SetViewport): void {
  const standing = cameraNow();
  if (!standing || standing.view.width === 0) return;
  const room = usableArea(standing.view, editorInsets(useUiStore.getState().flowPanelOpen)).height / standing.camera.zoom;
  if (box.height <= room) return slideIntoView(box, setViewport);
  const field = window.document.activeElement;
  if (!(field instanceof HTMLTextAreaElement) || field.selectionEnd !== field.value.length) return;
  slideIntoView({ ...box, y: box.y + box.height - room, height: room }, setViewport);
}

/**
 * A shape is on screen while it is being named, and when it has just been taken from a suggestion.
 * Its field opens for whatever put the shape there: a key, the palette, Connect. Those put a new shape
 * beside another one, and beside a shape near the edge of the window is out of sight, so the name was
 * typed into a field nobody could see, or a suggestion taken seemed to have drawn a line to nowhere.
 */
export function useNamedInView(): void {
  const { setViewport } = useReactFlow();
  useEffect(
    () =>
      useUiStore.subscribe((ui, before) => {
        const grown = ui.grownBox !== before.grownBox ? ui.grownBox : null;
        if (grown) {
          const typedInto = useEditorStore.getState().document.nodes.find((entry) => entry.id === grown.id);
          if (typedInto) followTyping({ ...typedInto, height: Math.max(typedInto.height, grown.height) }, setViewport);
        }
        const named = ui.editRequestId !== before.editRequestId ? ui.editRequestId : null;
        const added = ui.settleNodeIds !== before.settleNodeIds ? ui.settleNodeIds : [];
        if (!named && added.length === 0) return;
        const { document, selection } = useEditorStore.getState();
        // A suggestion can be more than one shape: the one it leaves in hand is where drawing goes on.
        const id = named ?? added.find((entry) => selection.nodes.includes(entry)) ?? added[added.length - 1];
        // Inside a collapsed boundary, what can be seen of it is the card.
        const node = id === undefined ? undefined : drawnLookup(document.nodes).get(id);
        if (node) slideIntoView(node, setViewport);
      }),
    [setViewport],
  );
}
