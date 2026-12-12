/**
 * The single source of colour for the whole application.
 *
 * These values are consumed twice: as CSS custom properties for the live DOM,
 * and as literal hex strings by the SVG exporter. Defining them once in
 * TypeScript is what stops an exported diagram from drifting away from what the
 * user saw on screen.
 */
import type { Accent } from '../../document/types';

export type ThemeName = 'dark' | 'light';

export interface AccentPalette {
  /** Node fill. */
  fill: string;
  /** Border and connector stroke. */
  line: string;
  /** Label text. */
  text: string;
  /** Small accent chip used by presets and note headers. */
  chip: string;
}

export interface Theme {
  name: ThemeName;
  canvas: string;
  grid: string;
  surface: string;
  surfaceRaised: string;
  border: string;
  borderStrong: string;
  text: string;
  textMuted: string;
  textFaint: string;
  /** A connector's words: its label, relationship caption and reply. Stronger than `textFaint` on
   *  the dark canvas, where small text at overview zoom was the first thing to stop being readable. */
  edgeText: string;
  /** What is chosen, where words are written in it or on it (a tool's name, a solid button). */
  selection: string;
  selectionSoft: string;
  /** What is chosen, as a mark on the canvas: the ring round a selected shape, a selected connector.
   *  The selection itself in the built-in themes; on a style's canvas it is held to a graphic's floor
   *  rather than words', so it keeps its hue where words would leave only black or white
   *  (`render/style/scheme.ts`). */
  selectionMark: string;
  edge: string;
  edgeLabelBg: string;
  codeBg: string;
  codeBorder: string;
  shadow: string;
  /** Removal/danger red — matches `--dc-danger` in `tokens.css`. Kept as a literal here (not read
   *  from the CSS custom property) for the same reason every other colour here is: a ghost's
   *  removed-connector marker (`Markers.tsx`) is generated once as static SVG markup keyed by exact
   *  colour string, so a `var(--dc-danger)` string would mint an arrowhead nothing ever registers. */
  danger: string;
  /** What would be removed, as a mark: a shape or connector crossed out in a preview. `danger` in the
   *  built-in themes, held like `selectionMark` on a style's canvas. */
  dangerMark: string;
  accents: Record<Accent, AccentPalette>;
}

export const DARK: Theme = {
  name: 'dark',
  canvas: '#0f1115',
  grid: '#252a33',
  surface: '#181b21',
  surfaceRaised: '#1e222a',
  border: '#2c333d',
  borderStrong: '#3d4653',
  text: '#e6e9ee',
  textMuted: '#98a1b0',
  textFaint: '#808998',
  edgeText: '#a0a8b6',
  selection: '#6cb3aa',
  selectionSoft: 'rgba(108, 179, 170, 0.16)',
  selectionMark: '#6cb3aa',
  edge: '#6d7885',
  edgeLabelBg: '#12151a',
  codeBg: '#12151a',
  codeBorder: '#2c333d',
  shadow: 'rgba(0, 0, 0, 0.45)',
  danger: '#ea7087',
  dangerMark: '#ea7087',
  accents: {
    // Not a chrome-token alias: a shape with no explicit accent should read as
    // an intentional slate surface sitting *on* the canvas, not flush with it —
    // `fill` lifts to `surfaceRaised` rather than `surface`, and `line`/`chip`
    // carry a faint cool lean of their own instead of reusing UI-chrome grays.
    // `line` sits at 3.4:1 against the canvas and 3.1:1 against a surface (`tests/theme-contrast.test.ts`
    // holds it there): the WCAG floor for a graphical object's outline, and no higher, so a default
    // shape still reads as a quiet outline rather than a box.
    neutral: { fill: '#1e222a', line: '#5e6979', text: '#e6e9ee', chip: '#9aa4b2' },
    // Low-chroma, deeper hues — pigments rather than highlighter. The previous set led with a mint
    // `#5fd6c9` and a sky `#6aa9f0`, which at full saturation across a whole diagram read as
    // playful; the identifying work a colour does here is done by *hue*, and hue survives having
    // most of the saturation taken out of it. Each stays a recognisably distinct family while
    // sitting quietly next to the neutral slate the default shapes wear.
    teal: { fill: '#15201f', line: '#3d7a74', text: '#9ccbc4', chip: '#5ba49c' },
    blue: { fill: '#161c25', line: '#456b96', text: '#a6c1dc', chip: '#6390bf' },
    // `line` nudged two steps up from #61578f: the one accent outline that sat under the 3:1 floor
    // `tests/theme-contrast.test.ts` holds every outline to against the canvas.
    violet: { fill: '#1b1926', line: '#655b94', text: '#b6aed4', chip: '#8479b8' },
    amber: { fill: '#211d15', line: '#8a6f3c', text: '#d6bf95', chip: '#b89a5f' },
    rose: { fill: '#211719', line: '#8c5a62', text: '#d3a7ad', chip: '#b87d85' },
    green: { fill: '#171e18', line: '#4f7a4f', text: '#a8c7a4', chip: '#6f9b69' },
  },
};

