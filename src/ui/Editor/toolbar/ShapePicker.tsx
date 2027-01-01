import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  anchorsForRect,
  placementTransform,
  resolvePlacement,
  type PlacementPoint,
} from '../../../canvas/popoverPlacement';
import { ARROW_TOOL, DEV_PRESETS, goesBy, namesArrow, PRESETS, searchPresets, type Preset } from '../../../lib/presets';
import { isEditableTarget, isImeKeyEvent } from '../../../lib/isEditableTarget';
import { MOD_SYMBOL, plainShortcut } from '../../../lib/platform';
import { useTechnologyIcon } from '../../../canvas/useTechnologyIcon';
import { GENERIC_TECHNOLOGY_ICON } from '../../../nodes/technology';
import { conceptShapes, PICTURED_SERVICES } from '../../../lib/conceptPresets';
import { technologyShapes } from './technologyShapes';
import { dragOut } from './dragOut';
import { ToolGlyph } from '../../common/ToolGlyph';
import { shownShortcut } from '../../../commands/keymap';

interface ShapePickerProps {
  /** The trigger's own rect, so the panel hangs off the button rather than off a bare point. */
  anchorRect: DOMRect;
  /** The trigger itself: a press on it is its own toggle, not an "outside" press. */
  trigger: HTMLElement | null;
  /** The tool in hand, marked in the list. */
  armedId: string | null;
  /** `by`: Enter in the list, or a click on a row. */
  onPick: (preset: Preset, by: 'keyboard' | 'pointer') => void;
  onArrow: (by: 'keyboard' | 'pointer') => void;
  /** A shape is being dragged off the list and onto the canvas. */
  onDragOut: () => void;
  onDismiss: () => void;
}

/** What the list holds: shapes, and the Arrow, which is picked up here but never placed. */
type Row = Preset | typeof ARROW_TOOL;
const isArrow = (row: Row): row is typeof ARROW_TOOL => row === ARROW_TOOL;

/** Same identity trick as `ToolbarMenu`: the anchor is already in screen coordinates. */
const identity = (point: PlacementPoint) => point;
const CLEARANCES = { gap: 8, top: 8, bottom: 12, left: 8, right: 8 };

/** A heading over its rows. `tiles`: pictures and names two abreast, for things told apart by how they look. */
interface Section {
  title: string;
  presets: Row[];
  tiles?: true;
}

const TILES_ABREAST = 2;

// What is only to be had here comes first. Text, a Note and a Boundary have buttons of their own a
// hand's width away, so they are last: above the others, they left an arrow or a cloud out of sight.
const GROUPS: Section[] = [
  { title: 'Connect', presets: [ARROW_TOOL] },
  { title: 'Architecture', presets: DEV_PRESETS },
  { title: 'Kinds of service', presets: PICTURED_SERVICES, tiles: true },
  { title: 'Annotate', presets: PRESETS },
];

/**
 * The row a press of ↑ or ↓ goes to, from the one at `at`: the next line down, in the same column
 * where that line has one. A list of plain rows is one column, so there it is the next row.
 */
function lineFrom(sections: readonly Section[], at: number, by: 1 | -1): number {
  const lines: { start: number; length: number }[] = [];
  let start = 0;
  for (const section of sections) {
    const abreast = section.tiles ? TILES_ABREAST : 1;
    for (let i = 0; i < section.presets.length; i += abreast) lines.push({ start: start + i, length: Math.min(abreast, section.presets.length - i) });
    start += section.presets.length;
  }
  const line = lines.findIndex((entry) => at < entry.start + entry.length);
  const next = lines[line + by];
  if (!next) return at;
  return next.start + Math.min(at - lines[line]!.start, next.length - 1);
}

/** The tile beside the one at `at`, in reading order, or `at` where there is none. */
function alongTiles(sections: readonly Section[], at: number, by: 1 | -1): number {
  let start = 0;
  for (const section of sections) {
    const end = start + section.presets.length;
    if (at < end) return section.tiles && at + by >= start && at + by < end ? at + by : at;
    start = end;
  }
  return at;
}

/**
 * Every shape, by name.
 *
 * The rail keeps only what a diagram reaches for constantly, as pictures. This is where the rest
 * live — and where all of them are spelled out: the picture, the name, a line on what it is for,
 * and its key. So a rail that got shorter did not get harder to read: nothing is reachable only by
 * guessing what a glyph means, and a word typed here finds a shape by any of the names people use
 * for it ("cache", "user", "topic"), the same ones ⌘K knows.
 *
 * The name of a thing finds the shape and kind it is (`conceptShapes`): "load balancer" is a Service
 * set to Load Balancer, "tls" an Artifact that is a TLS certificate. Typing is how those are reached.
 * The services with a drawing of their own are pictured at the foot of the list as well: somebody
 * who wants a cloud knows what it looks like, and not that it is a kind of Service here.
 *
 * A technology's name finds the shape that technology is (`technologyShapes`): "kafka" offers a
 * Queue that arrives as an Apache Kafka topic, logo and all — so "how do I draw Redis?" is answered
 * by typing Redis.
 *
 * An arrow is no shape, and here is where people look for one all the same: it has a row, found by
 * whatever they call it ("line", "connector"), and picking it takes the Arrow tool in hand.
 *
 * Structurally `ToolbarMenu` with a search field, rather than that menu grown a second mode: its
 * rows are commands that run and close, these are a filtered list driven from a text field.
 */
