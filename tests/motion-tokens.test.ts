import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CONTEXTUAL_MAX_MS, CONTEXTUAL_MIN_MS, FEEDBACK_MS } from '../src/camera/moves';

/**
 * One vocabulary of motion, held here: the stylesheet's tokens (`styles/tokens.css`) against the
 * camera's named moves (`camera/moves.ts`), and nothing anywhere under `src/` that is one of them
 * under another name or a number of its own.
 *
 * - A CSS duration or curve equal to a token is written as the token, in every stylesheet.
 * - A curve that passes its mark and comes back may only be on something nobody clicks: never on a
 *   control, nor on anything that holds one.
 * - A camera move's duration is a named move, never a literal at the call site.
 */
const SRC = resolve(__dirname, '../src');

function files(dir: string, wanted: RegExp): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) found.push(...files(path, wanted));
    else if (wanted.test(entry)) found.push(path);
  }
  return found;
}

const named = (file: string): string => relative(SRC, file).split('\\').join('/');
const STYLESHEETS = files(SRC, /\.css$/).map((file) => ({ name: named(file), css: readFileSync(file, 'utf8') }));
const SCRIPTS = files(SRC, /\.tsx?$/).map((file) => ({ name: named(file), text: readFileSync(file, 'utf8') }));
const tokens = STYLESHEETS.find((sheet) => sheet.name === 'styles/tokens.css')!.css;

/** A value split at its top-level commas: the layers of a transition or an animation. */
function layers(value: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = '';
  for (const ch of value) {
    if (ch === '(') depth += 1;
    if (ch === ')') depth -= 1;
    if (ch === ',' && depth === 0) {
      parts.push(current);
      current = '';
    } else current += ch;
  }
  parts.push(current);
  return parts;
}

/** Every transition and animation declaration in a stylesheet, with the times each layer names. */
function* motions(css: string): Generator<{ property: string; layer: string; times: string[] }> {
  const plain = css.replace(/\/\*[\s\S]*?\*\//g, '');
  for (const match of plain.matchAll(/(?<![\w-])(transition|animation)(-duration)?\s*:([^;{}]*)[;}]/g)) {
    for (const layer of layers(match[3]!)) {
      const outside = layer.replace(/\([^()]*\)/g, '()');
      yield { property: `${match[1]}${match[2] ?? ''}`, layer: layer.trim().replace(/\s+/g, ' '), times: outside.match(/(?<![\w.-])\d*\.?\d+m?s\b/g) ?? [] };
    }
  }
}

/** A curve whose control points leave 0..1 on the way: it passes its mark and comes back. */
const overshoots = (curve: string): boolean => {
  const [, y1, , y2] = curve.split(',').map((part) => Number(part.trim()));
  return y1! < 0 || y1! > 1 || y2! < 0 || y2! > 1;
};

const squeezed = (text: string): string => text.replace(/\s+/g, '');

/** The source of the JSX element that opens at `from`, through its own closing tag: nested elements of the same tag are counted. */
function elementAt(text: string, from: number, tag: string): string {
  const opening = text.slice(from, text.indexOf('>', from) + 1);
  if (opening.endsWith('/>')) return opening;
  let depth = 0;
  for (const match of text.slice(from).matchAll(new RegExp(`<${tag}\\b[^<>]*?(/?)>|</${tag}>`, 'g'))) {
    if (match[0].startsWith('</')) depth -= 1;
    else if (match[1] !== '/') depth += 1;
    if (depth === 0) return text.slice(from, from + match.index + match[0].length);
  }
  return text.slice(from);
}

