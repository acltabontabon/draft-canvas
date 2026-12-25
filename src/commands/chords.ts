import { ALT_SYMBOL, MOD_SYMBOL } from '../lib/platform';

/**
 * A key press as the keymap writes it down: the modifiers held, in one fixed order, then the key.
 * `mod+shift+e`, `alt+o`, `s`. `mod` is ⌘ on a Mac and Ctrl everywhere else, the same either-one
 * reading `EditorScreen`'s own key handling gives them.
 *
 * Pure and free of the registry: this is the spelling, not what any key does. What a chord runs is
 * `keymap.ts`; what the built-in keys do stays in `EditorScreen`'s `useKeyboard`.
 */
export type Chord = string;

type KeyLike = Pick<KeyboardEvent, 'key' | 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>;

/** Keys with a name rather than a character, as `KeyboardEvent.key` spells them. */
const NAMED_KEYS: Record<string, string> = {
  Enter: 'enter',
  Escape: 'escape',
  Tab: 'tab',
  ' ': 'space',
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
  Backspace: 'backspace',
  Delete: 'delete',
  Home: 'home',
  End: 'end',
  PageUp: 'pageup',
  PageDown: 'pagedown',
  ContextMenu: 'menu',
};

/** Punctuation by the physical key, for when a modifier changes the character it types. */
const CODE_PUNCTUATION: Record<string, string> = {
  Comma: ',',
  Period: '.',
  Slash: '/',
  Semicolon: ';',
  Quote: "'",
  Backquote: '`',
  Minus: '-',
  Equal: '=',
  Backslash: '\\',
  BracketLeft: '[',
  BracketRight: ']',
};

/** Not a key of their own. "Dead" is not here: ⌥E on a Mac starts an accent, and is still the E key. */
const MODIFIER_KEYS: ReadonlySet<string> = new Set(['Meta', 'Control', 'Alt', 'Shift', 'AltGraph', 'CapsLock', 'Fn', 'OS', 'Process']);

/**
 * The key of a press, apart from its modifiers. A letter or digit is read from the character typed,
 * so a keyboard laid out differently (AZERTY's A) names the key its owner sees; the physical key is
 * the fallback for when a modifier types something else (⌥O is "ø" on a Mac, ⇧1 is "!").
 */
