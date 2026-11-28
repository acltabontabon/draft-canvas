import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CONTEXTUAL_MAX_MS, CONTEXTUAL_MIN_MS, FEEDBACK_MS } from '../src/camera/moves';

/**
 * The stylesheet's motion tokens (`styles/tokens.css`) against the camera's vocabulary
 * (`camera/moves.ts`): one set of tiers, named the same in both, and no literal in the stylesheets
 * that is one of the tokens under another name.
 */
const STYLES = resolve(__dirname, '../src/styles');
const tokens = readFileSync(join(STYLES, 'tokens.css'), 'utf8');

/** A curve whose control points leave 0..1 on the way: it passes its mark and comes back. */
const overshoots = (curve: string): boolean => {
  const [, y1, , y2] = curve.split(',').map((part) => Number(part.trim()));
  return y1! < 0 || y1! > 1 || y2! < 0 || y2! > 1;
};

describe('motion tokens', () => {
  it('are the tiers the camera names, with the same numbers', () => {
    expect(tokens).toContain(`--dc-dur-fast: ${FEEDBACK_MS}ms;`);
    expect(tokens).toContain(`--dc-dur: ${CONTEXTUAL_MIN_MS}ms;`);
    expect(tokens).toContain(`--dc-dur-slow: ${CONTEXTUAL_MAX_MS}ms;`);
    for (const tier of ['feedback', 'contextual', 'camera', 'scope', 'choreography']) expect(tokens).toContain(`*   ${tier}`);
  });

  it('are used by name: no transition or animation spells out a duration a token already is', () => {
    const literal = new RegExp(`(?<![\\w-])(transition|animation)(-duration)?\\s*:[^;{}]*?(?<![\\w.-])(${FEEDBACK_MS}|${CONTEXTUAL_MIN_MS}|${CONTEXTUAL_MAX_MS})ms`, 'g');
    const spelled: string[] = [];
    for (const file of readdirSync(STYLES).filter((name) => name.endsWith('.css') && name !== 'tokens.css')) {
      const css = readFileSync(join(STYLES, file), 'utf8');
      for (const match of css.matchAll(literal)) {
        // A delay is not a duration: only the first time in each comma-separated part is one.
        const value = match[0].slice(match[0].indexOf(':') + 1);
        const part = value.split(/,(?![^(]*\))/).at(-1)!;
        const times = part.match(/(?<![\w.-])\d*\.?\d+m?s\b/g) ?? [];
        if (match[2] || times.length === 1) spelled.push(`${file}: ${match[0].replace(/\s+/g, ' ').slice(0, 80)}`);
      }
    }
    expect(spelled).toEqual([]);
  });

  it('keep every curve that passes its mark in the collaboration pictures, which nobody aims at', () => {
    const found: string[] = [];
    for (const file of readdirSync(STYLES).filter((name) => name.endsWith('.css'))) {
      const css = readFileSync(join(STYLES, file), 'utf8');
      for (const match of css.matchAll(/cubic-bezier\(([^)]*)\)/g)) if (overshoots(match[1]!)) found.push(`${file}: ${match[1]}`);
    }
    expect(found.sort()).toEqual([
      'collab.css: 0.2, 1.25, 0.4, 1',
      'collab.css: 0.2, 1.5, 0.4, 1',
      'collab.css: 0.3, 1.4, 0.5, 1',
      'collab.css: 0.3, 1.4, 0.5, 1',
      'collab.css: 0.3, 1.5, 0.5, 1',
    ]);
  });
});
