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
/** The opening and closing card's footprint (`.dc-present-card`): its column, or its row. */
const CARD_COLUMN = 500;
const CARD_ROW = 200;
/** Wide enough for the card to take a column beside the diagram, like a plate's caption; narrower
 *  views give it a row underneath instead. */
const CARD_COLUMN_MIN_VIEW = 1100;

/** The room an overview leaves for its card — it sits bottom-left, so the diagram is composed to
 *  its right on a wide view and above it on a narrow one, never underneath it. */
export function overviewInsets(view: View): Insets {
  return view.width >= CARD_COLUMN_MIN_VIEW
    ? { ...PRESENTATION_INSETS, left: CARD_COLUMN }
    : { ...PRESENTATION_INSETS, bottom: PRESENTATION_INSETS.bottom + CARD_ROW };
}