function keyOf(event: KeyLike): string | null {
  if (MODIFIER_KEYS.has(event.key)) return null;
  const named = NAMED_KEYS[event.key];
  if (named) return named;
  if (/^F\d{1,2}$/.test(event.key)) return event.key.toLowerCase();
  if (/^[a-z0-9]$/i.test(event.key)) return event.key.toLowerCase();
  if (/^Key[A-Z]$/.test(event.code)) return event.code.slice(3).toLowerCase();
  if (/^Digit\d$/.test(event.code)) return event.code.slice(5);
  const byCode = CODE_PUNCTUATION[event.code];
  if (byCode) return byCode;
  // A punctuation key this table does not know, taken as typed when nothing changed what it types.
  if (!event.shiftKey && !event.altKey && /^[!-/:-@[-`{-~]$/.test(event.key)) return event.key;
  return null;
}

/**
 * The key a press names, spelled as `event.key` is. Where the layout types another script (Cyrillic,
 * Greek), or ⌥ turns a letter into a symbol, it is the key's own Latin letter: undo is still ⌘ and
 * the key that sits where Z does, rather than a shortcut that never answers.
 */
export function namedKey(event: KeyLike): string {
  return event.key.length === 1 && event.key > '\x7f' ? (keyOf(event) ?? event.key) : event.key;
}

/** The chord of a key event, or `null` while only modifiers are down. */
export function chordOf(event: KeyLike): Chord | null {
  const key = keyOf(event);
  if (!key) return null;
  return joinChord({ mod: event.metaKey || event.ctrlKey, alt: event.altKey, shift: event.shiftKey, key });
}

/** The modifiers held right now, as the tokens a shortcut is shown with: what a recorder echoes. */
export function heldModifiers(event: KeyLike): string[] {
  return [event.metaKey || event.ctrlKey ? MOD_SYMBOL : '', event.altKey ? ALT_SYMBOL : '', event.shiftKey ? 'Shift' : ''].filter(Boolean);
}

interface ChordParts {
  mod: boolean;
  alt: boolean;
  shift: boolean;
  key: string;
}

function joinChord({ mod, alt, shift, key }: ChordParts): Chord {
  return `${mod ? 'mod+' : ''}${alt ? 'alt+' : ''}${shift ? 'shift+' : ''}${key}`;
}

function splitChord(chord: Chord): ChordParts {
  // The key is whatever follows the last modifier; it may itself be "+".
  let rest = chord;
  const take = (prefix: string) => {
    if (!rest.startsWith(prefix) || rest.length === prefix.length) return false;
    rest = rest.slice(prefix.length);
    return true;
  };
  const mod = take('mod+');
  const alt = take('alt+');
  const shift = take('shift+');
  return { mod, alt, shift, key: rest };
}

/** How a key is shown on a key cap, where that is not just its capital letter. */
const KEY_LABELS: Record<string, string> = {
  enter: 'Enter',
  escape: 'Esc',
  tab: 'Tab',
  space: 'Space',
  up: '↑',
  down: '↓',
  left: '←',
  right: '→',
  backspace: 'Backspace',
  delete: 'Delete',
  home: 'Home',
  end: 'End',
  pageup: 'Page Up',
  pagedown: 'Page Down',
  menu: 'Menu',
  '-': '−',
};

/** The other way: a key cap as the registry writes one, back to the key. */
const LABEL_KEYS: Record<string, string> = {
  ...Object.fromEntries(Object.entries(KEY_LABELS).map(([key, label]) => [label, key])),
  // Zoom in is written with the character people look for, on the key that types it.
  '+': '=',
};

/**
 * A chord as the app shows shortcuts everywhere: key caps separated by spaces ("⌘ Shift E"), the
 * form `Command.shortcut` is written in, so one renderer draws built-in and chosen keys alike.
 */
export function shortcutOfChord(chord: Chord): string {
  const { mod, alt, shift, key } = splitChord(chord);
  const cap = KEY_LABELS[key] ?? (/^f\d{1,2}$/.test(key) ? key.toUpperCase() : key.length === 1 ? key.toUpperCase() : key);
  return [mod ? MOD_SYMBOL : '', alt ? ALT_SYMBOL : '', shift ? 'Shift' : '', cap].filter(Boolean).join(' ');
}

/**
 * A shortcut as the registry writes it ("⌘ Shift E", "Shift 1", "?") as a chord, or `null` for one
 * that is not a single press of keys this module can name.
 */
export function chordOfShortcut(shortcut: string): Chord | null {
  const parts: ChordParts = { mod: false, alt: false, shift: false, key: '' };
  for (const token of shortcut.split(' ')) {
    if (token === '⌘' || token === 'Ctrl') parts.mod = true;
    else if (token === '⌥' || token === 'Alt') parts.alt = true;
    else if (token === 'Shift') parts.shift = true;
    else if (parts.key) return null;
    else if (token === '?') {
      // The character, not a key of its own: Shift and the slash key.
      parts.shift = true;
      parts.key = '/';
    } else parts.key = LABEL_KEYS[token] ?? (/^F\d{1,2}$/.test(token) ? token.toLowerCase() : token.length === 1 ? token.toLowerCase() : '');
  }
  return parts.key ? joinChord(parts) : null;
}

/** Keys that move, confirm, cancel or erase wherever they are pressed; no command may take them. */
const STRUCTURAL_KEYS: ReadonlySet<string> = new Set([
  'enter', 'escape', 'tab', 'space', 'up', 'down', 'left', 'right', 'backspace', 'delete', 'home', 'end', 'pageup', 'pagedown', 'menu',
]);

/** ⌘ with these is the clipboard, undo and select all: gestures the browser itself takes part in. */
const EDITING_KEYS: ReadonlySet<string> = new Set(['c', 'x', 'v', 'a', 'z', 'y']);

/** ⌘ with these belongs to the window: new, open, save, close, print, reload, the address bar. */
const WINDOW_KEYS: ReadonlySet<string> = new Set(['n', 'o', 's', 'w', 'q', 't', 'r', 'l', 'p', 'm', ',']);

/** Function keys a browser acts on before the page hears them, or that mean one thing everywhere. */
const SYSTEM_FUNCTION_KEYS: ReadonlySet<string> = new Set(['f1', 'f2', 'f5', 'f11', 'f12']);

/**
 * Why `chord` cannot be given to a command, in a sentence that completes "⌘W …"; `null` when it can.
 *
 * Kept short on purpose. These are the keys whose meaning is not a command's to give away: the ones
 * every list, field and dialog relies on, the gestures the browser shares (copy, paste, undo), the
 * window's own, and the few the canvas reads by hand. Everything else is the person's to assign,
 * bare letters included: that is how the shapes' own keys work.
 */
export function reservedReason(chord: Chord): string | null {
  const { mod, alt, shift, key } = splitChord(chord);
  if (STRUCTURAL_KEYS.has(key)) return 'moves, confirms or erases everywhere, so it stays as it is.';
  if (SYSTEM_FUNCTION_KEYS.has(key) || (key === 'f10' && shift)) return 'is kept by the browser or the system.';
  if (key === '[' || key === ']') return 'steps through the next-shape suggestions.';
  if (key === 'g' && !mod) return 'follows a linked junction, and comes back.';
  if (key === '/' && shift && !mod && !alt) return 'opens the list of shortcuts.';
  if (mod && !alt) {
    if (key === 'k' && !shift) return 'opens this list.';
    if (EDITING_KEYS.has(key)) return 'is copy, paste, undo or select all, which keep their keys.';
    if (key === '=' || key === '-' || key === '0') return 'zooms, here and in the browser.';
    if (WINDOW_KEYS.has(key) || /^[1-9]$/.test(key)) return 'is kept by the browser or the system.';
    // ⌘H hides the app on a Mac and never reaches the page.
    if (key === 'h' && MOD_SYMBOL === '⌘' && !shift) return 'is kept by the browser or the system.';
  }
  return null;
}
