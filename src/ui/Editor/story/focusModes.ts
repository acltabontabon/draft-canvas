import { STAGINGS, type Staging } from '../../../presentation/scene';
import type { StoryMenuItem } from './StoryMenu';

/**
 * The presenter's choice of how much of the diagram a flow is told against, as it is worded on
 * screen. The code calls it staging (`presentation/scene.ts`); a presenter calls it Focus. Each
 * line says what will be on screen, never what is better: which one suits a room is theirs to say.
 */
export const FOCUS_MODES: Record<Staging, { label: string; hint: string }> = {
  spotlight: { label: 'Spotlight', hint: 'The whole diagram, with the step lit and the rest quiet.' },
  isolation: { label: 'Isolation', hint: 'Only the shapes this flow passes through, while a step is told.' },
  unfold: { label: 'Unfold', hint: 'Each part of the flow arrives as it is told.' },
};

/** Said in place of a choice when the flow's author made it: the flow is told the way it was written. */
export const FOCUS_LOCKED = 'This flow builds its picture up, so it is told that way.';

/** The mode after `staging`, round and round: what one key steps through. */
export function nextFocus(staging: Staging): Staging {
  return STAGINGS[(STAGINGS.indexOf(staging) + 1) % STAGINGS.length]!;
}

/** The Focus menu's choices, the one in use checked; none can be chosen while the author's holds. */
export function focusItems(staging: Staging, locked: boolean, choose: (staging: Staging) => void): StoryMenuItem[] {
  return STAGINGS.map((each) => ({
    key: each,
    label: FOCUS_MODES[each].label,
    hint: FOCUS_MODES[each].hint,
    checked: each === staging,
    disabled: locked && each !== staging,
    onSelect: () => choose(each),
  }));
}
