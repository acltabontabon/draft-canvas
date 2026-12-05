/**
 * The room presentation chrome takes from the view, and the footprints of the cards it shows.
 * Apart from the hook that frames with them (`useFlowPlayback.ts`), so a walkthrough that changes
 * rooms can work out where it will land (`commands/presentation.ts`) without loading React.
 */
import type { Insets, View } from '../camera/view';

/**
 * The room presentation chrome takes from the view, in screen pixels — the exit control above,
 * the control strip and a caption row below, a margin either side — so a framed interaction never
 * lands under any of it. `PresentationCallout` keeps off the same chrome by measuring it; the
 * camera is decided before that chrome has necessarily laid out, so it reserves the room up front.
 */
export const PRESENTATION_INSETS: Insets = { top: 64, right: 40, bottom: 128, left: 40 };
export const READER_INSETS: Insets = { top: 32, right: 32, bottom: 32, left: 32 };
/** The step caption's footprint the corner choice keeps clear (`.dc-present-caption`). The card is
 *  sized to its content, so this is an ordinary step's: a headline over two lines, a caption of a
 *  line or two and a row of chips. At 132 it was the card's height cap too, and cut its chips off. */
export const CAPTION_SIZE: View = { width: 360, height: 224 };
/** A scene's caption: its words and nothing else, with no connector to carry chips. What a step's
 *  own `frame` is fitted clear of (`fitFrame`). */
export const SCENE_CAPTION_SIZE: View = { width: 360, height: 132 };
/**
 * How much larger than on a desk the words of a presentation are set, for the window they are
 * shown in. Type set for a laptop is unreadable from the back of a room when the same window is on
 * a wall: it grows with the window from the size it was designed at, as the establishing view's own
 * limit does (`framing.ts`), and stops at half as large again, where a caption starts to be a poster.
 */
export function narrativeScale(view: View): number {
  if (!(view.width > 0) || !(view.height > 0)) return 1;
  return Math.min(NARRATIVE_SCALE_MOST, Math.max(1, Math.min(view.width / NARRATIVE_REFERENCE.width, view.height / NARRATIVE_REFERENCE.height)));
}
const NARRATIVE_REFERENCE: View = { width: 1440, height: 900 };
const NARRATIVE_SCALE_MOST = 1.5;

/**
 * The room a step's words take, for choosing where they go (`narrativePlacement.ts`): an ordinary
 * step's, a headline over a caption of a line or two and a row of chips, at the scale this window
 * sets them at. A scene's words are its caption alone.
 */
export function narrativeFootprint(view: View, scene = false): View {
  const scale = narrativeScale(view);
  const base = scene ? SCENE_CAPTION_SIZE : CAPTION_SIZE;
  return { width: Math.round(base.width * scale), height: Math.round(base.height * scale) };
}

/** The band a chapter's title takes under the picture (`.dc-present-card`), at life size. */
const TITLE_BAND = 84;

/**
 * The room an opening or closing leaves for its title: a band underneath, the same either side, so
 * the diagram is in the middle of the window whatever its width. A wide window used to give the
 * title a card in a column down the left instead, 500px of it, and the diagram was composed in what
 * was left: a third of the screen stood empty beside a picture pushed off centre. The band is as
 * tall as the title is set (`narrativeScale`), and no taller.
 */
export function establishInsets(view: View): Insets {
  return { ...PRESENTATION_INSETS, bottom: PRESENTATION_INSETS.bottom + Math.round(TITLE_BAND * narrativeScale(view)) };
}
