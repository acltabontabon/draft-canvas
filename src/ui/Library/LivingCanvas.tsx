import type { CSSProperties, ReactNode } from 'react';
import { Headline } from './headline/Headline';
import { THOUGHTS, type Thought } from './headline/thoughts';
import './living-canvas.css';

/**
 * The desktop's clickable diagram. Actions stay with the host; this scene only arranges them.
 *
 * Its size follows `--hero` (set by Home from the room the window has, `desktop/ui/homeFit.ts`):
 * the words and the map are laid out in that proportion, and what only decorates is dropped by
 * the `eyebrow`, `subtitle` and `note` flags before anything a person uses is made smaller.
 */
export function LivingCanvas({ start, example, open, companion, thought = THOUGHTS[0]!, scale = 1, eyebrow = true, subtitle = true, note = true }: {
  start: ReactNode;
  example: ReactNode;
  open: ReactNode;
  companion?: ReactNode;
  /** The headline it wears today (`headline/rotation.ts`); the signature unless told. */
  thought?: Thought;
  /** The scene's size: 1 is the design (810 by 270), `--hero` for the stylesheet. */
  scale?: number;
  eyebrow?: boolean;
  subtitle?: boolean;
  note?: boolean;
}) {
  // The connectors are drawn at the scene's own height, so a line is as thick at any size.
  const y = (design: number) => Math.round(design * scale * 10) / 10;
  return (
    <section className="dc-living" aria-label="Start drawing" style={{ '--hero': scale } as CSSProperties}>
      <header className="dc-living-heading">
        {eyebrow && <p className="dc-living-eyebrow">Good ideas need a little space</p>}
        <Headline thought={thought} />
        {subtitle && <p className="dc-living-subtitle">Give it a shape. See where it goes.</p>}
      </header>
      <div className="dc-living-map">
        <svg className="dc-living-wires" viewBox={`0 0 810 ${y(270)}`} preserveAspectRatio="none" aria-hidden="true" focusable="false">
          <path data-wire="example" pathLength="1" d={`M231 ${y(67)}H247Q269 ${y(67)} 269 ${y(90)}V${y(124)}H280`} />
          <path data-wire="open" pathLength="1" d={`M535 ${y(122)}H559Q578 ${y(122)} 578 ${y(102)}V${y(74)}H642`} />
          {companion && <path data-wire="companion" pathLength="1" d={`M535 ${y(150)}H564Q580 ${y(150)} 580 ${y(173)}V${y(214)}H626`} />}
          <circle cx="280" cy={y(124)} r="3" />
          <circle cx="535" cy={y(122)} r="3" />
          {companion && <circle cx="535" cy={y(150)} r="3" />}
        </svg>
        <div className="dc-living-start">{start}</div>
        <div className="dc-living-example dc-living-satellite" data-wire="example">{example}</div>
        <div className="dc-living-open dc-living-satellite" data-wire="open">{open}</div>
        {note && <p className="dc-living-note">a blank canvas, a fresh perspective</p>}
        {companion && <div className="dc-living-companion dc-living-satellite" data-wire="companion">{companion}</div>}
      </div>
    </section>
  );
}
