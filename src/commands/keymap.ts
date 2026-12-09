import { useSyncExternalStore } from 'react';
import { readPreference, removePreference, writePreference } from '../lib/preferences';
import { chordOfShortcut, reservedReason, shortcutOfChord, type Chord } from './chords';
import { commandTitle, shortcutCatalog } from './shortcutLookup';
import type { CommandGroup } from './types';

/**
 * The keys a person has given to commands themselves, on this device.
 *
 * A chosen key is a command id beside a chord, and nothing else: pressing the chord runs that command
 * out of the registry's catalogue for that moment (`run.ts`), exactly as picking it in ⌘K would, so a
 * key can never do something the palette would not offer. The built-in keys are not rewritten; they
 * stay where they are bound (`EditorScreen`'s `useKeyboard`), which asks this module two things
 * before it acts: whether the chord is someone's chosen key, and whether it is a built-in key whose
 * command has since been given another.
 *
 * - Giving a command a key moves it: its built-in key stops answering (`isReleased`).
 * - Giving a command a key another command has takes it: the other is left without one, or goes
 *   back to its built-in key if the one taken was itself chosen.
 * - A built-in key that is reserved (`chords.ts`: Enter, ⌘C, ⌘Z…) is never released, so a command
 *   that lives on one gains the chosen key beside it.
 *
 * Stored through `preferences.ts`, one slot per key ("chord command-id"), like the palette's recents:
 * that file caps a value at 64 characters. Never synced, never per-diagram, and never anything a
 * person typed into a diagram: command ids and key names only.
 */

export interface KeyBinding {
  id: string;
  chord: Chord;
}

/** More than anyone remembers, few enough to read back at startup in one pass. */
export const KEYMAP_LIMIT = 40;
const SLOT_KEY = (slot: number) => `shortcut.${slot}`;
/** `preferences.ts` drops anything longer without a word; a key that cannot be kept is refused here instead. */
const MAX_SLOT_LENGTH = 64;

/**
 * Built-in keys that answer for a command beside the one it is shown with: ⌘E opens Export as ⌘⇧E
 * does. Moving the command moves both.
 */
const ALIASES: Record<string, readonly Chord[]> = { export: ['mod+e'] };

let bindings: KeyBinding[] | null = null;
let byId = new Map<string, Chord>();
let byChord = new Map<Chord, string>();
let version = 0;
const listeners = new Set<() => void>();

function load(): KeyBinding[] {
  if (bindings) return bindings;
  const read: KeyBinding[] = [];
  for (let slot = 0; slot < KEYMAP_LIMIT; slot += 1) {
    const value = readPreference(SLOT_KEY(slot));
    if (!value) break;
    const space = value.indexOf(' ');
    const chord = value.slice(0, space);
    const id = value.slice(space + 1);
    // Written by an older build, or by hand: a key that may no longer be given is not honoured.
    if (space <= 0 || !id || reservedReason(chord) || read.some((entry) => entry.id === id || entry.chord === chord)) continue;
    read.push({ id, chord });
  }
  index(read);
  return read;
}

function index(next: KeyBinding[]): void {
  bindings = next;
  byId = new Map(next.map((entry) => [entry.id, entry.chord]));
  byChord = new Map(next.map((entry) => [entry.chord, entry.id]));
}

function save(next: KeyBinding[]): void {
  index(next);
  next.forEach((entry, slot) => writePreference(SLOT_KEY(slot), `${entry.chord} ${entry.id}`));
  // Every slot past the last: a slot skipped on reading (a key no longer allowed) must not come back.
  for (let slot = next.length; slot < KEYMAP_LIMIT; slot += 1) removePreference(SLOT_KEY(slot));
  version += 1;
  for (const listener of listeners) listener();
}

/** The built-in keys by chord, from the registry's own catalogue; built once. */
let defaults: { owner: Map<Chord, string>; chord: Map<string, Chord> } | null = null;

function builtIn() {
  if (defaults) return defaults;
  const owner = new Map<Chord, string>();
  const chord = new Map<string, Chord>();
  for (const [id, entry] of shortcutCatalog()) {
    const own = chordOfShortcut(entry.shortcut);
    if (!own) continue;
    chord.set(id, own);
    owner.set(own, id);
    for (const alias of ALIASES[id] ?? []) owner.set(alias, id);
  }
  defaults = { owner, chord };
  return defaults;
}

/** The keys chosen on this device, in the order they were given. */
export function chosenKeys(): readonly KeyBinding[] {
  return load();
}

export function hasChosenKeys(): boolean {
  return load().length > 0;
}

/** The key the person gave `id`, if they gave it one. */
export function chosenKeyFor(id: string): Chord | undefined {
  load();
  return byId.get(id);
}

/** The command the person gave `chord` to. */
export function commandForChord(chord: Chord): string | undefined {
  load();
  return byChord.get(chord);
}

