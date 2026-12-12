// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { evaluateWorkspace, experienceFor, minimumWorkspace, RETURN_MARGIN, type Workspace } from '../src/capability/policy';

const fine = (width: number, height: number, previous?: Workspace) => evaluateWorkspace({ width, height, coarse: false }, previous);
const coarse = (width: number, height: number, previous?: Workspace) => evaluateWorkspace({ width, height, coarse: true }, previous);

describe('the smallest window the editor is shown in', () => {
  // The numbers are measured chrome and one editing task (`capability/policy.ts`); a change to
  // either is a change to who can edit where, and should be made on purpose.
  it('is the measured chrome plus the least canvas, for each pointer', () => {
    expect(minimumWorkspace(false)).toEqual({ width: 713, height: 500 });
    expect(minimumWorkspace(true)).toEqual({ width: 733, height: 546 });
  });

  it('asks more of a window worked with a finger, in both directions, and of nothing else', () => {
    const mouse = minimumWorkspace(false);
    const finger = minimumWorkspace(true);
    expect(finger.width).toBeGreaterThan(mouse.width);
    expect(finger.height).toBeGreaterThan(mouse.height);
  });

  it('is never larger than the desktop app lets its own window become', () => {
    const config = JSON.parse(readFileSync(join(process.cwd(), 'src-tauri', 'tauri.conf.json'), 'utf8')) as { app: { windows: { minWidth: number; minHeight: number }[] } };
    const { minWidth, minHeight } = config.app.windows[0]!;
    // The two must not disagree: a desktop window at its smallest is still a window to draw in,
    // with a mouse or on a touch screen. If this fails, one of them is wrong; they change together.
    expect(fine(minWidth, minHeight)).toBe('adequate');
    expect(coarse(minWidth, minHeight)).toBe('adequate');
  });
});

describe('judging a window', () => {
  it('decides by the minimum itself on the first look', () => {
    expect(fine(713, 500)).toBe('adequate');
    expect(fine(712, 500)).toBe('constrained');
    expect(fine(713, 499)).toBe('constrained');
  });

  it('keeps fractions: a zoomed browser reports them, and they are not rounded into the editor', () => {
    expect(fine(712.99, 600)).toBe('constrained');
    expect(fine(713, 499.99)).toBe('constrained');
    expect(fine(713.01, 500.01)).toBe('adequate');
    expect(coarse(732.6, 546)).toBe('constrained');
  });

  it('needs both width and height', () => {
    expect(fine(2000, 400)).toBe('constrained');
    expect(fine(400, 2000)).toBe('constrained');
  });

  it('stays adequate until it is smaller than the minimum', () => {
    expect(fine(713, 500, 'adequate')).toBe('adequate');
    expect(fine(712.5, 500, 'adequate')).toBe('constrained');
  });

  it('comes back only once it is clearly larger', () => {
    expect(fine(713 + RETURN_MARGIN - 1, 900, 'constrained')).toBe('constrained');
    expect(fine(713 + RETURN_MARGIN, 900, 'constrained')).toBe('adequate');
    expect(fine(900, 500 + RETURN_MARGIN - 0.5, 'constrained')).toBe('constrained');
    expect(fine(900, 500 + RETURN_MARGIN, 'constrained')).toBe('adequate');
  });

  it('does not change by itself while a window rests on the threshold', () => {
    // A scrollbar coming and going, a browser's bars sliding: a few pixels either way, for ever.
    let workspace: Workspace = fine(716, 800);
    const seen: Workspace[] = [];
    for (const width of [711, 716, 710, 718, 712, 720, 709, 716]) {
      workspace = fine(width, 800, workspace);
      seen.push(workspace);
    }
    // One change, when it first went under; nothing brought it back.
    expect(seen).toEqual(Array<Workspace>(8).fill('constrained'));
    workspace = fine(713 + RETURN_MARGIN, 800, workspace);
    expect(workspace).toBe('adequate');
    for (const width of [735, 714, 730, 713]) workspace = fine(width, 800, workspace);
    expect(workspace).toBe('adequate');
  });

  it('changes nothing for a measure that is not a size: a hidden tab reports nothing', () => {
    expect(fine(0, 0, 'adequate')).toBe('adequate');
    expect(fine(0, 0, 'constrained')).toBe('constrained');
    expect(fine(Number.NaN, 500, 'constrained')).toBe('constrained');
    expect(fine(0, 0)).toBe('adequate');
  });
});

describe('what follows from the sizes, for windows people have', () => {
  it('reads a window by its room after the browser is zoomed', () => {
    // A 1280 by 720 window has this many CSS pixels at each zoom.
    const zoomed = (zoom: number) => fine(1280 / zoom, 720 / zoom);
    expect(zoomed(0.67)).toBe('adequate');
    expect(zoomed(1)).toBe('adequate');
    expect(zoomed(1.1)).toBe('adequate');
    expect(zoomed(1.25)).toBe('adequate');
    expect(zoomed(1.5)).toBe('constrained');
    expect(zoomed(2)).toBe('constrained');
  });

  it('gives a window the same answer in either orientation only if it has the room in both', () => {
    expect(coarse(1180, 820)).toBe('adequate');
    expect(coarse(820, 1180)).toBe('adequate');
    expect(coarse(390, 844)).toBe('constrained');
    expect(coarse(844, 390)).toBe('constrained');
  });

  it('is not made adequate by a mouse: a small window is small whatever points at it', () => {
    expect(fine(390, 844)).toBe('constrained');
    expect(fine(844, 390)).toBe('constrained');
    expect(fine(932, 430)).toBe('constrained');
  });

  it('is not made constrained by touch alone: a large touch screen edits', () => {
    expect(coarse(1366, 768)).toBe('adequate');
    expect(coarse(1024, 768)).toBe('adequate');
  });

  it('reads a window sharing a screen by the part it was given', () => {
    expect(coarse(590, 820)).toBe('constrained');
    expect(coarse(780, 820)).toBe('adequate');
    expect(fine(640, 900)).toBe('constrained');
  });

  it('follows a pointer that changes under the same window', () => {
    // 720 by 520 holds the editor with a mouse and not with a finger.
    expect(fine(720, 520, 'adequate')).toBe('adequate');
    expect(coarse(720, 520, 'adequate')).toBe('constrained');
    expect(fine(720, 520, 'constrained')).toBe('constrained');
    expect(fine(740, 530, 'constrained')).toBe('adequate');
  });
});

describe('what is on screen', () => {
  it('is the editor only when nothing asks for the viewer', () => {
    expect(experienceFor({ permission: false, requested: false, workspace: 'adequate' })).toEqual({ experience: 'editor', reason: null });
  });

  it('names the reason that cannot be argued with first', () => {
    expect(experienceFor({ permission: true, requested: true, workspace: 'constrained' }).reason).toBe('permission');
    expect(experienceFor({ permission: false, requested: true, workspace: 'constrained' }).reason).toBe('requested');
    expect(experienceFor({ permission: false, requested: false, workspace: 'constrained' }).reason).toBe('workspace');
  });

  it('is the viewer for any one reason', () => {
    for (const inputs of [
      { permission: true, requested: false, workspace: 'adequate' as const },
      { permission: false, requested: true, workspace: 'adequate' as const },
      { permission: false, requested: false, workspace: 'constrained' as const },
    ]) {
      expect(experienceFor(inputs).experience).toBe('viewer');
    }
  });
});
