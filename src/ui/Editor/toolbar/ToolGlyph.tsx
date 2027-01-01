import type { ReactElement } from 'react';

/**
 * Each tool's picture: the shape itself in miniature, not a pictogram for it. A Data Store is a small
 * cylinder because that is what lands on the canvas; a Queue is a small tube, a Boundary a dashed
 * frame. There is no icon vocabulary to learn — the toolbar shows the diagram's own shapes.
 *
 * One 20×20 grid, drawn in the current colour, so a glyph takes the button's state (muted, hovered,
 * in hand) like text would.
 */
export function ToolGlyph({ id }: { id: string }) {
  return (
    <svg className="dc-tool-glyph" viewBox="0 0 20 20" width="18" height="18" aria-hidden="true" focusable="false">
      {GLYPHS[id] ?? GLYPHS.service}
    </svg>
  );
}

const GLYPHS: Record<string, ReactElement> = {
  select: <path d="M5.5 3.5 5.5 15.5 8.7 12.6 11 17 12.9 16.1 10.7 11.7 15 11.4Z" />,
  // The Pencil: a pencil, and the line it has just drawn.
  pencil: (
    <>
      <path d="M5.2 13.6 6 10.4 12.6 3.8a1.7 1.7 0 0 1 2.4 2.4L8.4 12.8Z" />
      <path d="M11.3 5.1l2.4 2.4" />
      <path d="M3 17.2c1.6-1 3-1 4.4-.1s2.9.9 4.4 0" />
    </>
  ),
  highlighter: (
    <>
      <path d="M6.3 12.9 12.9 6.3a1.7 1.7 0 0 1 2.4 0l.4.4a1.7 1.7 0 0 1 0 2.4l-6.6 6.6Z" />
      <path d="M6.3 12.9 4.4 16.4h3.2l1.5-.7" />
      <path d="M11 17.6h6.5" strokeWidth="2.6" opacity="0.5" />
    </>
  ),
  eraser: (
    <>
      <path d="M3.9 12.4 10.9 5.4a1.5 1.5 0 0 1 2.1 0l3.2 3.2a1.5 1.5 0 0 1 0 2.1l-5.8 5.8H7.6Z" />
      <path d="M7.4 8.9l5.3 5.3" />
      <path d="M11.4 16.5h5.8" />
    </>
  ),
  // An arrow as the canvas draws one: out of a shape's edge, round a corner, into another's.
  arrow: (
    <>
      <path d="M3.5 14.5h4.6a2 2 0 0 0 2-2V8.2a2 2 0 0 1 2-2h4" />
      <path d="M13.4 3.4 16.4 6.2l-3 2.8" />
    </>
  ),
  text: (
    <>
      <path d="M4.5 5.5V4h11v1.5" />
      <path d="M10 4v12M7.5 16h5" />
    </>
  ),
  // A note: a sheet with its corner turned.
  note: (
    <>
      <path d="M4 3.5h12v9L12 16.5H4Z" />
      <path d="M12 16.5v-4h4" />
      <path d="M7 7.5h6M7 10.5h3.5" />
    </>
  ),
  code: (
    <>
      <path d="M7 6 3.5 10 7 14M13 6l3.5 4-3.5 4" />
      <path d="M11 4.5 9 15.5" />
    </>
  ),
  // A boundary: a dashed frame with its name on the edge.
  boundary: (
    <>
      <rect x="3" y="4.5" width="14" height="11.5" rx="2" strokeDasharray="2.2 2" />
      <path d="M5.5 4.5h4" strokeWidth="2.6" />
    </>
  ),
  // A service: the canvas's box with its heavier top edge.
  service: (
    <>
      <rect x="3" y="5" width="14" height="10.5" rx="2" />
      <path d="M3.6 5.9h12.8" strokeWidth="2.4" />
      <path d="M6.5 10.5h7" />
    </>
  ),
  database: (
    <>
      <path d="M4.5 5.5c0-2.6 11-2.6 11 0v9c0 2.6-11 2.6-11 0Z" />
      <path d="M4.5 5.5c0 2.6 11 2.6 11 0" />
    </>
  ),
  // A queue: a tube on its side, messages lined up inside, waiting their turn.
  queue: (
    <>
      <path d="M4.5 6.5h11c1 0 1.8 1.6 1.8 3.5s-.8 3.5-1.8 3.5h-11c-1 0-1.8-1.6-1.8-3.5s.8-3.5 1.8-3.5Z" />
      <path d="M15.5 6.5c-1 0-1.8 1.6-1.8 3.5s.8 3.5 1.8 3.5" />
      <path d="M6 8.6v2.8M8.4 8.6v2.8M10.8 8.6v2.8" />
    </>
  ),
  actor: (
    <>
      <circle cx="10" cy="6.5" r="3" />
      <path d="M4 17c0-3.9 2.7-6 6-6s6 2.1 6 6" />
    </>
  ),
  // A junction: the small round point connectors meet at.
  ellipse: (
    <>
      <circle cx="10" cy="10" r="3.2" />
      <path d="M2.5 10h4.3M13.2 10h4.3M10 2.5v4.3" />
    </>
  ),
  // A sequence: two participants, their lifelines, a call across and the reply back.
  sequence: (
    <>
      <rect x="2.8" y="3.2" width="5.4" height="3.2" rx="0.9" />
      <rect x="11.8" y="3.2" width="5.4" height="3.2" rx="0.9" />
      <path d="M5.5 6.4V17M14.5 6.4V17" strokeDasharray="1.5 1.7" />
      <path d="M5.5 9.8h8.6M12.2 8.2l2 1.6-2 1.6" />
      <path d="M14.5 14.2H6.2" strokeDasharray="1.8 1.5" />
    </>
  ),
  // A load balancer: one address, three instances it spreads requests across.
  'load-balancer': (
    <>
      <circle cx="4.6" cy="10" r="2.1" />
      <path d="M6.7 10h5.8M6.7 10c3 0 2.6-5 5.8-5M6.7 10c3 0 2.6 5 5.8 5" />
      <rect x="13" y="3.4" width="3.6" height="3.2" rx="0.8" />
      <rect x="13" y="8.4" width="3.6" height="3.2" rx="0.8" />
      <rect x="13" y="13.4" width="3.6" height="3.2" rx="0.8" />
    </>
  ),
  // A proxy: two plates with a gap, one connection ending at the first and another leaving the second.
  proxy: (
    <>
      <rect x="6.6" y="3.5" width="2.8" height="13" rx="1.3" />
      <rect x="10.6" y="3.5" width="2.8" height="13" rx="1.3" />
      <path d="M2.6 10h3M14.4 10h3" />
      <circle cx="2.6" cy="10" r="0.9" fill="currentColor" />
      <circle cx="17.4" cy="10" r="0.9" fill="currentColor" />
    </>
  ),
  // A database proxy: three connections in, joined into the one it holds open.
  'database-proxy': (
    <>
      <rect x="7" y="3.2" width="10.4" height="13.6" rx="2.6" />
      <path d="M2.8 5.8h4.8c3 0 2.4 4.2 5.2 4.2M2.8 14.2h4.8c3 0 2.4-4.2 5.2-4.2M2.8 10h10" />
      <path d="M12.8 10h2.4" strokeWidth="2.2" />
    </>
  ),
  // A gateway: a gate, and three different destinations behind it. No arrow of its own leading in:
  // on the canvas a caller's connector ends at the gate, and a drawn one beside it read as two.
  gateway: (
    <>
      <rect x="2.6" y="3.2" width="3" height="13.6" rx="1" />
      <path d="M5.6 5.3h6.2M5.6 10h6.2M5.6 14.7h6.2" />
      <rect x="13" y="3.3" width="4" height="4" rx="0.9" />
      <circle cx="15" cy="10" r="2" />
      <path d="M15 12.7 17.1 16.6H12.9Z" />
    </>
  ),
  // A worker: a trace, the short span of the request and the long one of the job it started.
  worker: (
    <>
      <rect x="2.8" y="4" width="14.4" height="12" rx="2.4" />
      <path d="M5.5 8h3.2M8.7 8v4M8.7 12h6" strokeWidth="1.9" />
    </>
  ),
  // A scheduler: a page of times with the scheduled ones filled.
  scheduler: (
    <>
      <rect x="3.5" y="3.8" width="13" height="12.6" rx="2.2" />
      <path d="M3.5 7.4h13M6.8 2.8v2M13.2 2.8v2" />
      <circle cx="7" cy="10.6" r="0.9" />
      <circle cx="10" cy="10.6" r="0.9" fill="currentColor" />
      <circle cx="13" cy="10.6" r="0.9" />
      <circle cx="7" cy="13.6" r="0.9" />
      <circle cx="10" cy="13.6" r="0.9" />
      <circle cx="13" cy="13.6" r="0.9" fill="currentColor" />
    </>
  ),
  // An API: a service, and the ways in it offers.
  api: (
    <>
      <rect x="9.2" y="3.4" width="7.9" height="13.2" rx="1.9" />
      <path d="M5.7 5.7h3.5M5.7 10h3.5M5.7 14.3h3.5" />
      <circle cx="4" cy="5.7" r="1.7" fill="currentColor" />
      <circle cx="4" cy="10" r="1.7" />
      <circle cx="4" cy="14.3" r="1.7" />
    </>
  ),
  // The internet: a cloud, and the machines joined up inside it.
  internet: (
    <>
      <path d="M5.4 16.2a3.6 3.6 0 0 1-.6-7.1 5.1 5.1 0 0 1 9.5-1.9 3.7 3.7 0 0 1 2.5 5.1 2.6 2.6 0 0 1-2.3 3.9Z" />
      <path d="M7.4 13 9.9 9.6l3.2 2.6" strokeWidth="1.1" />
      <circle cx="7.4" cy="13" r="0.9" fill="currentColor" />
      <circle cx="9.9" cy="9.6" r="0.9" fill="currentColor" />
      <circle cx="13.1" cy="12.2" r="0.9" fill="currentColor" />
    </>
  ),
  // A web app: the window it is used in, and somebody pointing at it.
  'web-app': (
    <>
      <rect x="2.6" y="3.4" width="14.8" height="13.2" rx="2.2" />
      <path d="M2.6 7h14.8" />
      <path d="M5 5.2h.01M7 5.2h.01" strokeWidth="1.6" />
      <path d="M9 9.2v4.9l1.4-1.2 1 2.1 1-.5-1-2 1.8-.2Z" fill="currentColor" strokeWidth="0.7" />
    </>
  ),
  // A mobile app: the same, on a phone.
  'mobile-app': (
    <>
      <rect x="5.6" y="2.6" width="8.8" height="14.8" rx="2.2" />
      <path d="M5.6 6h8.8M8 8.7h4M8 11.1h2.6" />
      <path d="M8.6 14.3h2.8" strokeWidth="2.4" />
    </>
  ),
  // A function: a lambda, in the one hexagon of the family.
  function: (
    <>
      <path d="M6.9 3.4h6.2a1 1 0 0 1 .8.5l3.2 5.6a1 1 0 0 1 0 1l-3.2 5.6a1 1 0 0 1-.8.5H6.9a1 1 0 0 1-.8-.5L2.9 10.5a1 1 0 0 1 0-1l3.2-5.6a1 1 0 0 1 .8-.5Z" />
      <path d="M8.1 6.6h1l2.9 6.8h.9M10 9l-2.1 4.4" />
    </>
  ),
  // A firewall: a wall, and the fire held at it.
  firewall: (
    <>
      <rect x="2.6" y="3.8" width="14.8" height="12.4" rx="1.6" />
      <path d="M2.6 7.9h4.6M12.8 7.9h4.6M2.6 12.1h3.6M13.8 12.1h3.6M10 3.8v1.6M5 7.9v4.2M15 7.9v4.2M7 3.8v4.1M13 3.8v4.1" strokeWidth="1.1" />
      <path d="M10.1 6.9c.3 1.7 2.6 2.6 2.6 4.8a2.7 2.7 0 0 1-5.4 0c0-1 .5-1.7 1-2.2.1.7.4 1.1.8 1.4-.2-1.4.1-3 1-4Z" fill="currentColor" strokeWidth="0.6" />
    </>
  ),
  // A server: three units in a rack, each with its light on.
  server: (
    <>
      <rect x="3" y="2.9" width="14" height="4.1" rx="1.2" />
      <rect x="3" y="7.95" width="14" height="4.1" rx="1.2" />
      <rect x="3" y="13" width="14" height="4.1" rx="1.2" />
      <path d="M5.8 4.95h.01M5.8 10h.01M5.8 15.05h.01" strokeWidth="1.9" />
      <path d="M12.2 4.95h2M12.2 10h2M12.2 15.05h2" strokeWidth="1.2" />
    </>
  ),
  // An external system: a system inside a boundary that is not yours.
  external: (
    <>
      <rect x="3" y="3" width="14" height="14" rx="3" strokeDasharray="2.2 1.8" />
      <rect x="7" y="7" width="6" height="6" rx="1.4" />
    </>
  ),
  // An artifact: a sheet with its corner turned and a seal on it. (A Note is the same sheet with
  // the corner turned at the bottom, and words where the seal is.)
  artifact: (
    <>
      <path d="M5 3h6.5L15 6.5V17H5Z" />
      <path d="M11.5 3v3.5H15" />
      <path d="M7.5 9.5h3" />
      <circle cx="11.2" cy="13" r="1.9" />
    </>
  ),
  // A component: the UML box with its two tabs.
  component: (
    <>
      <rect x="6.5" y="4" width="10.5" height="12" rx="1.5" />
      <rect x="3.5" y="6.5" width="5.5" height="2.6" rx="0.6" />
      <rect x="3.5" y="10.9" width="5.5" height="2.6" rx="0.6" />
    </>
  ),
};