export const LIGHT: Theme = {
  name: 'light',
  canvas: '#fbfbfc',
  grid: '#dfe3e8',
  surface: '#ffffff',
  surfaceRaised: '#ffffff',
  border: '#dde1e7',
  borderStrong: '#b9c0ca',
  text: '#1a1d23',
  textMuted: '#59606d',
  textFaint: '#666e7c',
  edgeText: '#6a7280',
  selection: '#2c6f68',
  selectionSoft: 'rgba(44, 111, 104, 0.12)',
  selectionMark: '#2c6f68',
  edge: '#7c8492',
  edgeLabelBg: '#ffffff',
  codeBg: '#f7f8fa',
  codeBorder: '#e2e6eb',
  shadow: 'rgba(19, 24, 32, 0.13)',
  danger: '#b0334d',
  dangerMark: '#b0334d',
  accents: {
    // Same reasoning as DARK.neutral, tuned independently rather than inverted:
    // a hair warmer than pure white, and a line/chip with a touch more presence
    // than the plain UI-chrome border/muted-text grays they used to alias.
    // `line` at 3.2:1 against the canvas and 3.4:1 against white — the same floor as DARK's, met
    // from the other side (`tests/theme-contrast.test.ts`).
    neutral: { fill: '#fdfcfa', line: '#858d99', text: '#1a1d23', chip: '#5b6472' },
    // The same pigments read from the other side: tinted-paper surfaces, and a line/chip deep
    // enough to hold its own against near-white without turning fluorescent. Text is darker than
    // the chip it belongs to, so a name stays the most legible thing in its own shape.
    teal: { fill: '#f4f8f7', line: '#4e8c85', text: '#1f5650', chip: '#357a72' },
    blue: { fill: '#f4f7fb', line: '#5a83aa', text: '#254a70', chip: '#3d6890' },
    violet: { fill: '#f7f5fb', line: '#7b71a8', text: '#413a68', chip: '#5d5387' },
    amber: { fill: '#faf7f0', line: '#a4844b', text: '#644f20', chip: '#876c37' },
    rose: { fill: '#fbf5f6', line: '#ac7981', text: '#733e46', chip: '#8f545c' },
    green: { fill: '#f5f8f4', line: '#5f8759', text: '#2d522e', chip: '#497043' },
  },
};

export const THEMES: Record<ThemeName, Theme> = { dark: DARK, light: LIGHT };

export function themeFor(name: ThemeName): Theme {
  return THEMES[name];
}

export function accentOf(theme: Theme, accent: Accent | undefined): AccentPalette {
  return theme.accents[accent ?? 'neutral'];
}

/**
 * A boundary's outline colour. Drawn at full strength — a boundary stays quieter than the shapes it
 * holds through a thinner, broken line and no heavy fill, never by fading the colour the user
 * picked (which is what made a recoloured boundary nearly indistinguishable from a neutral one).
 */
export function boundaryLine(theme: Theme, accent: Accent | undefined): string {
  return accentOf(theme, accent).line;
}

/**
 * The application's own surfaces for what floats over the canvas to edit it — popovers, their
 * companions, menus, tooltips — one set per tone, and nothing else.
 *
 * Read by name only, never from a theme object: a diagram's style may repaint its canvas, its shapes
 * and the editor around them (`render/style/scheme.ts`), but it cannot reach these, so an editing
 * surface over any diagram is still recognisably the app's and never takes on a shape's colours.
 * A dressed editor still picks the tone — a dark diagram gets the app's dark overlay — through the
 * `data-theme` the dress writes (`applyThemeVariables` below).
 *
 * The surface is lifted clear of both the canvas and the default shape fill, with no outline a
 * shape would wear: a hairline ring and a soft two-layer shadow say "above the drawing", the
 * accent marks only what is chosen or focused. Literal values throughout, so nothing is worked out
 * again from a diagram's colours by `var()` further down. `tests/overlay-tokens.test.ts` holds both
 * the separation from shapes and the text contrast on every surface here.
 */
