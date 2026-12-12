/**
 * How long things take to move, by what the move is for.
 *
 * One vocabulary, so a move is chosen by name and two moves that mean the same thing take the same
 * time. The numbers were written five times (presentation framing, stepping into a shape, Junction
 * travel, following a presenter, and bare literals at the call sites) and had drifted apart only by
 * accident. `styles/tokens.css` names the same tiers for what CSS animates.
 *
 * Milliseconds, before the viewer's reduced-motion preference is applied (`lib/motion.ts`). Nothing
 * here bounces: every curve starts at 0, ends at 1 and stays between them.
 */

/** Feedback: the immediate answer to an edit (a press, a hover, a toggle). Never longer than this. */
export const FEEDBACK_MS = 120;

/** Contextual: something arriving beside what was touched, a popover or a bar. Between these two. */
export const CONTEXTUAL_MIN_MS = 160;
export const CONTEXTUAL_MAX_MS = 220;

/** The camera moving within one view because the app was asked to show something. */
export const CAMERA_MS = {
  /** A slide the least distance that brings something into view, at the same zoom: Fit, a jump, a step just off screen. */
  nudge: 320,
  /** A recomposition: the camera cuts to a new frame, because a slide would be a chase. */
  cut: 440,
  /** Pulling back to the whole of something, a flow's opening and closing. Settles slowest. */
  overview: 520,
  /** The same moment framed again because the view changed size. Quick: nothing new is being shown. */
  resize: 240,
  /** One step of zoom about the middle of the view, from a key, a command or a button. As quick as a popover. */
  zoom: 160,
  /** Bringing into view something just chosen from a list, at the zoom the person is working at. */
  reveal: 200,
  /**
   * A follower's camera keeping up with a presenter's. One length whatever the distance: updates
   * arrive about ten a second, and each glide has to outlast the gap to the next so that they chain.
   * Scaled by distance like a glide, a small move ran out at 180 and a late update left the camera
   * standing between two of them.
   */
  follow: 220,
  /** The shared reader's own fit, and its going to what an attachment is on: a small pane, short moves. */
  reader: 240,
  /** The diagram fitted again beside a panel that has just docked next to it. */
  dock: 360,
  /** Going to something pointed at elsewhere in this view: a collaborator, the far end of a connector, a change, what an outage reaches. */
  seek: 420,
} as const;

/**
 * The shortest move there is: the camera set at once, as a move. React Flow starts no transition
 * for nought, and only a transition replaces one still in flight, so a camera that must stop where
 * it is told is sent there in one millisecond.
 */
export const JUMP_MS = 1;

/** Glide: a straight pan at one zoom to somewhere within about a screen. Grows with the distance. */
export const GLIDE_MIN_MS = 180;
export const GLIDE_MAX_MS = 300;
/** A glide this many screens long takes the longest a glide takes. */
const GLIDE_FULL_SCREENS = 0.9;

/** Flight: one continuous zoom out, across and back in, to somewhere far. Grows with the path's length. */
export const FLIGHT_MIN_MS = 300;
export const FLIGHT_MAX_MS = 850;

/** Scope: entering a shape's inside or leaving it. One length, flown or not. */
export const SCOPE_MS = 640;
/**
 * Not a move: the longest a room change is waited for before it is ended where it lands. A flight
 * waits for its pictures and for every shape to be measured before it moves, which on a slow
 * machine takes a while; one that never reports its end must not leave the old room's picture
 * over the canvas, or a walkthrough with no words.
 */
export const SCOPE_HANG_MS = 4000;

/**
 * Choreography: motion that tells something over more than one beat, a step's request and then its
 * reply. Presentation only, and each timing lives with the picture it plays over
 * (`presentation/responsePhase.ts`, `styles/presentation.css`); this is how long one beat holds.
 */
export const CHOREOGRAPHY_BEAT_MS = 1300;