export function ShapePicker({ anchorRect, trigger, armedId, onPick, onArrow, onDragOut, onDismiss }: ShapePickerProps) {
  const panel = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [highlight, setHighlight] = useState(0);
  const [measuredSize, setMeasuredSize] = useState({ width: 0, height: 0 });

  // oxlint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const rect = panel.current?.getBoundingClientRect();
    if (!rect) return;
    if (rect.width > 0 && rect.height > 0 && (rect.width !== measuredSize.width || rect.height !== measuredSize.height)) {
      setMeasuredSize({ width: rect.width, height: rect.height });
    }
  });

  useLayoutEffect(() => {
    input.current?.focus();
  }, []);

  const searching = query.trim().length > 0;
  // Browsing keeps the two families apart; a search is one list, best match first.
  const sections = useMemo((): Section[] => {
    if (!searching) return GROUPS;
    // A shape named what was typed comes first; then the technologies it names, which are a more
    // exact answer than a shape that merely lists the word among its other names ("kafka" is an
    // Apache Kafka topic before it is any Queue).
    const first = query.trim().toLowerCase().split(/\s+/)[0]!;
    const shapes = searchPresets(query);
    const named = shapes.filter((preset) => preset.label.toLowerCase().includes(first));
    // Then the things that go by that name ("load balancer", "certificate"): a shape already set
    // to the kind it is, which is a better answer than the family it belongs to.
    const concepts = conceptShapes(query);
    return [
      { title: '', presets: named },
      { title: '', presets: namesArrow(query) ? [ARROW_TOOL] : [] },
      { title: named.length === 0 ? '' : 'By name', presets: concepts },
      { title: 'Technologies', presets: technologyShapes(query, { guess: named.length === 0 && concepts.length === 0 && !shapes.some((preset) => goesBy(preset, query)) }) },
      { title: named.length === shapes.length && concepts.length === 0 ? '' : 'Shapes', presets: shapes.filter((preset) => !named.includes(preset)) },
    ].filter((section) => section.presets.length > 0);
  }, [searching, query]);
  const flat = useMemo(() => sections.flatMap((section) => section.presets), [sections]);
  const at = Math.min(highlight, Math.max(0, flat.length - 1));

  // Moved by a key, the highlight may be out of sight; by the pointer it never is, and a list that
  // moved under the pointer would put it on another row.
  const byKey = useRef(false);
  useLayoutEffect(() => {
    if (!byKey.current) return;
    byKey.current = false;
    // Optional call: jsdom has no scrollIntoView.
    const row = panel.current?.querySelector<HTMLElement>('[data-highlighted="true"]');
    if (at === 0) panel.current?.querySelector('.dc-shape-picker-list')?.scrollTo?.({ top: 0 });
    else row?.scrollIntoView?.({ block: 'nearest' });
  }, [at]);

  const choose = (row: Row, by: 'keyboard' | 'pointer') => (isArrow(row) ? onArrow(by) : onPick(row, by));
  const latest = useRef({ flat, sections, at, choose, onDismiss });
  latest.current = { flat, sections, at, choose, onDismiss };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const { flat, sections, at, choose, onDismiss } = latest.current;
      // While it's open the picker owns bare keys, like the menus beside it: a letter is a search,
      // never a shape dropped behind the panel. ⌘ chords still reach the editor.
      if (!event.metaKey && !event.ctrlKey && !isEditableTarget(event.target)) event.stopPropagation();
      switch (event.key) {
        case 'Escape':
          event.stopPropagation();
          onDismiss();
          return;
        case 'Tab':
          event.preventDefault();
          onDismiss();
          return;
        case 'ArrowDown':
          event.preventDefault();
          byKey.current = true;
          setHighlight(lineFrom(sections, at, 1));
          return;
        case 'ArrowUp':
          event.preventDefault();
          byKey.current = true;
          setHighlight(lineFrom(sections, at, -1));
          return;
        case 'ArrowLeft':
        case 'ArrowRight': {
          // Along the tiles, where the field holds no words for the caret to move through.
          const to = input.current?.value ? at : alongTiles(sections, at, event.key === 'ArrowRight' ? 1 : -1);
          if (to === at) return;
          event.preventDefault();
          byKey.current = true;
          setHighlight(to);
          return;
        }
        case 'Enter': {
          // Composing (an IME's Enter confirms the word, not the choice).
          if (isImeKeyEvent(event)) return;
          event.preventDefault();
          const row = flat[at];
          if (row) choose(row, 'keyboard');
          return;
        }
        case 'k':
        case 'K':
          // ⌘K opens the palette: step aside rather than stay open under it.
          if (event.metaKey || event.ctrlKey) onDismiss();
          return;
        default:
          return;
      }
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (trigger?.contains(target)) return;
      if (panel.current && !panel.current.contains(target)) latest.current.onDismiss();
    };
    const onResize = () => latest.current.onDismiss();
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('resize', onResize);
    // Deferred so the click that opened the picker isn't itself the outside-click that closes it.
    const id = window.setTimeout(() => window.addEventListener('pointerdown', onPointerDown), 0);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('pointerdown', onPointerDown);
      window.clearTimeout(id);
    };
  }, [trigger]);

  const anchors = anchorsForRect({ x: anchorRect.x, y: anchorRect.y, width: anchorRect.width, height: anchorRect.height });
  const placement = resolvePlacement('below', anchors, identity, measuredSize, CLEARANCES);
  const transform = placementTransform(placement, anchors, measuredSize, CLEARANCES, identity, identity);

  return (
    <div
      ref={panel}
      className="dc-context-menu dc-shape-picker"
      role="dialog"
      aria-label="All shapes"
      style={{ transform }}
      // Keep the caret in the search field: a press on a row or a heading is not a focus move.
      onPointerDown={(event) => {
        if (event.target !== input.current) event.preventDefault();
      }}
    >
      <input
        ref={input}
        type="text"
        className="dc-shape-picker-search"
        role="combobox"
        aria-label="Search shapes"
        aria-expanded="true"
        aria-controls="dc-shape-picker-list"
        aria-activedescendant={flat[at] ? `dc-shape-option-${flat[at].id}` : undefined}
        aria-autocomplete="list"
        placeholder="Search shapes — try “cloud” or “kafka”"
        autoComplete="off"
        spellCheck={false}
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setHighlight(0);
        }}
      />
      <div id="dc-shape-picker-list" className="dc-shape-picker-list" role="listbox" aria-label="Shapes">
        {sections.map((section) => (
          <div key={section.title || section.presets[0]!.id} role="group" aria-label={section.title || 'Shapes'} data-tiles={section.tiles}>
            {section.title && <div className="dc-shape-picker-heading" aria-hidden="true">{section.title}</div>}
            {section.presets.map((preset) => {
              const row = flat.indexOf(preset);
              return (
                <div
                  key={preset.id}
                  id={`dc-shape-option-${preset.id}`}
                  role="option"
                  aria-selected={row === at}
                  className="dc-context-menu-item dc-shape-option"
                  data-highlighted={row === at ? 'true' : undefined}
                  data-armed={preset.id === armedId ? 'true' : undefined}
                  onPointerMove={() => {
                    if (latest.current.at !== row) setHighlight(row);
                  }}
                  onPointerDown={(event) => {
                    // A finger dragged over the list scrolls it.
                    if (!isArrow(preset) && event.pointerType !== 'touch') dragOut(event, preset, onDragOut);
                  }}
                  onClick={() => choose(preset, 'pointer')}
                >
                  <span className="dc-shape-option-glyph" aria-hidden="true">
                    {isArrow(preset) ? <ToolGlyph id={preset.id} /> : preset.technology ? <TechnologyLogo technology={preset.technology} /> : <ToolGlyph id={preset.glyph ?? preset.id} />}
                  </span>
                  <span className="dc-toolbar-menu-text">
                    <span className="dc-context-menu-title">{preset.label}</span>
                    {!section.tiles && <span className="dc-toolbar-menu-detail">{preset.hint}</span>}
                  </span>
                  {shownShortcut(`add-${preset.id}`, preset.shortcut || undefined) && (
                    <span className="dc-context-menu-kbd" aria-hidden="true">
                      <kbd>{plainShortcut(shownShortcut(`add-${preset.id}`, preset.shortcut || undefined)!)}</kbd>
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        ))}
        {flat.length === 0 && (
          <p className="dc-shape-picker-empty" role="status">
            No shape or technology goes by “{query.trim()}”. {MOD_SYMBOL}K searches everything else.
          </p>
        )}
      </div>
      <p className="dc-shape-picker-foot">Or press a shape’s key over the canvas.</p>
    </div>
  );
}

/** A technology's own logo, loaded the way the canvas loads it; the neutral mark until it arrives. */
function TechnologyLogo({ technology }: { technology: string }) {
  const icon = useTechnologyIcon(technology) ?? GENERIC_TECHNOLOGY_ICON;
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d={icon.path} fill="currentColor" />
    </svg>
  );
}