/**
 * A built-in key whose command now answers to a key of the person's choosing instead. The editor's
 * own handling stands down for it, and it does nothing, rather than falling through to the browser
 * (a released ⌘D would bookmark the page).
 */
export function isReleased(chord: Chord): boolean {
  if (load().length === 0) return false;
  const owner = builtIn().owner.get(chord);
  return owner !== undefined && byId.has(owner) && reservedReason(chord) === null;
}

/**
 * Whether `id`'s built-in key is still its own: not moved by the person, and not taken for another
 * command. For the few built-in keys bound outside `useKeyboard` (Find and replace), which ask
 * before they act.
 */
export function builtInKeyStands(id: string): boolean {
  if (load().length === 0) return true;
  if (byId.has(id)) return false;
  const chord = builtIn().chord.get(id);
  return !chord || !byChord.has(chord);
}

/**
 * The shortcut to show for a command: the chosen key, else its built-in one (`fallback`, the
 * registry's own `shortcut`) unless that has been given to something else.
 */
export function shownShortcut(id: string, fallback: string | undefined): string | undefined {
  if (load().length === 0) return fallback;
  const chosen = byId.get(id);
  if (chosen) return shortcutOfChord(chosen);
  if (!fallback) return undefined;
  const chord = chordOfShortcut(fallback);
  return chord && byChord.has(chord) ? undefined : fallback;
}

/** `shownShortcut` for a command known only by its id: toolbars, tooltips, the shortcuts sheet. */
export function keysFor(id: string): string | undefined {
  return shownShortcut(id, shortcutCatalog().get(id)?.shortcut);
}

/** A name for `id` where there is no command at hand to read it from: its title, or its id in words. */
export function titleOf(id: string): string {
  const title = commandTitle(id);
  if (title) return title;
  const words = id.replace(/-/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export interface KeyOwner {
  id: string;
  title: string;
}

/** The command `chord` runs today, other than `id`: what giving `id` this key would take it from. */
export function ownerOf(chord: Chord, id: string): KeyOwner | null {
  load();
  const chosen = byChord.get(chord);
  if (chosen) return chosen === id ? null : { id: chosen, title: titleOf(chosen) };
  const owner = builtIn().owner.get(chord);
  // A command that has been moved off its built-in key has left the key free.
  if (!owner || owner === id || byId.has(owner)) return null;
  return { id: owner, title: titleOf(owner) };
}

/** Groups whose rows are places, searches or files rather than things to do. */
const UNKEYED_GROUPS: ReadonlySet<CommandGroup> = new Set(['recent', 'jump', 'elsewhere', 'starter', 'data', 'pattern']);

/**
 * Whether a row may be given a key. A command with a stable id of its own may: one named for an
 * element of this diagram (`jump-node:…`, `present-flow:…`, `flow-trace-…`) would mean nothing in the
 * next one, and a picker's option has no id outside its picker.
 */
export function canHaveKey(command: { id: string; group?: CommandGroup }): boolean {
  if (!command.group || UNKEYED_GROUPS.has(command.group)) return false;
  if (command.id.includes(':') || command.id.startsWith('flow-trace-')) return false;
  return true;
}

export type AssignResult = { ok: true } | { ok: false; reason: string };

/**
 * Gives `id` the key `chord`, taking it from whichever command had it. The command's own built-in
 * key, chosen again, puts it back as it was.
 */
export function assignKey(id: string, chord: Chord): AssignResult {
  const reserved = reservedReason(chord);
  if (reserved) return { ok: false, reason: `${shortcutOfChord(chord)} ${reserved}` };
  if (`${chord} ${id}`.length > MAX_SLOT_LENGTH) return { ok: false, reason: 'That command cannot be given a key.' };
  const kept = load().filter((entry) => entry.id !== id && entry.chord !== chord);
  const next = builtIn().chord.get(id) === chord ? kept : [...kept, { id, chord }];
  if (next.length > KEYMAP_LIMIT) return { ok: false, reason: `That is ${KEYMAP_LIMIT} keys of your own, which is as many as are kept. Reset one first.` };
  save(next);
  return { ok: true };
}

/** Puts `id` back on its built-in key, or leaves it with none if it never had one. */
export function resetKey(id: string): void {
  const kept = load().filter((entry) => entry.id !== id);
  if (kept.length !== load().length) save(kept);
}

export function resetAllKeys(): void {
  if (load().length > 0) save([]);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Re-renders when a key is given or reset, and returns a number that changes with it (a memo's
 * dependency). The keymap itself is read through the functions above, at render.
 */
export function useKeymap(): number {
  return useSyncExternalStore(subscribe, () => version, () => version);
}

/** Tests only: forget what was read, so the next call reads the (mocked) preferences again. */
export function forgetKeymapForTests(): void {
  bindings = null;
  byId = new Map();
  byChord = new Map();
  defaults = null;
}
