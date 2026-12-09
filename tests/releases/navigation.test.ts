import { describe, expect, it } from 'vitest';
import { backLabel, placeName, scrollOf, sectionOf, startJourney, travel, type Journey, type Move } from '../../src/releases/navigation';

/** A journey after a run of moves. */
const after = (moves: Move[], from: Journey = startJourney()) => moves.reduce(travel, from);

describe('where someone is in About', () => {
  it('starts in the section it was asked for, at its top', () => {
    expect(startJourney().place).toEqual({ kind: 'about' });
    const journey = startJourney('whats-new');
    expect(journey.place).toEqual({ kind: 'whats-new' });
    expect(scrollOf(journey)).toBe(0);
    expect(backLabel(journey.place)).toBeNull();
  });

  it('names each place once, for the dialog', () => {
    expect(placeName({ kind: 'about' })).toBe('About Draft Canvas');
    expect(placeName({ kind: 'whats-new' })).toBe('What’s New');
    expect(placeName({ kind: 'history' })).toBe('Release History');
    expect(placeName({ kind: 'release', version: '1.20.0', from: 'history' })).toBe('Version 1.20.0 release notes');
  });

  it('a section comes back where it was left', () => {
    const journey = after([
      { type: 'go', section: 'history', scrollTop: 40 },
      { type: 'go', section: 'whats-new', scrollTop: 900 },
      { type: 'go', section: 'history', scrollTop: 120 },
    ]);
    expect(journey.place).toEqual({ kind: 'history' });
    expect(scrollOf(journey)).toBe(900);
    expect(journey.scroll).toMatchObject({ about: 40, 'whats-new': 120 });
    expect(journey.direction).toBe('across');
  });

  it('pressing the section already on screen changes nothing', () => {
    const journey = startJourney('history');
    expect(travel(journey, { type: 'go', section: 'history', scrollTop: 300 })).toBe(journey);
  });
});

describe('a release and the way back from it', () => {
  it('opens at its top and goes back to the history at the line it was left on', () => {
    const opened = after([{ type: 'open', version: '1.4.0', scrollTop: 1280 }], startJourney('history'));
    expect(opened.place).toEqual({ kind: 'release', version: '1.4.0', from: 'history' });
    expect(opened.direction).toBe('forward');
    expect(scrollOf(opened)).toBe(0);
    expect(sectionOf(opened.place)).toBe('history');
    expect(backLabel(opened.place)).toBe('Release History');

    const back = travel(opened, { type: 'back' });
    expect(back.place).toEqual({ kind: 'history' });
    expect(scrollOf(back)).toBe(1280);
    expect(back.direction).toBe('back');
    expect(back.returnedFrom).toBe('1.4.0');
  });

  it('goes back to What’s New when that is where it was opened from', () => {
    const opened = after([{ type: 'open', version: '1.22.0', scrollTop: 310 }], startJourney('whats-new'));
    expect(backLabel(opened.place)).toBe('What’s New');
    const back = travel(opened, { type: 'back' });
    expect(back.place).toEqual({ kind: 'whats-new' });
    expect(scrollOf(back)).toBe(310);
  });

  it('keeps the search and the scroll through a release and back', () => {
    const journey = after(
      [
        { type: 'search', query: 'saga' },
        { type: 'open', version: '1.9.4', scrollTop: 64 },
        { type: 'turn', version: '1.9.3' },
        { type: 'back' },
      ],
      startJourney('history'),
    );
    expect(journey.place).toEqual({ kind: 'history' });
    expect(journey.query).toBe('saga');
    expect(scrollOf(journey)).toBe(64);
    // The row to come back to is the release that was on screen, not the one first opened.
    expect(journey.returnedFrom).toBe('1.9.3');
  });

  it('turning to the next release stays under the section it was opened from', () => {
    const turned = after(
      [
        { type: 'open', version: '1.2.0', scrollTop: 0 },
        { type: 'turn', version: '1.1.0' },
      ],
      startJourney('whats-new'),
    );
    expect(turned.place).toEqual({ kind: 'release', version: '1.1.0', from: 'whats-new' });
    expect(turned.direction).toBe('across');
  });

  it('its own section’s name is a way back; another section’s is a move across', () => {
    const opened = after([{ type: 'open', version: '1.4.0', scrollTop: 500 }], startJourney('history'));
    const back = travel(opened, { type: 'go', section: 'history', scrollTop: 77 });
    expect(back.place).toEqual({ kind: 'history' });
    // Where the release was scrolled to is not where the history was left.
    expect(scrollOf(back)).toBe(500);
    expect(back.returnedFrom).toBe('1.4.0');

    const across = travel(opened, { type: 'go', section: 'about', scrollTop: 77 });
    expect(across.place).toEqual({ kind: 'about' });
    expect(across.returnedFrom).toBeNull();
    expect(across.scroll.history).toBe(500);
  });

  it('nothing opens from About, and there is nowhere to go back to from a section', () => {
    const about = startJourney();
    expect(travel(about, { type: 'open', version: '1.0.0', scrollTop: 0 })).toBe(about);
    expect(travel(about, { type: 'back' })).toBe(about);
    expect(travel(about, { type: 'turn', version: '1.0.0' })).toBe(about);
  });
});

describe('the history’s search', () => {
  it('a new search starts its list at the top', () => {
    const journey = after(
      [
        { type: 'go', section: 'about', scrollTop: 800 },
        { type: 'go', section: 'history', scrollTop: 0 },
      ],
      startJourney('history'),
    );
    expect(scrollOf(journey)).toBe(800);
    const searched = travel(journey, { type: 'search', query: 'outage' });
    expect(searched.query).toBe('outage');
    expect(scrollOf(searched)).toBe(0);
    expect(travel(searched, { type: 'search', query: 'outage' })).toBe(searched);
  });

  it('is kept across the other sections for as long as About is open', () => {
    const journey = after(
      [
        { type: 'search', query: 'junction' },
        { type: 'go', section: 'about', scrollTop: 0 },
        { type: 'go', section: 'history', scrollTop: 0 },
      ],
      startJourney('history'),
    );
    expect(journey.query).toBe('junction');
  });
});
