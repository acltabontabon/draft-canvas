import { memo, type CSSProperties } from 'react';
import type { Signal } from '../../presentation/interaction';

/**
 * Presentation's signal: one stroke that travels the step's connector along its own drawn path,
 * source to target (or back along the reply line in the reply half), once per step transition.
 * Its parent keys it on the transition, so the same connector at a later step plays again, and
 * unmounts it the moment the step moves on, so nothing stale finishes afterwards.
 *
 * Drawn with `pathLength="1"` so one set of keyframes serves a short bend and a long sweep: the
 * dash is the signal, the gap hides everything else. What kind of interaction it is
 * (`data-signal`, from `presentation/interaction.ts`) varies the stroke only while the editor's own
 * presentation is on (`styles/story.css`); everywhere else it is the plain stroke of `canvas.css`.
 * Canvas-only chrome, never exported (`edges/describe.ts` keeps its own pulse for a decorated
 * export).
 */
export const EdgeSignal = memo(function EdgeSignal({
  path,
  color,
  signal,
  via,
  through,
  wait,
  asynchronous,
}: {
  /** The drawn path the stroke travels: the connector's own, or its reply line. */
  path: string;
  color: string;
  signal: Signal | null;
  /** Which end is a Junction, where one is: the end a handoff thins out at. */
  via: 'source' | 'target' | 'both' | null;
  /** The messaging shape an event goes into or comes from, and which way (`stream:deliver`), where there is one. */
  through: string | null;
  /** How many of the step's other connectors land before this one sets off (`waitsOf`): 0 for nearly all. */
  wait: number;
  /** The base sheet's own distinction, kept for a reader's plain signal: a shorter dash. */
  asynchronous: boolean;
}) {
  const [channel, leg] = through ? through.split(':') : [];
  return (
    <g
      className="dc-signal"
      data-signal={signal ?? undefined}
      data-via={via ?? undefined}
      data-channel={channel}
      data-leg={leg}
      data-wait={wait > 0 ? wait : undefined}
      data-async={asynchronous ? 'true' : undefined}
      style={wait > 0 ? ({ '--dc-signal-wait': wait } as CSSProperties) : undefined}
      aria-hidden="true"
    >
      <path className="dc-signal-glow" d={path} pathLength={1} fill="none" pointerEvents="none" stroke={color} strokeLinecap="round" />
      <path className="dc-signal-stroke" d={path} pathLength={1} fill="none" pointerEvents="none" stroke={color} strokeLinecap="round" />
    </g>
  );
});
