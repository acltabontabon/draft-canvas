import type { CSSProperties } from 'react';
import { accentOf } from '../render/theme/tokens';
import { useUiStore } from '../store/uiStore';
import { useThemeValue } from '../theme/useTheme';
import { ViewportLayer } from './ViewportLayer';

/**
 * The part of the room a flow's step shows, outlined where it is (`uiStore.framePreview`): what
 * `Add this view` took, and what a scene or a pinned step will present. Canvas chrome in the
 * viewport's own layer, so it pans and zooms with the diagram. Never selected, never exported.
 */
export function FramePreview() {
  const preview = useUiStore((state) => state.framePreview);
  const theme = useThemeValue();
  if (!preview) return null;
  const { frame, accent, flash } = preview;
  return (
    <ViewportLayer>
      <div
        className="dc-frame-preview"
        data-flash={flash ? 'true' : undefined}
        aria-hidden="true"
        style={
          {
            transform: `translate(${frame.x}px, ${frame.y}px)`,
            width: frame.width,
            height: frame.height,
            '--dc-frame-accent': accent ? accentOf(theme, accent).chip : undefined,
          } as CSSProperties
        }
      />
    </ViewportLayer>
  );
}
