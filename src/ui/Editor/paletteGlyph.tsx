import type { Command, CommandGroup, CommandOption } from '../../commands/types';
import { useThemeValue } from '../../theme/useTheme';
import { Icon, type IconName } from '../common/Icon';
import { ToolGlyph } from './toolbar/ToolGlyph';

/**
 * What leads a ⌘K row, so the eye tells a thing to make from a place to go from something to do
 * before it reads a word. A shape is the shape itself in miniature, the toolbar's own drawing
 * (`ToolGlyph`): a creation command shows what it makes, a jump shows the shape it goes to.
 * Everything else takes one of the app's stroked icons for the kind of action it is. No new
 * pictures: both sets are the ones the toolbar and the menus already use.
 */

/** Commands whose icon says more than their group's would. Anything not here takes its group's. */
const BY_ID: Record<string, IconName> = {
  undo: 'undo',
  redo: 'redo',
  copy: 'copy',
  cut: 'copy',
  paste: 'copy',
  duplicate: 'copy',
  delete: 'trash',
  'copy-image': 'image',
  'copy-svg': 'image',
  'copy-share-link': 'link',
  'copy-session-link': 'link',
  export: 'export',
  'export-selection': 'export',
  'use-in-docs': 'docs',
  'open-docs': 'docs',
  about: 'info',
  shortcuts: 'keyboard',
  settings: 'sliders',
  'history-settings': 'timeline',
  appearance: 'palette',
  recolour: 'palette',
  'style-apply': 'palette',
  collaborate: 'people',
  'collaboration-settings': 'people',
  'join-session': 'people',
  'find-replace': 'search',
  outline: 'listBullet',
  checks: 'check',
  'check-layout': 'check',
  tidy: 'refresh',
  'tidy-connections': 'refresh',
  straighten: 'refresh',
  'make-room': 'distributeX',
  'arrange-selection': 'grid',
  'connect-to': 'link',
  'edit-text': 'pencil',
  'look-inside': 'down',
  'back-out': 'up',
  'back-out-all': 'up',
  spotlight: 'highlight',
  'focus-exit': 'close',
  'lock-position': 'lock',
  'unlock-position': 'unlock',
  group: 'layers',
  ungroup: 'layers',
  'align-left': 'shapesLeft',
  'align-right': 'shapesRight',
  'align-top': 'shapesTop',
  'align-bottom': 'shapesBottom',
  'align-center-x': 'shapesCenterX',
  'align-center-y': 'shapesCenterY',
  'distribute-x': 'distributeX',
  'distribute-y': 'distributeY',
  'view-only': 'lock',
  'browse-starters': 'layers',
  'try-example': 'layers',
  'sources-connect': 'folder',
  sources: 'folder',
  'sources-review': 'refresh',
  present: 'present',
  'present-flow': 'present',
  'seq-present': 'present',
  'present-exit': 'close',
  'step-next': 'flowNext',
  'step-previous': 'flowPrevious',
  'flow-next': 'flowNext',
  'flow-previous': 'flowPrevious',
  'edge-reverse': 'swap',
  'edge-response': 'reply',
  'trace-cancel': 'close',
  'show-all-commands': 'more',
};

/**
 * Commands that make or become a shape, without being "Add <shape>" themselves: the row leads with
 * that shape. The registry sets `glyph` where the shape is the command's whole point; these are the
 * few where it is only part of it.
 */
const SHAPE_BY_ID: Record<string, string> = {
  'add-data-store': 'database',
  'add-consumer': 'service',
  'add-dead-letter-queue': 'queue',
  'attach-note': 'note',
  'attach-code': 'code',
  'turn-into-service': 'service',
  'turn-into-database': 'database',
  'turn-into-queue': 'queue',
  'turn-into-actor': 'actor',
  'turn-into-component': 'component',
  'sequence-from-selection': 'sequence',
};

const BY_GROUP: Record<CommandGroup, IconName> = {
  recent: 'timeline',
  // Never read: what acts on the selection leads with the toolbar's Select arrow (`shapeFor`).
  selection: 'forward',
  connector: 'link',
  create: 'plus',
  starter: 'layers',
  data: 'layers',
  pattern: 'layers',
  flow: 'flow',
  openPoints: 'pin',
  jump: 'forward',
  elsewhere: 'file',
  view: 'overview',
  canvas: 'grid',
};

/** The icon for a row that is not a shape. A family shares one: every Arrange is the grid, every zoom the frame. */
function iconFor(entry: CommandOption | Command): IconName {
  const named = BY_ID[entry.id];
  if (named) return named;
  if (entry.id.startsWith('arrange')) return 'grid';
  if (entry.id.startsWith('zoom-') || entry.id.startsWith('fit')) return 'fullscreen';
  if ('destination' in entry && entry.destination === 'flow') return 'flow';
  // A connector you can jump to: the one jump row that is not a shape or a flow.
  if (entry.id.startsWith('jump-edge:')) return 'link';
  return 'group' in entry && entry.group ? BY_GROUP[entry.group] : 'forward';
}

/** The toolbar drawing a row leads with, when it has one: a shape, or the Select arrow for what acts on the selection. */
function shapeFor(entry: CommandOption | Command): string | undefined {
  if (entry.glyph) return entry.glyph;
  const shape = SHAPE_BY_ID[entry.id];
  if (shape) return shape;
  return !BY_ID[entry.id] && 'group' in entry && entry.group === 'selection' ? 'select' : undefined;
}

export function PaletteGlyph({ entry }: { entry: CommandOption | Command }) {
  const theme = useThemeValue();
  const shape = shapeFor(entry);
  if (entry.swatch) {
    return (
      <span className="dc-palette-glyph" aria-hidden="true">
        <span className="dc-palette-swatch" style={{ background: theme.accents[entry.swatch].chip }} />
      </span>
    );
  }
  return (
    <span className="dc-palette-glyph" aria-hidden="true">
      {shape ? <ToolGlyph id={shape} /> : <Icon name={iconFor(entry)} size={16} />}
    </span>
  );
}
