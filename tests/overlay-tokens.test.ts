import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { applyThemeVariables, DARK, LIGHT, overlayTokens, overlayVariables, type Theme } from '../src/render/theme/tokens';
import { schemeTheme } from '../src/render/style/scheme';
import type { StyleScheme } from '../src/document/style';

/** WCAG 2.1 contrast between two `#rrggbb` colours. */
function contrastRatio(a: string, b: string): number {
  const luminance = (hex: string) => {
    const [r, g, bl] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    }) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/**
 * What floats over the canvas to edit it is the app's, never the diagram's: whatever a style does
 * to the canvas, the shapes and the editor around them, the overlays' own surfaces are the same —
 * the tone (light or dark) the only thing a diagram decides.
 */

/** What `applyThemeVariables` writes, read off a stand-in element. */
function written(theme: Theme): Record<string, string> {
  const values: Record<string, string> = {};
  const element = {
    style: { setProperty: (name: string, value: string) => (values[name] = value) },
    dataset: {} as Record<string, string>,
  } as unknown as HTMLElement;
  applyThemeVariables(theme, element);
  return values;
}

const overlayOf = (values: Record<string, string>) =>
  Object.fromEntries(Object.entries(values).filter(([name]) => name.startsWith('--dc-overlay-')));

const SCHEMES: StyleScheme[] = [
  // A magenta sheet with a red brand selection: as far from the app's own colours as a style goes.
  { canvas: '#ff00ff', selection: '#ff0000', text: '#ffffff', grid: '#ff66ff' },
  // A style whose canvas is the overlay's own surface, and whose shapes are coloured like it.
  { canvas: '#232832', accents: { neutral: { fill: '#232832', line: '#353c49', text: '#eceef2' } } } as StyleScheme,
  { canvas: '#ffffff', selection: '#2c6f68' },
];

describe('overlay tokens', () => {
  it('are untouched by any diagram style, in either tone', () => {
    for (const base of [DARK, LIGHT]) {
      for (const scheme of SCHEMES) {
        expect(overlayOf(written(schemeTheme(base, scheme)))).toEqual(overlayVariables(base.name));
      }
    }
  });

  it('keep their text readable on every overlay surface', () => {
    for (const tone of ['dark', 'light'] as const) {
      const tokens = overlayTokens(tone);
      for (const ground of [tokens.surface, tokens.well, tokens['surface-hover']]) {
        for (const ink of [tokens.text, tokens['text-muted'], tokens['text-faint']]) {
          expect(contrastRatio(ink, ground), `${tone}: ${ink} on ${ground}`).toBeGreaterThanOrEqual(4.5);
        }
      }
      expect(contrastRatio(tokens.accent, tokens.surface), `${tone}: accent`).toBeGreaterThanOrEqual(3);
    }
  });

  it('are never a shape’s own fill or the canvas', () => {
    for (const theme of [DARK, LIGHT]) {
      const tokens = overlayTokens(theme.name);
      const drawing = [theme.canvas, ...Object.values(theme.accents).map((accent) => accent.fill)].map((hex) => hex.toLowerCase());
      expect(drawing).not.toContain(tokens.surface.toLowerCase());
      expect(drawing).not.toContain(tokens.well.toLowerCase());
    }
  });

  it('are what the stylesheet falls back to before the app paints', () => {
    const css = readFileSync('src/styles/tokens.css', 'utf8');
    const root = css.slice(css.indexOf(':root {'), css.indexOf('}', css.indexOf(':root {')));
    const light = css.slice(css.indexOf('@media (prefers-color-scheme: light)'));
    for (const [name, value] of Object.entries(overlayVariables('dark'))) expect(root).toContain(`${name}: ${value};`);
    for (const [name, value] of Object.entries(overlayVariables('light'))) expect(light).toContain(`${name}: ${value};`);
  });

  it('dress every control inside an overlay: each colour a control reads is re-mapped there', () => {
    const css = readFileSync('src/styles/tokens.css', 'utf8');
    const start = css.indexOf('.dc-overlay,');
    const block = css.slice(css.indexOf('{', start), css.indexOf('}', start));
    for (const token of [
      'canvas',
      'surface',
      'surface-raised',
      'surface-hover',
      'border',
      'border-strong',
      'text',
      'text-muted',
      'text-faint',
      'selection',
      'selection-soft',
      'selection-mark',
      'danger',
      'caution',
      'shadow-panel',
    ]) {
      expect(block, token).toMatch(new RegExp(`--dc-${token}: var\\(--dc-overlay-`));
    }
    expect(block).toContain('font-family: var(--dc-font)');
  });
});
