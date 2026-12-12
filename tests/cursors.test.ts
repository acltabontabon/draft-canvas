import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, beforeEach } from 'vitest';
import { CURSORS, TONE_NAMES, fileOf, hotspotOf, svgOf, variableSheet } from '../scripts/cursors.mjs';
import { applyPointerFamily, pointerFamily, setPointerFamily } from '../src/lib/pointerFamily';

/**
 * The canvas's own pointers: the files a browser is handed are the drawings in `scripts/cursors.mjs`
 * and nothing else, within what every engine will show, and the rules that ask for one always carry
 * the system's keyword for where the family is off.
 */

const ROOT = join(import.meta.dirname, '..');
const FOLDER = join(ROOT, 'src/styles/cursors');
/** A checkout with `core.autocrlf` rewrites line ends; what is compared is the text. */
const text = (path: string) => readFileSync(path, 'utf8').replace(/\r\n/g, '\n');

/** Every stylesheet under `src/`, generated sheet aside. */
function stylesheets(folder = join(ROOT, 'src')): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) return stylesheets(path);
    return entry.name.endsWith('.css') && entry.name !== 'cursors.css' ? [path] : [];
  });
}

/** Innermost rules of a sheet, comments removed: what is selected and what is declared. */
function rulesOf(css: string): { selector: string; body: string }[] {
  const bare = css.replace(/\/\*[\s\S]*?\*\//g, '');
  return [...bare.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((match) => ({ selector: match[1]!.trim(), body: match[2]! }));
}

const KEYWORDS = new Set(['default', 'pointer', 'grab', 'grabbing', 'crosshair', 'cell', 'ew-resize', 'ns-resize', 'nwse-resize', 'nesw-resize']);

describe('the drawings', () => {
  it('names each cursor once', () => {
    const names = CURSORS.map((cursor) => cursor.name);
    expect(new Set(names).size).toBe(names.length);
  });

  it.each(CURSORS)('$name fits what every engine shows, with its hotspot inside it', (cursor) => {
    const [x, y, width, height] = cursor.view;
    // 32 by 32 is the box every engine has always shown whole; Chromium, WebKit and Firefox all cap
    // at 128 and drop a cursor for its keyword wherever its box would leave the window.
    expect(width).toBeLessThanOrEqual(32);
    expect(height).toBeLessThanOrEqual(32);
    expect(x).toBeGreaterThanOrEqual(0);
    expect(y).toBeGreaterThanOrEqual(0);
    expect(x + width).toBeLessThanOrEqual(32);
    expect(y + height).toBeLessThanOrEqual(32);
    for (const value of [...cursor.view, ...cursor.hot]) expect(Number.isInteger(value)).toBe(true);
    const [hotX, hotY] = hotspotOf(cursor);
    expect(hotX).toBeGreaterThanOrEqual(0);
    expect(hotY).toBeGreaterThanOrEqual(0);
    expect(hotX).toBeLessThan(width);
    expect(hotY).toBeLessThan(height);
    expect(KEYWORDS.has(cursor.fallback)).toBe(true);
  });

  it('is an SVG with a size of its own in both tones', () => {
    for (const cursor of CURSORS) {
      for (const tone of TONE_NAMES) {
        const svg = svgOf(cursor, tone);
        // WebKit does not show an SVG cursor that states no size (bug 173911).
        expect(svg).toContain(`width="${cursor.view[2]}" height="${cursor.view[3]}"`);
        // A drawing only: nothing a browser would fetch, run or animate.
        expect(svg).not.toMatch(/<script|<image|<use|href|<animate|<style|<foreignObject/i);
      }
    }
    expect(svgOf(CURSORS[0]!, 'ink')).not.toBe(svgOf(CURSORS[0]!, 'paper'));
  });
});

describe('the files', () => {
  it('are the drawings and nothing else', () => {
    const expected = CURSORS.flatMap((cursor) => TONE_NAMES.flatMap((tone) => [fileOf(cursor, tone), fileOf(cursor, tone, 2)]));
    expect(readdirSync(FOLDER).sort()).toEqual([...expected].sort());
    // `npm run cursors` after changing a drawing.
    for (const cursor of CURSORS) {
      for (const tone of TONE_NAMES) expect(text(join(FOLDER, fileOf(cursor, tone))), `${cursor.name} ${tone}`).toBe(svgOf(cursor, tone));
    }
  });

  it('hold a picture at twice the size for a 2x display', () => {
    for (const cursor of CURSORS) {
      for (const tone of TONE_NAMES) {
        const png = readFileSync(join(FOLDER, fileOf(cursor, tone, 2)));
        expect(png.subarray(1, 4).toString('latin1')).toBe('PNG');
        expect([png.readUInt32BE(16), png.readUInt32BE(20)], `${cursor.name} ${tone}`).toEqual([cursor.view[2] * 2, cursor.view[3] * 2]);
      }
    }
  });

  it('are named by a sheet made from the same drawings', () => {
    expect(text(join(ROOT, 'src/styles/cursors.css'))).toBe(variableSheet());
  });
});

describe('the sheet', () => {
  const sheet = variableSheet();

  it('defines every cursor in both tones, and only where the family is on', () => {
    for (const cursor of CURSORS) expect(sheet.split(`--dc-cursor-${cursor.name}:`).length - 1, cursor.name).toBe(TONE_NAMES.length * 2);
    // Never for a finger, never under forced colours, never for someone who chose the system's.
    for (const rule of rulesOf(sheet)) expect(rule.selector).toContain(":root:not([data-pointer='system'])");
    expect(sheet.match(/@media[^{]+\{/g)!.every((query) => query.includes('not (pointer: coarse)') && query.includes('not (forced-colors: active)'))).toBe(true);
    // The one condition the app reads for a finger (`lib/pointer.ts`).
    expect(sheet).not.toMatch(/any-pointer|\(hover\b/);
  });

  it('ends every value with the keyword that means the same', () => {
    for (const cursor of CURSORS) {
      const values = [...sheet.matchAll(new RegExp(`--dc-cursor-${cursor.name}: ([^;]+);`, 'g'))].map((match) => match[1]!);
      for (const value of values) expect(value.endsWith(`, ${cursor.fallback}`)).toBe(true);
    }
  });
});

describe('the rules that ask for a cursor', () => {
  const names = new Set(CURSORS.map((cursor) => cursor.name));
  const sheets = stylesheets().map((path) => ({ path, css: text(path) }));

  it('ask for one that exists, with the system keyword after it', () => {
    let asked = 0;
    for (const { path, css } of sheets) {
      for (const match of css.matchAll(/var\(--dc-cursor-([a-z]+)([^)]*)/g)) {
        asked += 1;
        expect(names.has(match[1]!), `${path}: --dc-cursor-${match[1]}`).toBe(true);
        // Where the family is off the property is unset: without a fallback the cursor would be none at all.
        expect(match[2]!.startsWith(', '), `${path}: --dc-cursor-${match[1]} has no fallback`).toBe(true);
      }
    }
    expect(asked).toBeGreaterThan(30);
  });

  it('name no cursor file of their own', () => {
    for (const { path, css } of sheets) expect(css, path).not.toMatch(/cursor:\s*url\(/);
  });

  it('name the pane’s ::before wherever they set the pane’s cursor', () => {
    // React Flow puts the pane's cursor on a `::before` that covers it; a rule for the pane alone is never seen.
    for (const { path, css } of sheets) {
      for (const { selector, body } of rulesOf(css)) {
        if (!/cursor:/.test(body) || !selector.includes('.react-flow__pane')) continue;
        // Classes or a mark of the pane's own may stand between (`.react-flow__pane[data-connecting]::before`).
        expect(selector, `${path}: ${selector}`).toMatch(/\.react-flow__pane(?:[.\w-]|\[[^\]]*\])*::before/);
      }
    }
  });

  it('put no :has() or pseudo-element inside :is() on the way to a cursor', () => {
    for (const { path, css } of sheets) {
      for (const { selector, body } of rulesOf(css)) {
        if (!/var\(--dc-cursor-/.test(body)) continue;
        expect(selector, path).not.toContain(':has(');
        // `:is()` drops a pseudo-element silently, and with it the rule's reach.
        expect(selector, path).not.toMatch(/:is\([^)]*::/);
      }
    }
  });
});

describe('whose pointer', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute('data-pointer');
  });

  it('is Draft Canvas’s unless the system’s was chosen', () => {
    expect(pointerFamily()).toBe('canvas');
    applyPointerFamily();
    expect(document.documentElement.hasAttribute('data-pointer')).toBe(false);
  });

  it('is kept, and put on the root where the sheet reads it', () => {
    setPointerFamily('system');
    expect(pointerFamily()).toBe('system');
    expect(document.documentElement.getAttribute('data-pointer')).toBe('system');
    document.documentElement.removeAttribute('data-pointer');
    applyPointerFamily();
    expect(document.documentElement.getAttribute('data-pointer')).toBe('system');
    setPointerFamily('canvas');
    expect(document.documentElement.hasAttribute('data-pointer')).toBe(false);
  });
});