describe('motion tokens', () => {
  it('are the tiers the camera names, with the same numbers', () => {
    expect(tokens).toContain(`--dc-dur-fast: ${FEEDBACK_MS}ms;`);
    expect(tokens).toContain(`--dc-dur: ${CONTEXTUAL_MIN_MS}ms;`);
    expect(tokens).toContain(`--dc-dur-slow: ${CONTEXTUAL_MAX_MS}ms;`);
    for (const tier of ['feedback', 'contextual', 'camera', 'scope', 'choreography']) expect(tokens).toContain(`*   ${tier}`);
  });

  it('finds the stylesheets, wherever under src/ they are kept', () => {
    expect(STYLESHEETS.length).toBeGreaterThan(20);
    expect(STYLESHEETS.some((sheet) => !sheet.name.startsWith('styles/'))).toBe(true);
  });

  it('are used by name: no transition or animation spells out a duration a token already is', () => {
    const taken = new Set([`${FEEDBACK_MS}ms`, `${CONTEXTUAL_MIN_MS}ms`, `${CONTEXTUAL_MAX_MS}ms`]);
    const spelled: string[] = [];
    for (const { name, css } of STYLESHEETS) {
      if (name === 'styles/tokens.css') continue;
      for (const { property, layer, times } of motions(css)) {
        // In a layer the first time is the duration; any after it is a delay, which is not one.
        const durations = property.endsWith('-duration') ? times : times.slice(0, 1);
        if (durations.some((time) => taken.has(time))) spelled.push(`${name}: ${property}: ${layer}`);
      }
    }
    expect(spelled).toEqual([]);
  });

  it('are used by name: no stylesheet spells out a curve a token already is', () => {
    const curves = [...tokens.matchAll(/--dc-ease-[\w-]+:\s*(cubic-bezier\([^)]*\))/g)].map((match) => squeezed(match[1]!));
    expect(curves).toHaveLength(2);
    const spelled: string[] = [];
    for (const { name, css } of STYLESHEETS) {
      if (name === 'styles/tokens.css') continue;
      for (const match of css.matchAll(/cubic-bezier\([^)]*\)/g)) if (curves.includes(squeezed(match[0]))) spelled.push(`${name}: ${match[0]}`);
    }
    expect(spelled).toEqual([]);
  });

  /**
   * Structural, with no list of exceptions to add to: each curve that overshoots is traced to the
   * elements its rule styles, in the components, and each of those must be neither a control nor
   * hold one. A `<button>` that pops past its size as the pointer reaches for it, or a card whose
   * buttons drop past their place, is the thing this vocabulary says does not happen.
   */
  it('never let a curve that passes its mark style a control, or anything that holds one', () => {
    const CONTROL = /<(button|a|input|select|textarea|Button|IconButton)\b|role="(button|link|menuitem)"|onClick=/;
    const offences: string[] = [];
    let found = 0;
    for (const { name, css } of STYLESHEETS) {
      for (const match of css.matchAll(/cubic-bezier\(([^)]*)\)/g)) {
        if (!overshoots(match[1]!)) continue;
        found += 1;
        const open = css.lastIndexOf('{', match.index);
        const selector = css.slice(Math.max(css.lastIndexOf('}', open), css.lastIndexOf('*/', open) + 1) + 1, open);
        for (const one of selector.split(',')) {
          // The element the rule styles: the last class of the last compound.
          const subject = [...one.trim().split(/[\s>+~]+/).at(-1)!.matchAll(/\.([\w-]+)/g)].at(-1)?.[1];
          if (!subject) {
            offences.push(`${name}: ${one.trim()} names no class to trace`);
            continue;
          }
          const uses = SCRIPTS.flatMap(({ name: script, text }) =>
            [...text.matchAll(new RegExp(`<([A-Za-z][\\w.]*)\\b[^<>]*?className=(?:"[^"]*(?<![\\w-])${subject}(?![\\w-])[^"]*"|\\{[^}]*(?<![\\w-])${subject}(?![\\w-])[^}]*\\})`, 'g'))].map((use) => ({
              script,
              tag: use[1]!,
              body: elementAt(text, use.index, use[1]!),
            })),
          );
          if (uses.length === 0) offences.push(`${name}: .${subject} is on nothing that could be checked`);
          for (const use of uses) {
            if (/^(button|a|input|select|textarea|Button)$/.test(use.tag) || CONTROL.test(use.body)) offences.push(`${name}: .${subject} overshoots on <${use.tag}> in ${use.script}, which is or holds a control`);
          }
        }
      }
    }
    expect(offences).toEqual([]);
    // The pictures that do settle past their mark are still there to be checked.
    expect(found).toBeGreaterThan(0);
  });
});

