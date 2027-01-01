import { memo } from 'react';

/**
 * A small, deliberate icon set. Every glyph is a stroked 24-unit path so the
 * toolbar reads as one family rather than a grab-bag of pictograms.
 */
const PATHS = {
  back: 'M15 19l-7-7 7-7',
  reply: 'M10 5l-6 6 6 6 M4 11h9a6 6 0 0 1 6 6v2',
  swap: 'M4 8h16l-4-4 M20 16H4l4 4',
  arrowLeft: 'M19 12H5 M11 6l-6 6 6 6',
  forward: 'M9 5l7 7-7 7',
  up: 'M5 15l7-7 7 7',
  down: 'M19 9l-7 7-7-7',
  undo: 'M9 14L4 9l5-5 M4 9h11a5 5 0 0 1 0 10h-4',
  // A clock turning back: Canvas Evolution's timeline. Not `undo`, which is this session's steps.
  timeline: 'M3.5 12a8.5 8.5 0 1 0 2.5-6 M3.5 4.5V9H8 M12 7.5V12l3 2',
  branch: 'M6 4v16 M6 14a6 6 0 0 0 6-6V7 M12 7a2 2 0 1 0 0-4 2 2 0 0 0 0 4z M6 20a2 2 0 1 0 0-4',
  redo: 'M15 14l5-5-5-5 M20 9H9a5 5 0 0 0 0 10h4',
  present: 'M4 5h16v10H4z M9 20l3-5 3 5',
  export: 'M12 4v11 M8 11l4 4 4-4 M4 19h16',
  trash: 'M4 7h16 M9 7V4h6v3 M6 7l1 13h10l1-13',
  copy: 'M9 9h10v11H9z M5 15V4h10',
  plus: 'M12 5v14 M5 12h14',
  close: 'M6 6l12 12 M18 6L6 18',
  keyboard: 'M3 7h18v10H3z M7 11h.01 M11 11h.01 M15 11h.01 M8 14h8',
  lock: 'M6 11h12v9H6z M9 11V8a3 3 0 0 1 6 0v3',
  // The same padlock with its shackle swung open: a position lock that is off.
  unlock: 'M6 11h12v9H6z M9 11V8a3 3 0 0 1 5.7-1.3',
  // A custom relay: two stacked server units, each with its light.
  relay: 'M5 4h14a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z M5 14h14a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-4a1 1 0 0 1 1-1z M8 7h.01 M8 17h.01',
  play: 'M7 4l12 8-12 8z',
  pause: 'M8 5v14 M16 5v14',
  layers: 'M12 3l9 5-9 5-9-5z M3 12l9 5 9-5 M3 16l9 5 9-5',
  file: 'M6 3h8l4 4v14H6z M14 3v4h4',
  // A page with a picture set into its text: a diagram where documentation is read.
  docs: 'M6 3h12v18H6z M9 7h6 M9 10.5h6v4H9z M9 18h4',
  upload: 'M12 20V9 M8 13l4-4 4 4 M4 5h16',
  alignLeft: 'M4 6h16 M4 12h10 M4 18h13',
  alignCenter: 'M4 6h16 M7 12h10 M5.5 18h13',
  alignRight: 'M4 6h16 M10 12h10 M7 18h13',
  more: 'M6 12h.01 M12 12h.01 M18 12h.01',
  // The window, out to the screen's corners and back. Arrows, because the four corners alone are
  // already Overview's (`overview`): that one is about the camera, this one about the window.
  fullscreen: 'M14 4h6v6 M20 4l-7 7 M10 20H4v-6 M4 20l7-7',
  fullscreenExit: 'M19 11h-6V5 M13 11l7-7 M5 13h6v6 M11 13l-7 7',
  // A label on a string: what something is declared to be.
  tag: 'M4 4h7l9 9-7 7-9-9z M8 8h.01',
  // A Text element's format bar.
  listBullet: 'M9.5 6H20 M9.5 12H20 M9.5 18H20 M4.5 6h.01 M4.5 12h.01 M4.5 18h.01',
  listNumber: 'M10 6h10 M10 12h10 M10 18h10 M4 4.5l1.5-1v5 M3.8 13.5c0-1.8 3-1.8 3 0 0 1-3 2-3 3.5h3',
  listTask: 'M3.5 4.5h4v4h-4z M3.5 14.5h4v4h-4z M11 6.5h9 M11 16.5h9 M4.5 16.6l1.2 1.1 2.3-2.5',
  quote: 'M5 5v14 M10 8h10 M10 12h10 M10 16h6',
  codeBlock: 'M3.5 4.5h17v15h-17z M8.5 10l-2 2 2 2 M15.5 10l2 2-2 2 M12.8 9.5l-1.6 5',
  table: 'M3.5 5h17v14h-17z M3.5 10h17 M3.5 14.5h17 M10 5v14',
  link: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1 M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
  rule: 'M4 12h16 M4 6.5h.01 M4 17.5h.01 M20 6.5h.01 M20 17.5h.01',
  highlight: 'M14.5 4.5l5 5-8 8-5 0 0-5z M4 20h16',
  check: 'M5 13l4 4L19 7',
  pencil: 'M4 20h4L20 8l-4-4L4 16z',
  info: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z M12 11v6 M12 7.5h.01',
  github:
    'M9 19c-4.3 1.4-4.3-2.5-6-3m12 5v-3.5c0-1 .1-1.4-.5-2 2.8-.3 5.5-1.4 5.5-6a4.6 4.6 0 0 0-1.3-3.2 4.2 4.2 0 0 0-.1-3.2s-1.1-.3-3.5 1.3a12.3 12.3 0 0 0-6.2 0C6.5 2.8 5.4 3.1 5.4 3.1a4.2 4.2 0 0 0-.1 3.2A4.6 4.6 0 0 0 4 9.5c0 4.6 2.7 5.7 5.5 6-.6.6-.6 1.2-.5 2V21',
  linkedin: 'M16 8a6 6 0 0 1 6 6v7h-4v-7a2 2 0 0 0-2-2 2 2 0 0 0-2 2v7h-4v-7a6 6 0 0 1 6-6z M2 9h4v12H2z M4 2a2 2 0 1 1 0 4 2 2 0 0 1 0-4z',
  globe:
    'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z M2 12h20 M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z',
  mail: 'M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z M22 6l-10 7L2 6',
  help: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z M9.6 9.4a2.5 2.5 0 1 1 3.3 2.4c-.6.2-.9.7-.9 1.3v.4 M12 16.8h.01',
  folder: 'M3 6h6l2 2h10v11H3z',
  // The folder, with an arrow carrying something into it: "Move to Project…".
  move: 'M3 6h6l2 2h10v11H3z M8 13.5h7 M12.5 11l2.5 2.5-2.5 2.5',
  search: 'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16z M21 21l-4.35-4.35',
  image: 'M4 4h16v16H4z M8 10a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z M4 16l5-5 4 4 3-3 4 4',
  code: 'M9 6l-6 6 6 6 M15 6l6 6-6 6',
  // Chevron-into-a-bar, the universal "skip to the previous/next thing". Deliberately *not* the
  // plain `back`/`forward` chevrons the presentation's step controls use: in Presentation Mode the
  // two pairs sit on the same bar, and the bar is what tells a presenter mid-sentence whether they
  // are about to move one step or leave this flow for another one.
  flowPrevious: 'M16 5l-7 7 7 7 M6 5v14',
  flowNext: 'M8 5l7 7-7 7 M18 5v14',
  // A stepped route with an arrowhead — the same orthogonal elbow the canvas draws connectors
  // with, so the glyph is the product's own vocabulary rather than a generic "path" pictogram.
  flow: 'M4 7h4a3 3 0 0 1 3 3v4a3 3 0 0 0 3 3h4 M15 14l3 3-3 3',
  sliders: 'M4 7h9 M17 7h3 M15 5v4 M4 17h3 M11 17h9 M9 15v4',
  // A painter's palette: how a diagram is drawn, as opposed to what the canvas does.
  palette: 'M12 4a8 8 0 1 0 0 16c1.2 0 2-.8 2-1.8 0-.5-.2-.9-.5-1.3-.3-.4-.5-.8-.5-1.3 0-1 .8-1.8 1.8-1.8H17a3 3 0 0 0 3-3c0-3.8-3.6-6.8-8-6.8z M8 12h.01 M10 8.5h.01 M14.5 8.5h.01',
  // Two shapes and the connector an agent drew between them — the product's own vocabulary again.
  // Collaboration: two people, the second a step behind — someone you're working with.
  people: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z M3 20a6 6 0 0 1 12 0 M15.5 4.3a3.5 3.5 0 0 1 0 6.4 M17.5 14.2A6 6 0 0 1 21 20',
  agent: 'M3 4h7v6H3z M14 14h7v6h-7z M6.5 10v3a2 2 0 0 0 2 2H14 M17.5 4.5v2 M16.5 5.5h2',
  refresh: 'M20 11a8 8 0 0 0-14.3-4.9 M4 4v4h4 M4 13a8 8 0 0 0 14.3 4.9 M20 20v-4h-4',
  alert: 'M12 3l9.5 17h-19z M12 10v4.5 M12 17.5h.01',
  // A boundary drawn closed, and opened again; shapes put in one, and taken out of it.
  collapse: 'M8 4l4 4 4-4 M8 20l4-4 4 4 M4 12h16',
  expand: 'M8 8l4-4 4 4 M8 16l4 4 4-4 M4 12h16',
  group: 'M4 4h16v16H4z M8.5 8.5h7v7h-7z',
  ungroup: 'M4 4h9v9H4z M16 11h4v9h-9v-4',
  external: 'M14 4h6v6 M20 4l-9 9 M18 14v6H4V6h6',
  // Presentation's Overview: four corner marks — the register marks a room's sheet already uses —
  // around the whole picture, rather than a generic "expand" arrow pair.
  overview: 'M4 9V4h5 M15 4h5v5 M20 15v5h-5 M9 20H4v-5',
  // The Library's own: its sidebar and how it is shown, the places in it, and the order of a list.
  sidebar: 'M4 5h16v14H4z M9.5 5v14',
  grid: 'M4 4h7v7H4z M13 4h7v7h-7z M4 13h7v7H4z M13 13h7v7h-7z',
  rows: 'M4 6h16 M4 12h16 M4 18h16',
  pin: 'M9 4h6l-1 6 3 3H7l3-3z M12 13v7',
  archive: 'M4 5h16v4H4z M6 9v10h12V9 M10 13h4',
  sort: 'M7 5v14 M4 16l3 3 3-3 M17 19V5 M14 8l3-3 3 3',
  // Presentation's pointer: a ring with a point at its centre.
  pointer: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z M12 12h.01',
  // Arranging a multi-selection: a guide line and the two shapes lined up against it, or the
  // outer pair a middle shape is spaced between. Unlike `alignLeft` and friends (text alignment).
  shapesLeft: 'M4 3v18 M8 6h11v4H8z M8 14h7v4H8z',
  shapesCenterX: 'M12 3v18 M6 6h12v4H6z M8 14h8v4H8z',
  shapesRight: 'M20 3v18 M5 6h11v4H5z M9 14h7v4H9z',
  shapesTop: 'M3 4h18 M6 8h4v11H6z M14 8h4v7h-4z',
  shapesCenterY: 'M3 12h18 M6 6h4v12H6z M14 8h4v8h-4z',
  shapesBottom: 'M3 20h18 M6 5h4v11H6z M14 9h4v7h-4z',
  distributeX: 'M3 4v16 M21 4v16 M10 7h4v10h-4z',
  distributeY: 'M4 3h16 M4 21h16 M7 10h10v4H7z',
} as const;

export type IconName = keyof typeof PATHS;

interface IconProps {
  name: IconName;
  size?: number;
  className?: string;
}

export const Icon = memo(function Icon({ name, size = 16, className }: IconProps) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      // Lets a caller tune one glyph optically without a wrapper class — see the toolbar's
      // utility sizing, where `search` and `more` need a nudge the others don't.
      data-icon={name}
    >
      <path d={PATHS[name]} />
    </svg>
  );
});