/**
 * Choreography: a step's signal, the one stroke that travels the connector being told, once. It
 * says which way and nothing about how long the call takes: one length whatever the connector's.
 * Where it lands answers as it arrives, `SIGNAL_ARRIVE_AT` of the way through, for `ARRIVAL_MS`.
 * `styles/canvas.css` plays them, as `--dc-signal-ms` and `--dc-arrival-ms`.
 */
export const SIGNAL_MS = 760;
export const SIGNAL_ARRIVE_AT = 0.82;
export const ARRIVAL_MS = 520;
/**
 * Choreography: how long what has landed on a queue, a topic or a stream is left there before a
 * connector of the same step that takes it from there sets off (`presentation/interaction.ts`'s
 * `waitsOf`). Long enough to see it arrive and the shape answer; it says nothing of how long
 * anything is held. `styles/canvas.css` names it `--dc-signal-hold-ms`.
 */
export const SIGNAL_HOLD_MS = 260;

/**
 * Choreography: a connector coming into a picture that is built up as it is told
 * (`DraftFlow.buildUp`) draws itself once, from the shape it leaves to the shape it arrives at,
 * and is then told like any other. One length, so the draw says "this is here now" and nothing
 * about how long the call takes or how far it goes: it must never read as traffic or as timing. A
 * very short connector is given a little less and a very long one a little more, so neither snaps
 * nor races, and that is all its length changes.
 */
export const DRAW_IN_MS = 420;
const DRAW_IN_LEAST_MS = 360;
const DRAW_IN_MOST_MS = 480;
/** The length (in the diagram's own units) a connector between two neighbouring shapes usually has. */
const DRAW_IN_USUAL_LENGTH = 240;

/**
 * Choreography: the order a built-up step arrives in. A connector must not point at nothing, so
 * what it leaves from comes first (when that is new too), then the line, and what it arrives at
 * as the line reaches it. One thing at a time, and all of it inside `REVEAL_MOST_MS`.
 */
/** The head start a connector's source gets before the line begins: one contextual beat. */
export const REVEAL_SOURCE_MS = CONTEXTUAL_MIN_MS;
/** How far along its draw a connector is when what it points at begins to appear. */
export const REVEAL_TARGET_AT = 0.7;
/** The longest a step's reveal takes, start to finish; what was waiting on it stops waiting then. */
export const REVEAL_MOST_MS = 700;

/** How long a connector of `length` takes to draw itself in: `DRAW_IN_MS`, within a sixth either way. */
export function drawInMs(length: number): number {
  if (!(length > 0)) return DRAW_IN_MS;
  // Grows with the square root of the length, so four times the distance is not four times the wait.
  const scaled = DRAW_IN_MS * Math.sqrt(length / DRAW_IN_USUAL_LENGTH);
  return Math.round(Math.min(DRAW_IN_MOST_MS, Math.max(DRAW_IN_LEAST_MS, scaled)));
}

/** Soft landing, quick start: a short pan should feel answered at once. */
export const easeOut = (t: number): number => 1 - (1 - t) ** 3;
/** Soft at both ends: a flight that starts hard reads as a lurch. */
export const easeInOut = (t: number): number => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
/** Under way at once, as a press of a key asks, and settling slowly into the room: half an ease out,
 *  half an ease in and out. A plain ease in and out sat still for the first frames, and read as lag. */
export const scopeEase = (t: number): number => 0.5 * easeInOut(t) + 0.5 * easeOut(t);

/** How long a glide across `screens` of the view takes. */
export function glideMs(screens: number): number {
  return Math.round(Math.min(GLIDE_MAX_MS, GLIDE_MIN_MS + (GLIDE_MAX_MS - GLIDE_MIN_MS) * (screens / GLIDE_FULL_SCREENS)));
}

/**
 * How long a flight along a path of `length` takes (van Wijk and Nuij's unit: roughly screens
 * crossed, a zoom change counted as distance too). Stops growing early: the tenth jump of the
 * morning should not cost what the first did.
 */
export function flightMs(length: number): number {
  return Math.round(Math.min(FLIGHT_MAX_MS, Math.max(FLIGHT_MIN_MS, 200 + 130 * length)));
}