describe('camera durations', () => {
  const outsideCamera = SCRIPTS.filter(({ name }) => !name.startsWith('camera/'));

  it('are never a number handed to motionMs at the call site', () => {
    const literals = outsideCamera.flatMap(({ name, text }) => [...text.matchAll(/motionMs\(\s*\d[\d_.]*/g)].map((match) => `${name}: ${match[0]})`));
    expect(literals).toEqual([]);
  });

  it('are never a number written as a duration: a move is picked by name', () => {
    // Nought is not a duration: it is the camera set at once.
    const literals = outsideCamera.flatMap(({ name, text }) => [...text.matchAll(/\bduration:\s*(?!0\b)\d[\d_.]*/g)].map((match) => `${name}: ${match[0]}`));
    expect(literals).toEqual([]);
  });
});

describe('choreography: a connector drawing itself into a built-up picture', () => {
  it('takes one short length, whatever the connector’s, within a sixth either way', async () => {
    const { DRAW_IN_MS, drawInMs } = await import('../src/camera/moves');
    const lengths = [0, 1, 40, 120, 240, 600, 2000, 50_000];
    for (const length of lengths) {
      const ms = drawInMs(length);
      expect(ms).toBeGreaterThanOrEqual(DRAW_IN_MS * (5 / 6));
      expect(ms).toBeLessThanOrEqual(DRAW_IN_MS * (7 / 6));
    }
    // An ordinary connector takes the length itself; an unmeasured one too.
    expect(drawInMs(240)).toBe(DRAW_IN_MS);
    expect(drawInMs(0)).toBe(DRAW_IN_MS);
    expect(drawInMs(Number.NaN)).toBe(DRAW_IN_MS);
    // Never slower for a shorter line, and nothing like proportional: it must not read as speed.
    const measured = lengths.filter((length) => length > 0).map(drawInMs);
    expect(measured).toEqual([...measured].sort((a, b) => a - b));
    expect(drawInMs(50_000) / drawInMs(40)).toBeLessThan(1.5);
  });

  it('a step’s whole reveal (source, line, then what the line reaches) stays under its limit', async () => {
    const { DRAW_IN_MS, REVEAL_MOST_MS, REVEAL_SOURCE_MS, REVEAL_TARGET_AT, drawInMs } = await import('../src/camera/moves');
    const longest = drawInMs(50_000);
    // A shape's own fade, the canvas's (`.dc-canvas .react-flow__node`).
    const fade = 180;
    // The source's head start, then whichever ends later: the longest line, or the target's fade,
    // begun part-way along a line of the usual length (which is what the stylesheet times it by).
    const whole = REVEAL_SOURCE_MS + Math.max(longest, DRAW_IN_MS * REVEAL_TARGET_AT + fade);
    expect(whole).toBeLessThanOrEqual(REVEAL_MOST_MS);
    expect(REVEAL_MOST_MS).toBeLessThanOrEqual(700);
    const css = readFileSync(join(SRC, 'styles/buildUp.css'), 'utf8');
    expect(css).toContain('--dc-reveal-source-ms: var(--dc-dur);');
    expect(REVEAL_SOURCE_MS).toBe(CONTEXTUAL_MIN_MS);
    expect(css).toContain(`calc(var(--dc-draw-ms) * ${REVEAL_TARGET_AT})`);
  });

  it('the stylesheet’s default is the same number', () => {
    const css = readFileSync(join(SRC, 'styles/buildUp.css'), 'utf8');
    return import('../src/camera/moves').then(({ DRAW_IN_MS }) => {
      expect(css).toContain(`--dc-draw-ms: ${DRAW_IN_MS}ms;`);
    });
  });
});

describe('choreography: a step’s signal', () => {
  it('travels for one named length, and where it lands answers as it arrives', async () => {
    const { ARRIVAL_MS, CHOREOGRAPHY_BEAT_MS, SIGNAL_ARRIVE_AT, SIGNAL_HOLD_MS, SIGNAL_MS } = await import('../src/camera/moves');
    const css = readFileSync(join(SRC, 'styles/canvas.css'), 'utf8');
    expect(css).toContain(`--dc-signal-ms: ${SIGNAL_MS}ms;`);
    // What landed on a queue rests before it is taken on, for long enough to see the shape begin
    // to answer and never longer than that answer lasts.
    expect(css).toContain(`--dc-signal-hold-ms: ${SIGNAL_HOLD_MS}ms;`);
    expect(SIGNAL_HOLD_MS).toBeGreaterThan(0);
    expect(SIGNAL_HOLD_MS).toBeLessThan(ARRIVAL_MS);
    const story = readFileSync(join(SRC, 'styles/story.css'), 'utf8');
    expect(story).toContain('animation-delay: calc(var(--dc-signal-wait, 0) * (var(--dc-signal-ms) + var(--dc-signal-hold-ms)));');
    expect(story).toContain(`animation-delay: 0s, calc(var(--dc-signal-ms) * ${SIGNAL_ARRIVE_AT} + var(--dc-signal-wait, 0) * (var(--dc-signal-ms) + var(--dc-signal-hold-ms)));`);
    expect(css).toContain(`--dc-arrival-ms: ${ARRIVAL_MS}ms;`);
    expect(css).toContain(`dc-emphasis-arrive var(--dc-arrival-ms) var(--dc-ease-out) calc(var(--dc-signal-ms) * ${SIGNAL_ARRIVE_AT}) both;`);
    // The request has landed, and been answered, before the reply sets off.
    expect(SIGNAL_MS * SIGNAL_ARRIVE_AT + ARRIVAL_MS).toBeLessThanOrEqual(CHOREOGRAPHY_BEAT_MS);
  });

  it('plays once: nothing about a step loops', () => {
    const css = readFileSync(join(SRC, 'styles/canvas.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const start = css.indexOf('.dc-signal {');
    const signal = css.slice(start, css.indexOf('}', css.indexOf('@keyframes dc-signal-glow-shown')));
    expect(start).toBeGreaterThan(-1);
    expect(signal).not.toContain('infinite');
  });
});
