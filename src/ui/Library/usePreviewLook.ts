import { useMemo } from 'react';
import { sha256Hex } from '../../lib/sha256';
import type { PreviewLook } from '../../library/preview';
import { deviceStyle, useStyleStore } from '../../store/styleStore';
import { usePersonality } from '../../theme/usePersonality';
import { useTheme } from '../../theme/useTheme';

/**
 * How previews are drawn on this device right now, and a key that changes exactly when that does:
 * the light or dark theme, this device's style (for diagrams with none of their own) and its
 * drawing hand. A kept preview drawn another way is drawn again.
 */
export function usePreviewLook(): { look: PreviewLook; key: string } {
  const { name: theme } = useTheme();
  const { preset } = usePersonality();
  const profiles = useStyleStore((state) => state.profiles);
  const activeId = useStyleStore((state) => state.activeId);
  return useMemo(() => {
    const style = deviceStyle();
    const look: PreviewLook = { theme, deviceStyle: style, preset };
    return { look, key: `${theme}.${preset}.${sha256Hex(JSON.stringify(style)).slice(0, 16)}` };
    // `profiles` and `activeId` are what `deviceStyle()` reads.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [theme, preset, profiles, activeId]);
}