export interface OverlayTokens {
  surface: string;
  /** An inset ground inside an overlay (a section, a trough) — never a shape's fill. */
  well: string;
  'surface-hover': string;
  border: string;
  'border-strong': string;
  text: string;
  'text-muted': string;
  'text-faint': string;
  accent: string;
  'accent-soft': string;
  danger: string;
  caution: string;
  shadow: string;
}

const OVERLAY: Record<ThemeName, OverlayTokens> = {
  dark: {
    surface: '#232832',
    well: '#1a1e25',
    'surface-hover': '#2c323e',
    border: '#353c49',
    'border-strong': '#47505f',
    text: '#eceef2',
    'text-muted': '#a3acba',
    'text-faint': '#949dab',
    accent: DARK.selection,
    'accent-soft': DARK.selectionSoft,
    danger: '#ef8296',
    caution: '#e9ae4f',
    shadow: '0 0 0 1px rgba(0, 0, 0, 0.5), 0 14px 36px -12px rgba(0, 0, 0, 0.7), 0 3px 8px -3px rgba(0, 0, 0, 0.45)',
  },
  light: {
    surface: '#ffffff',
    well: '#f4f5f7',
    'surface-hover': '#eef0f3',
    border: '#e1e4e9',
    'border-strong': '#bfc5ce',
    text: '#1a1d23',
    'text-muted': '#555c69',
    'text-faint': '#626a78',
    accent: LIGHT.selection,
    'accent-soft': LIGHT.selectionSoft,
    danger: '#b0334d',
    caution: '#9a6412',
    shadow: '0 0 0 1px rgba(19, 24, 32, 0.07), 0 14px 36px -14px rgba(19, 24, 32, 0.3), 0 3px 8px -3px rgba(19, 24, 32, 0.12)',
  },
};

export function overlayTokens(name: ThemeName): OverlayTokens {
  return OVERLAY[name];
}

/** The overlay tokens as the CSS custom properties `.dc-overlay` reads (`--dc-overlay-*`). */
export function overlayVariables(name: ThemeName): Record<string, string> {
  return Object.fromEntries(Object.entries(OVERLAY[name]).map(([key, value]) => [`--dc-overlay-${key}`, value]));
}

/**
 * Mirrors the theme onto the document root as CSS custom properties, so the
 * stylesheets and the exporter can never disagree about what "teal" means.
 */
export function applyThemeVariables(theme: Theme, root: HTMLElement): void {
  const set = (key: string, value: string) => root.style.setProperty(`--dc-${key}`, value);
  set('canvas', theme.canvas);
  set('grid', theme.grid);
  set('surface', theme.surface);
  set('surface-raised', theme.surfaceRaised);
  set('border', theme.border);
  set('border-strong', theme.borderStrong);
  set('text', theme.text);
  set('text-muted', theme.textMuted);
  set('text-faint', theme.textFaint);
  set('edge-text', theme.edgeText);
  set('selection', theme.selection);
  set('selection-soft', theme.selectionSoft);
  // Read with `--dc-selection` as the fallback, so a page painted before this runs looks the same.
  set('selection-mark', theme.selectionMark);
  set('edge', theme.edge);
  set('edge-label-bg', theme.edgeLabelBg);
  set('code-bg', theme.codeBg);
  set('shadow', theme.shadow);
  // A style's canvas can move it (`render/style/scheme.ts`): the stylesheets' danger has to be the
  // same colour as the canvas's, and so does the mark a removed item is drawn in (`theme.dangerMark`).
  set('danger', theme.danger);
  set('danger-mark', theme.dangerMark);
  for (const [name, palette] of Object.entries(theme.accents)) {
    // No `-line`: nothing in CSS draws with an accent's line colour (connectors get it from the theme
    // object, in the display list).
    set(`accent-${name}-fill`, palette.fill);
    set(`accent-${name}-text`, palette.text);
    set(`accent-${name}-chip`, palette.chip);
  }
  // The overlays' own surfaces, by tone alone: whatever repainted this theme cannot reach them.
  for (const [name, value] of Object.entries(overlayVariables(theme.name))) root.style.setProperty(name, value);
  root.dataset.theme = theme.name;
  root.style.colorScheme = theme.name;
}

/** Takes back what `applyThemeVariables` put on an element, so it inherits its colours again. */
export function clearThemeVariables(root: HTMLElement): void {
  for (const name of [...root.style]) {
    if (name.startsWith('--dc-')) root.style.removeProperty(name);
  }
  delete root.dataset.theme;
  root.style.removeProperty('color-scheme');
}
