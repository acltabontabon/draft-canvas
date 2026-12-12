/*
 * Where someone is in About, and how they got there. About, What's New and Release History are
 * three sections of one place, a press apart in its heading; a release's own page is reached from
 * What's New or from the history and goes back to whichever it came from, at the line it was left
 * on, with the history's search as it was. Pure: the dialog holds this and nothing else about
 * where it is, so every move can be read here and tested without drawing anything.
 */

export type Section = 'about' | 'whats-new' | 'history';

export type Place = { kind: Section } | { kind: 'release'; version: string; from: Exclude<Section, 'about'> };

export interface Journey {
  place: Place;
  /** How far each section was scrolled when it was last left. */
  scroll: Partial<Record<Section, number>>;
  /** The history's search, kept for as long as About is open. */
  query: string;
  /** Which way the last move went: deeper, back out, or across to another section. */
  direction: 'forward' | 'back' | 'across';
  /** The release just come back from: its row is where the eye, and focus, return to. */
  returnedFrom: string | null;
}

export type Move =
  /** A section's own name was pressed. */
  | { type: 'go'; section: Section; scrollTop: number }
  /** A release was chosen from the section on screen. */
  | { type: 'open'; version: string; scrollTop: number }
  /** The next or the previous release, from a release's own page. */
  | { type: 'turn'; version: string }
  | { type: 'back' }
  | { type: 'search'; query: string };

export const SECTIONS: { id: Section; label: string }[] = [
  { id: 'about', label: 'About' },
  { id: 'whats-new', label: 'What’s New' },
  { id: 'history', label: 'Release History' },
];

export function startJourney(section: Section = 'about'): Journey {
  return { place: { kind: section }, scroll: {}, query: '', direction: 'across', returnedFrom: null };
}

/** The section a place belongs to: a release's page is still part of where it was opened from. */
export function sectionOf(place: Place): Section {
  return place.kind === 'release' ? place.from : place.kind;
}

/** How far the place on screen should be scrolled: a section where it was left, a release at its top. */
export function scrollOf(journey: Journey): number {
  return journey.place.kind === 'release' ? 0 : (journey.scroll[journey.place.kind] ?? 0);
}

export function travel(journey: Journey, move: Move): Journey {
  const { place } = journey;
  switch (move.type) {
    case 'go': {
      if (place.kind === move.section) return journey;
      // From a release, its own section's name is the way back, to the line that was left.
      if (place.kind === 'release') {
        return place.from === move.section
          ? { ...journey, place: { kind: move.section }, direction: 'back', returnedFrom: place.version }
          : { ...journey, place: { kind: move.section }, direction: 'across', returnedFrom: null };
      }
      return { ...journey, place: { kind: move.section }, scroll: { ...journey.scroll, [place.kind]: move.scrollTop }, direction: 'across', returnedFrom: null };
    }
    case 'open': {
      if (place.kind === 'about') return journey;
      if (place.kind === 'release') return { ...journey, place: { ...place, version: move.version }, direction: 'forward', returnedFrom: null };
      return {
        ...journey,
        place: { kind: 'release', version: move.version, from: place.kind },
        scroll: { ...journey.scroll, [place.kind]: move.scrollTop },
        direction: 'forward',
        returnedFrom: null,
      };
    }
    case 'turn':
      return place.kind === 'release' ? { ...journey, place: { ...place, version: move.version }, direction: 'across', returnedFrom: null } : journey;
    case 'back':
      return place.kind === 'release' ? { ...journey, place: { kind: place.from }, direction: 'back', returnedFrom: place.version } : journey;
    case 'search':
      // A new search is a new list: it starts at its top, not where the old one was scrolled to.
      return move.query === journey.query ? journey : { ...journey, query: move.query, scroll: { ...journey.scroll, history: 0 } };
  }
}

/** What the way back says, or null where there is nowhere to go back to. */
export function backLabel(place: Place): string | null {
  if (place.kind !== 'release') return null;
  return place.from === 'history' ? 'Release History' : 'What’s New';
}

/** The dialog's accessible name: where someone is, said once. */
export function placeName(place: Place): string {
  switch (place.kind) {
    case 'about':
      return 'About Draft Canvas';
    case 'whats-new':
      return 'What’s New';
    case 'history':
      return 'Release History';
    case 'release':
      return `Version ${place.version} release notes`;
  }
}
