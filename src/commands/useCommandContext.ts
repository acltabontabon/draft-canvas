import { useCallback } from 'react';
import { useReactFlow, useViewportStore } from '@xyflow/react';
import type { Preset } from '../lib/presets';
import type { DraftNode } from '../document/types';
import type { FlowPlaybackController } from '../presentation/useFlowPlayback';
import { flowFitViewNodes, hasSomethingToFit, useEditorStore } from '../store/editorStore';
import { useUiStore } from '../store/uiStore';
import type { CommandContext } from './types';
import { headingTo, settle } from '../canvas/liveCamera';
import { JUMP_MS } from '../camera/moves';
import { motionMs } from '../lib/motion';

export interface UseCommandContextParams {
  createAt: (preset: Preset, position: { x: number; y: number }, autoEdit?: boolean) => DraftNode | null;
  createAtPointer: (preset: Preset) => DraftNode | null;
  playback: FlowPlaybackController;
  onPresent: (flowId?: string, sequenceNodeId?: string) => void;
}

/**
 * Assembles a `CommandContext` from live hooks — extracted from `CommandPalette.tsx`'s original
 * private `buildContext` closure so a second surface (the right-click context menu) can build the
 * exact same context without hand-copying it a second time. Returns a stable callback, not the
 * context itself: every call reads fresh store state via `getState()`, so a command always acts on
 * whatever is true the instant it runs, not whatever was true when the menu opened.
 */
export function useCommandContext({ createAt, createAtPointer, playback, onPresent }: UseCommandContextParams): () => CommandContext {
  const { fitView, zoomIn, zoomOut, zoomTo, screenToFlowPosition, setViewport, getViewport } = useReactFlow();
  // Selected separately, as `useFlowPlayback` does: an object literal from a store selector is a
  // new identity every time and would re-render forever.
  const viewWidth = useViewportStore((state) => state.width);
  const viewHeight = useViewportStore((state) => state.height);
  return useCallback(
    (): CommandContext => {
      const editor = useEditorStore.getState();
      return {
        editor,
        ui: useUiStore.getState(),
        camera: {
          // Every command's camera move honours reduced motion here, once, rather than per command.
          // A fit or a zoom ends where React Flow works out, which nothing here knows: whatever move
          // was under way is no longer where the camera is going (`canvas/liveCamera.ts`).
          fitView: (options) => {
            if (!hasSomethingToFit(editor)) return Promise.resolve(false);
            settle();
            return fitView({ ...calm(options), nodes: options?.nodes ?? flowFitViewNodes(editor) });
          },
          zoomIn: (options) => {
            settle();
            return zoomIn(calm(options));
          },
          zoomOut: (options) => {
            settle();
            return zoomOut(calm(options));
          },
          zoomTo: (zoomLevel, options) => {
            settle();
            return zoomTo(zoomLevel, calm(options));
          },
          screenToFlowPosition,
          // A move to a camera that is known is where the camera is from now, for anything that
          // records it before it lands.
          setViewport: (viewport, options) => {
            const calmed = calm(options);
            headingTo(viewport, calmed?.duration ?? 0);
            return setViewport(viewport, calmed);
          },
          // Where the camera really is: a jump is never persisted (`persistViewport` hears only
          // gestures), so the store's own viewport can be a move or two behind.
          getViewport,
          viewWidth,
          viewHeight,
        },
        playback,
        createAt,
        createAtPointer,
        onPresent,
      };
    },
    [
      createAt,
      createAtPointer,
      fitView,
      getViewport,
      onPresent,
      playback,
      screenToFlowPosition,
      setViewport,
      viewHeight,
      viewWidth,
      zoomIn,
      zoomOut,
      zoomTo,
    ],
  );
}

/**
 * A camera move's options with its duration dropped to an instant jump under reduced motion.
 *
 * One millisecond, not zero, where a move was asked for: React Flow starts no transition for a
 * zero duration, and only a transition replaces one still in flight — the previous move would carry
 * on over the jump (the same reason `useFollowPresenter` never passes zero).
 */
function calm<T extends { duration?: number }>(options: T | undefined): T | undefined {
  if (options?.duration === undefined) return options;
  return { ...options, duration: options.duration > 0 ? Math.max(JUMP_MS, motionMs(options.duration)) : 0 };
}
