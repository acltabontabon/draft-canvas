import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { asRelease, journal, parseChangelog, releaseNotes, releaseTags, versionFromTag, whatsNew } from '../scripts/changelog.mjs';
import { commandLine, releaseBody } from '../scripts/release-notes.mjs';
// @ts-expect-error -- a plain Node script, run by the action as it is
import { assetName } from '../scripts/architecture-review-action.mjs';
import { desktopNotes } from '../scripts/update-manifest.mjs';
import { readArticle } from '../src/releases/article';
import { compareVersions } from '../src/lib/semver';
import { ARCHIVED_RELEASES, PRODUCT_RELEASES } from '../src/releases/productReleases';
import { RELEASE_SKETCH_NAMES } from '../src/ui/About/sketchNames';

const root = join(__dirname, '..');
const read = (path: string) => readFileSync(join(root, path), 'utf8');

/**
 * One cycle as it'd really be written: a desktop preview, then the release it leads to, over a
 * release written before the Shared/Desktop/Web split.
 */
const CHANGELOG = [
  '# Changelog',
  '',
  '## [Unreleased]',
  '',
  '## [1.10.0] - 2026-10-01',
  '',
  'Draft Canvas on your desktop.',
  '',
  '### Shared',
  '',
  '- **Framed on open** — a diagram opens zoomed to fit, [as described](docs/guides/depth.md). <!-- highlight -->',
  '',
  '### Web',
  '',
  '#### Fixed',
  '',
  '- The offline app no longer serves a stale shell',
  '  after a deploy.',
  '',
  '## [1.10.0-alpha.2] - 2026-09-22',
  '',
  '### Shared',
  '',
  '- The editor eases in.',
  '',
  '### Desktop',
  '',
  '- **Rename in place** — from the File menu. <!-- highlight -->',
  '',
  '## [1.10.0-alpha.1] - 2026-09-21',
  '',
  '### Desktop',
  '',
  '- **Quick Draft** from the menu bar, its marker',
  '  on a line of its own.',
  '  <!-- highlight -->',
  '- Another desktop change.',
  '',
  '## [1.9.4] - 2026-09-20',
  '',
  '### Fixed',
  '',
  '- An older fix, for everyone.',
  '',
  '## [1.1.0] - 2026-09-13',
  '',
  '### Added',
  '',
  '- Something from 1.1.0.',
  '',
].join('\n');

const notes = (version: string, platform: 'desktop' | 'web' | 'all', tag = `v${version}`) => releaseNotes(CHANGELOG, { version, platform, tag });

describe('release notes are the changelog, filtered by platform', () => {
  it('lists a shared change in both platforms’ notes', () => {
    expect(notes('1.10.0-alpha.2', 'desktop')).toContain('The editor eases in.');
    expect(notes('1.10.0-alpha.2', 'web')).toContain('The editor eases in.');
  });

  it('keeps desktop-only changes out of the web notes, and web-only out of the desktop notes', () => {
    const desktop = notes('1.10.0', 'desktop');
    const web = notes('1.10.0', 'web');
    expect(desktop).toContain('Rename in place');
    expect(web).not.toContain('Rename in place');
    expect(web).not.toContain('Quick Draft');
    expect(web).toContain('stale shell');
    expect(desktop).not.toContain('stale shell');
  });

  it('a combined release has every section, each headed for who it is for', () => {
    const all = notes('1.10.0', 'all');
    expect(all.indexOf('### Web and desktop')).toBeLessThan(all.indexOf('### Desktop'));
    expect(all.indexOf('### Desktop')).toBeLessThan(all.indexOf('### Web\n'));
  });

  it('a release folds in the prereleases that led to it, since the web app never shipped them', () => {
    const web = notes('1.10.0', 'web');
    expect(web).toContain('Framed on open');
    expect(web).toContain('**From 1.10.0-alpha.2**');
    expect(web).toContain('The editor eases in.');
    // …but nothing from before the previous release.
    expect(web).not.toContain('An older fix');
  });

  it('a prerelease is only its own section', () => {
    const alpha = notes('1.10.0-alpha.2', 'desktop', 'desktop-v1.10.0-alpha.2');
    expect(alpha).toContain('Rename in place');
    expect(alpha).not.toContain('Quick Draft');
    expect(alpha).not.toContain('Framed on open');
  });

  it('picks the exact version, never one that merely starts the same', () => {
    expect(notes('1.1.0', 'all')).toContain('Something from 1.1.0.');
    expect(notes('1.1.0', 'all')).not.toContain('1.10.0');
  });

  it('links each section it drew on, pinned to the release’s own tag', () => {
    const alpha = notes('1.10.0-alpha.2', 'desktop', 'desktop-v1.10.0-alpha.2');
    expect(alpha).toContain('https://github.com/acltabontabon/draft-canvas/blob/desktop-v1.10.0-alpha.2/CHANGELOG.md#1100-alpha2---2026-09-22');
    const web = notes('1.10.0', 'web');
    expect(web).toContain('[1.10.0](https://github.com/acltabontabon/draft-canvas/blob/v1.10.0/CHANGELOG.md#1100---2026-10-01)');
    // alpha.1 had nothing for the web, so it isn't linked from the web notes.
    expect(web).not.toContain('1100-alpha1');
  });

  it('keeps Markdown links and joins wrapped bullets on the release page', () => {
    const body = releaseBody('v1.10.0', CHANGELOG, { platform: 'web' });
    expect(body).toContain('[as described](docs/guides/depth.md)');
    expect(body).toContain('- The offline app no longer serves a stale shell after a deploy.');
    expect(body).not.toContain('<!-- highlight -->');
    // A marker on its own line leaves no gap behind: still one list, not two.
    const desktop = releaseBody('v1.10.0', CHANGELOG, { platform: 'desktop' });
    expect(desktop).toContain('- **Quick Draft** from the menu bar, its marker on a line of its own.\n- Another desktop change.');
  });

  it('refuses to publish empty notes, and says which section to add', () => {
    expect(() => notes('1.10.0-alpha.1', 'web')).toThrow(/## \[1\.10\.0-alpha\.1\] has nothing for the web app: add a ### Shared or ### Web section/);
  });

  it('fails on a missing, duplicated or mis-headed section instead of guessing', () => {
    expect(() => notes('1.11.0', 'all')).toThrow(/no "## \[1\.11\.0\] - YYYY-MM-DD" section/);
    const twice = `${CHANGELOG}\n## [1.9.4] - 2026-09-20\n\n- Again.\n`;
    expect(() => parseChangelog(twice)).toThrow(/lists ## \[1\.9\.4\] twice \(lines \d+ and \d+\)/);
    const mixed = CHANGELOG.replace('### Web\n\n#### Fixed', '### Web\n\n### Fixed');
    expect(() => parseChangelog(mixed)).toThrow(/mixes "### Shared\/Desktop\/Web" with "### Fixed"/);
    expect(() => parseChangelog('## [soon] - 2026-01-01\n')).toThrow(/"soon" isn't a version/);
  });

  it('reads a tag with or without its v, and a desktop preview tag', () => {
    expect(versionFromTag('v1.10.0')).toEqual({ version: '1.10.0', desktopPreview: false });
    expect(versionFromTag('1.10.0')).toEqual({ version: '1.10.0', desktopPreview: false });
    expect(versionFromTag('desktop-v1.10.0-alpha.2')).toEqual({ version: '1.10.0-alpha.2', desktopPreview: true });
    expect(() => versionFromTag('release-7')).toThrow(/not a release tag/);
  });

  it('defaults to what the tag publishes: a desktop preview’s notes, or everyone’s', () => {
    const preview = releaseBody('desktop-v1.10.0-alpha.2', CHANGELOG);
    expect(preview).toMatch(/^!\[Draft Canvas Desktop demo\]/);
    expect(preview).toContain('### Opening the desktop app the first time');
    expect(preview).not.toContain('### Get it');
    const release = releaseBody('v1.10.0', CHANGELOG);
    expect(release).toContain('### Get it');
    expect(release).toContain('Rename in place');
    expect(release).toContain('stale shell');
  });

  it('leads a stable patch with its summary and fixes, without a demo, and retains installation guidance', () => {
    const patch = CHANGELOG.replace('## [1.10.0]', '## [1.10.1] - 2026-10-02\n\nMore accurate diagrams.\n\n### Shared\n\n#### Fixed\n\n- Suggestions stay at the right level.\n\n## [1.10.0]');
    const body = releaseBody('v1.10.1', patch);
    expect(body).toMatch(/^More accurate diagrams\./);
    expect(body).toContain('Suggestions stay at the right level.');
    expect(body).not.toContain('Framed on open');
    expect(body).not.toContain('demo.gif');
    expect(body).toContain('brew install --cask acltabontabon/tap/draft-canvas');
    expect(body).toContain('<summary>First-time desktop installation</summary>');
    expect(body).toContain('SHA256SUMS.txt');
    expect(body).toContain('System Settings → Privacy & Security');
    expect(body).toContain('</details>');
    const web = releaseBody('v1.10.1', patch, { platform: 'web' });
    expect(web).not.toContain('First-time desktop installation');
    expect(web).toContain('### Get it');
    const preview = releaseBody('v1.10.1-rc.1', patch.replace('## [1.10.1]', '## [1.10.1-rc.1]'));
    expect(preview).toMatch(/^!\[Draft Canvas demo\]/);
  });

  it('tells an installed desktop copy only what reached the desktop — or says there was nothing', () => {
    expect(desktopNotes(CHANGELOG, '1.10.0', 'v1.10.0')).not.toContain('stale shell');
    const webOnly = CHANGELOG.replace('## [1.9.4]', '## [1.9.5] - 2026-09-20\n\n### Web\n\n- Web only.\n\n## [1.9.4]');
    expect(desktopNotes(webOnly, '1.9.5', 'v1.9.5')).toMatch(/^Nothing desktop-specific in this release\. Full changelog: \[1\.9\.5\]\(/);
  });
});

describe('What’s New is the changelog’s marked highlights, for this platform', () => {
  it('shows a shared highlight on both platforms and a desktop one only on desktop', () => {
    const [desktop] = whatsNew(CHANGELOG, 'desktop');
    const [web] = whatsNew(CHANGELOG, 'web');
    expect(desktop!.highlights.map((h) => h.title)).toEqual(['Framed on open', 'Rename in place', 'Quick Draft']);
    expect(web!.highlights.map((h) => h.title)).toEqual(['Framed on open']);
  });

  it('is one entry per release, prereleases folded in, with its summary, date and changelog link', () => {
    const releases = whatsNew(CHANGELOG, 'desktop');
    expect(releases.map((release) => release.version)).toEqual(['1.10.0']);
    expect(releases[0]).toMatchObject({
      date: '2026-10-01',
      summary: 'Draft Canvas on your desktop.',
      changelogUrl: 'https://github.com/acltabontabon/draft-canvas/blob/v1.10.0/CHANGELOG.md#1100---2026-10-01',
    });
  });

  it('gives a desktop preview its own entry until the release it leads to is written', () => {
    const preview = CHANGELOG.replace('## [1.10.0] - 2026-10-01', '## [1.11.0-beta.1] - 2026-10-02\n\nA preview.\n\n### Desktop\n\n- **Agents** — they draw. <!-- highlight -->\n\n## [1.10.0] - 2026-10-01');
    const [beta, release] = whatsNew(preview, 'desktop');
    expect(beta).toMatchObject({
      version: '1.11.0-beta.1',
      summary: 'A preview.',
      highlights: [{ title: 'Agents', description: 'They draw.' }],
      changelogUrl: 'https://github.com/acltabontabon/draft-canvas/blob/desktop-v1.11.0-beta.1/CHANGELOG.md#1110-beta1---2026-10-02',
    });
    expect(release!.version).toBe('1.10.0');
    const shipped = preview.replace('## [1.11.0-beta.1]', '## [1.11.0] - 2026-10-03\n\n### Shared\n\n- Out.\n\n## [1.11.0-beta.1]');
    expect(whatsNew(shipped, 'desktop').map((entry) => entry.version)).toEqual(['1.11.0', '1.10.0']);
    expect(whatsNew(shipped, 'desktop')[0]!.highlights.map((h) => h.title)).toEqual(['Agents']);
  });

  it('shows words, not Markdown', () => {
    const [release] = whatsNew(CHANGELOG, 'web');
    expect(release!.highlights[0]).toEqual({ title: 'Framed on open', description: 'A diagram opens zoomed to fit, as described.' });
  });

  it('insists a highlight has a bold title to show', () => {
    const untitled = CHANGELOG.replace('- **Rename in place** — from the File menu.', '- Rename in place, from the File menu.');
    expect(() => whatsNew(untitled, 'desktop')).toThrow(/## \[1\.10\.0-alpha\.2\]: a <!-- highlight --> bullet needs a \*\*bold title\*\* first/);
  });
});

describe('the journal is every release, with what each one said about itself', () => {
  /** A release with a headline, an introduction and a drawing; a patch with none of them; an old one. */
  const WRITTEN = [
    '# Changelog',
    '',
    '## [Unreleased]',
    '',
    '### Shared',
    '',
    '- Not shipped yet.',
    '',
    '## [1.11.1] - 2026-10-09',
    '',
    '### Shared',
    '',
    '#### Fixed',
    '',
    '- A connector keeps its label.',
    '- Another fix.',
    '',
    '### Desktop',
    '',
    '#### Fixed',
    '',
    '- The window remembers its size.',
    '',
    '## [1.11.0] - 2026-10-08',
    '',
    'Draw sequences.',
    '',
    'Sequence diagrams join the canvas,',
    'and a Pencil with them.',
    '',
    '<!-- illustration: sequence -->',
    '',
    '### Shared',
    '',
    '#### Added',
    '',
    '- **Sequences** — lifelines and messages. <!-- highlight -->',
    '- Something smaller.',
    '',
    '#### Changed',
    '',
    '- A menu moved.',
    '',
    '## [0.2.0] - 2026-09-04',
    '',
    '### Added',
    '',
    '- An old thing.',
    '',
  ].join('\n');

  it('lists every release that has something for the platform, newest first, and nothing unreleased', () => {
    expect(journal(WRITTEN, 'web').releases.map((release) => release.version)).toEqual(['1.11.1', '1.11.0', '0.2.0']);
  });

  it('reads the headline, the introduction and the drawing out of the section itself', () => {
    const release = journal(WRITTEN, 'web').releases.find((one) => one.version === '1.11.0')!;
    expect(release).toMatchObject({
      date: '2026-10-08',
      summary: 'Draw sequences.',
      introduction: 'Sequence diagrams join the canvas, and a Pencil with them.',
      illustration: 'sequence',
      highlights: [{ title: 'Sequences', description: 'Lifelines and messages.' }],
      counts: { added: 2, changed: 1 },
    });
  });

  it('a release that wrote none of them simply has none: nothing is made up for it', () => {
    const patch = journal(WRITTEN, 'web').releases.find((one) => one.version === '1.11.1')!;
    expect(patch.summary).toBeUndefined();
    expect(patch.introduction).toBeUndefined();
    expect(patch.illustration).toBeUndefined();
    expect(patch.highlights).toEqual([]);
    expect(patch.counts).toEqual({ fixed: 2 });
    // The desktop app counts its own fix too.
    expect(journal(WRITTEN, 'desktop').releases.find((one) => one.version === '1.11.1')!.counts).toEqual({ fixed: 3 });
  });

  it('the drawing’s marker is read and never printed: not in the notes, the highlights or a release page', () => {
    const { releases, notes } = journal(WRITTEN, 'web');
    expect(JSON.stringify({ releases, notes })).not.toContain('illustration:');
    expect(releaseNotes(WRITTEN, { version: '1.11.0', platform: 'all', tag: 'v1.11.0' })).not.toContain('illustration');
    expect(releaseBody('v1.11.0', WRITTEN)).not.toContain('illustration');
  });

  it('keeps each release’s notes in full, by who they are for', () => {
    const { notes } = journal(WRITTEN, 'desktop');
    expect(notes['1.11.1']!.map((part) => part.platform)).toEqual(['shared', 'desktop']);
    expect(notes['1.11.1']![1]!.body).toContain('The window remembers its size.');
    expect(journal(WRITTEN, 'web').notes['1.11.1']!.map((part) => part.platform)).toEqual(['shared']);
    // Written before the platforms: its own words, for everyone.
    expect(notes['0.2.0']).toEqual([{ body: expect.stringContaining('- An old thing.') }]);
    // Lines wrapped in the file are one line on the page.
    expect(notes['1.11.0']![0]!.body).toContain('- **Sequences** — lifelines and messages.');
    expect(notes['1.11.0']![0]!.body).not.toContain('<!--');
  });

  it('What’s New is the releases of the journal that marked something', () => {
    expect(whatsNew(WRITTEN, 'web')).toEqual(journal(WRITTEN, 'web').releases.filter((release) => release.highlights.length > 0));
  });

  it('keeps a fenced block line by line, so the app reads it as code', () => {
    const fenced = WRITTEN.replace(
      '- Something smaller.',
      ['- **Rules** — check a diagram:', '', '  ```js', '  const a = 1;', '  const b = 2;', '  ```', '', '- Something smaller.'].join('\n'),
    );
    const body = journal(fenced, 'web').notes['1.11.0']![0]!.body;
    expect(body).toContain(['  ```js', '  const a = 1;', '  const b = 2;', '  ```'].join('\n'));
    const code = readArticle(journal(fenced, 'web').notes['1.11.0']!, 'v1.11.0')
      .flatMap((section) => section.groups.flatMap((group) => group.blocks))
      .find((block) => block.kind === 'code');
    expect(code).toEqual({ kind: 'code', text: '  const a = 1;\n  const b = 2;' });
  });

  it('refuses a drawing’s marker it cannot read, rather than print it on the release’s page', () => {
    for (const marker of ['<!-- illustration: Sequence -->', '<!--illustration: sequence-->', '<!-- illustration -->']) {
      expect(() => journal(WRITTEN.replace('<!-- illustration: sequence -->', marker), 'web'), marker).toThrow(/illustration marker/);
    }
  });
});

describe('a release rehearsed before it is cut', () => {
  const changelog = ['# Changelog', '', '## [Unreleased]', '', 'A headline of its own.', '', '### Shared', '', '#### Added', '', '- **Something new** — It does a thing. <!-- highlight -->', '', '## [1.2.0] - 2026-01-02', '', '### Shared', '', '#### Fixed', '', '- **An old fix** — It was fixed.', ''].join('\n');

  it('reads what is unreleased as that release, dated today, and leaves the rest alone', () => {
    const rehearsed = journal(asRelease(changelog, '2.0.0'), 'web').releases;
    expect(rehearsed.map((release) => release.version)).toEqual(['2.0.0', '1.2.0']);
    expect(rehearsed[0]).toMatchObject({ summary: 'A headline of its own.', date: new Date().toISOString().slice(0, 10) });
    expect(rehearsed[0]!.highlights.map((highlight) => highlight.title)).toEqual(['Something new']);
    // Nothing of it without the rehearsal: an unreleased section is no release.
    expect(journal(changelog, 'web').releases.map((release) => release.version)).toEqual(['1.2.0']);
  });

  it('leaves a changelog that already lists the version as it is, and refuses what is not a version', () => {
    expect(asRelease(changelog, '1.2.0')).toBe(changelog);
    expect(() => asRelease(changelog, 'next')).toThrow(/needs a version/);
  });
});

describe('the real changelog and release configuration', () => {
  it('names only drawings the app has', () => {
    for (const platform of ['web', 'desktop'] as const) {
      const drawn = journal(read('CHANGELOG.md'), platform).releases.filter((release) => release.illustration);
      expect(drawn.length).toBeGreaterThan(0);
      for (const release of drawn) expect(RELEASE_SKETCH_NAMES, `## [${release.version}]`).toContain(release.illustration);
    }
  });

  it('carries every released section into the journal for the platform it has something for', () => {
    const changelog = read('CHANGELOG.md');
    const released = parseChangelog(changelog).filter((entry) => entry.version !== 'Unreleased' && !entry.version.includes('-'));
    const web = new Set(journal(changelog, 'web').releases.map((release) => release.version));
    const desktop = new Set(journal(changelog, 'desktop').releases.map((release) => release.version));
    for (const entry of released) expect(web.has(entry.version) || desktop.has(entry.version), entry.version).toBe(true);
  });

  const changelog = read('CHANGELOG.md');

  it('builds the 1.13 launch page from its highlights and the actual installer naming contract', () => {
    const body = releaseBody('v1.13.0', changelog);
    expect(body).toMatch(/^## Explain the architecture\. Keep the detail\./);
    expect(body).toContain('### Key highlights');
    expect(body).toContain('/v1.13.0/docs/media/demo.gif');
    expect(body).toContain('brew install --cask acltabontabon/tap/draft-canvas');
    expect(body).toContain('<summary>Everything added, changed and fixed</summary>');
    expect(body.indexOf('### Key highlights')).toBeLessThan(body.indexOf('<summary>Everything added'));
    expect(body.split('Explain the architecture. Keep the detail.')).toHaveLength(2);
    for (const [, installer] of read('.github/workflows/desktop-release.yml').matchAll(/installer: (\S+)/g)) {
      expect(body).toContain(`/v1.13.0/${installer!.replace('VERSION', '1.13.0')}`);
    }
    expect(body).not.toContain('<!-- highlight -->');
    const web = releaseBody('v1.13.0', changelog, { platform: 'web' });
    const desktop = releaseBody('v1.13.0', changelog, { platform: 'desktop' });
    expect(web).toContain('**Share the starting point**<br>');
    expect(web).not.toContain('Draft-Canvas_1.13.0_Windows_x64.exe');
    expect(desktop).not.toContain('**Share the starting point**<br>');
    expect(desktop).not.toContain('Open the web editor');
  });

  it('uses the same 1.13 highlights in the app and release page, filtered by platform', () => {
    const web = whatsNew(changelog, 'web').find((release) => release.version === '1.13.0')!;
    const desktop = whatsNew(changelog, 'desktop').find((release) => release.version === '1.13.0')!;
    expect(web.date).toBe('2026-10-10');
    expect(web.highlights.map((highlight) => highlight.title)).toEqual([
      'Trace a flow', 'Try an example', 'Arrange selection', 'Diagnostic report',
      'Read the full name', 'Share the starting point',
    ]);
    expect(desktop.highlights.map((highlight) => highlight.title)).toEqual(web.highlights.slice(0, 5).map((highlight) => highlight.title));
  });

  it('promotes the 1.13.1 fix while identifying the inherited 1.13 feature overview', () => {
    const body = releaseBody('v1.13.1', changelog);
    expect(body).toMatch(/^## Draw\. Keep going\./);
    expect(body).toContain('### In this update');
    expect(body).toContain('**Clicks reach the canvas**');
    expect(body).toContain('### Key highlights from 1.13');
    expect(body).toContain('**Trace a flow**<br>');
    expect(body.indexOf('**Clicks reach the canvas**')).toBeLessThan(body.indexOf('### Key highlights from 1.13'));
    expect(body).toContain('/v1.13.1/docs/media/demo.gif');
    for (const [, installer] of read('.github/workflows/desktop-release.yml').matchAll(/installer: (\S+)/g)) {
      expect(body).toContain(`/v1.13.1/${installer!.replace('VERSION', '1.13.1')}`);
    }
    expect(body).not.toContain('<!-- launch -->');
    expect(desktopNotes(changelog, '1.13.1', 'v1.13.1')).not.toContain('<!-- launch -->');
    expect(whatsNew(changelog, 'web').find((release) => release.version === '1.13.1')!.highlights.map((h) => h.title)).toEqual(['Clicks reach the canvas']);
    const desktop = releaseBody('v1.13.1', changelog, { platform: 'desktop' });
    expect(desktop).toContain('**Clicks reach the canvas**');
    expect(desktop).not.toContain('**Share the starting point**<br>');
    const compact = releaseBody('v1.13.1', changelog.replace('<!-- launch -->', ''));
    expect(compact).not.toContain('demo.gif');
  });

  it('ships the patch’s three highlights in What’s New on both platforms', () => {
    for (const platform of ['web', 'desktop'] as const) {
      const patch = whatsNew(changelog, platform).find((release) => release.version === '1.12.1');
      expect(patch).toMatchObject({ version: '1.12.1', date: '2026-10-04' });
      expect(patch!.highlights.map((highlight) => highlight.title)).toEqual([
        'Suggestions respect the view',
        "Reads don't imply uploads",
        'Connector styles follow the shape',
      ]);
    }
  });

  it('parses, and every version’s notes can be generated', () => {
    const tagOf = releaseTags(changelog);
    for (const entry of parseChangelog(changelog)) {
      expect(() => releaseBody(tagOf(entry.version), changelog), entry.version).not.toThrow();
    }
  });

  // Every prerelease before 2.0 was a desktop preview, tagged `desktop-v…`. A prerelease of
  // everything is tagged `v…`, and only its compare link says so: a link built on the other tag
  // (What's New's "full changelog", a relative link in its notes) is a page that isn't there.
  it('reads a prerelease’s tag from its own compare link, and takes it by its shape without one', () => {
    const tagOf = releaseTags(changelog);
    expect(tagOf('1.12.0-beta.2')).toBe('desktop-v1.12.0-beta.2');
    expect(tagOf('1.22.1')).toBe('v1.22.1');
    for (const entry of parseChangelog(changelog).filter((one) => one.version.startsWith('2.') && one.version.includes('-'))) {
      expect(tagOf(entry.version), entry.version).toBe(`v${entry.version}`);
    }
    const written = [
      '# Changelog', '', '## [Unreleased]', '',
      '## [2.0.0-rc.1] - 2026-12-11', '', 'A candidate.', '', '### Shared', '', '#### Added', '', '- **Something new** — See [the guide](docs/guides/layout.md). <!-- highlight -->', '',
      '## [1.2.0] - 2026-01-02', '', '### Shared', '', '#### Fixed', '', '- A fix.', '',
    ];
    const linked = [...written, '[2.0.0-rc.1]: https://github.com/acltabontabon/draft-canvas/compare/v1.2.0...v2.0.0-rc.1', ''].join('\n');
    const candidate = journal(linked, 'desktop');
    expect(candidate.releases[0]).toMatchObject({ version: '2.0.0-rc.1' });
    expect(candidate.releases[0]!.changelogUrl).toContain('/blob/v2.0.0-rc.1/CHANGELOG.md#');
    expect(candidate.notes['2.0.0-rc.1']!.map((part) => part.tag)).toEqual(['v2.0.0-rc.1']);
    // Its page sends people to Preview, which is what serves it, never to the Stable editor.
    const page = releaseBody('v2.0.0-rc.1', linked);
    expect(page).toContain('(https://preview.draftcanvas.dev/)');
    expect(page).not.toContain('(https://draftcanvas.dev/)');
    expect(page).not.toContain('brew install');
    expect(page).toContain('/blob/v2.0.0-rc.1/CHANGELOG.md#');
    expect(releaseBody('v1.2.0', linked)).toContain('(https://draftcanvas.dev/)');
    // A release written the usual way says nothing about its tag: its shape is right.
    expect(candidate.notes['1.2.0']!.every((part) => !('tag' in part))).toBe(true);
    // No link of its own, or one that names some other tag: its shape, as before.
    expect(journal(written.join('\n'), 'desktop').releases[0]!.changelogUrl).toContain('/blob/desktop-v2.0.0-rc.1/');
    const astray = [...written, '[2.0.0-rc.1]: https://github.com/acltabontabon/draft-canvas/compare/v1.2.0...main', ''].join('\n');
    expect(journal(astray, 'desktop').releases[0]!.changelogUrl).toContain('/blob/desktop-v2.0.0-rc.1/');
  });

  // The bracketed headings are reference links; without a definition they render as literal
  // "[1.11.0]" on GitHub. They went four releases stale before this check existed.
  it('links every version heading, and [Unreleased] compares from the newest release', () => {
    const defined = new Set([...changelog.matchAll(/^\[([^\]]+)\]: https:\/\/github\.com\//gm)].map((match) => match[1]));
    const versions = parseChangelog(changelog).map((entry) => entry.version);
    const missing = versions.filter((version) => !defined.has(version));
    expect(missing, `add a "[X.Y.Z]: https://github.com/acltabontabon/draft-canvas/compare/…" line to the end of CHANGELOG.md for: ${missing.join(', ')}`).toEqual([]);
    const newest = versions.find((version) => !version.includes('-'));
    expect(changelog).toContain(`[Unreleased]: https://github.com/acltabontabon/draft-canvas/compare/v${newest}...main`);
  });

  it('1.10.0-alpha.2’s desktop notes carry its shared and desktop changes, and its web notes no desktop ones', () => {
    const desktop = releaseBody('desktop-v1.10.0-alpha.2', changelog);
    const web = releaseBody('desktop-v1.10.0-alpha.2', changelog, { platform: 'web' });
    expect(desktop).toContain('Diagrams open framed to fit');
    expect(desktop).toContain('Rename in place');
    expect(web).toContain('Diagrams open framed to fit');
    expect(web).not.toContain('Rename in place');
    expect(web).not.toContain('Find a diagram');
  });

  it('What’s New never shows the same version twice, and the frozen archive stops at 1.9.4', () => {
    const versions = PRODUCT_RELEASES.map((release) => release.version);
    expect(new Set(versions).size).toBe(versions.length);
    expect(ARCHIVED_RELEASES.every((release) => compareVersions(release.version, '1.9.4') <= 0)).toBe(true);
    const tagOf = releaseTags(changelog);
    expect(PRODUCT_RELEASES.every((release) => release.changelogUrl?.startsWith(`https://github.com/acltabontabon/draft-canvas/blob/${tagOf(release.version)}/CHANGELOG.md#`))).toBe(true);
  });

  it('keeps the release workflows’ tags, prerelease flags, titles and assets as they were', () => {
    const release = read('.github/workflows/release.yml');
    expect(release).toContain(`- 'v[0-9]+.[0-9]+.[0-9]+'`);
    expect(release).toContain('node scripts/release-notes.mjs "$GITHUB_REF_NAME"');
    expect(release).toContain("prerelease: ${{ needs.channel.outputs.prerelease == 'true' }}");
    expect(release).toContain('make_latest: false');
    const desktop = read('.github/workflows/desktop-release.yml');
    expect(desktop).toContain(`- 'desktop-v[0-9]+.[0-9]+.[0-9]+-*'`);
    expect(desktop).toContain('node scripts/release-notes.mjs "$TAG" > notes.md');
    expect(desktop).toContain('--draft --prerelease --verify-tag');
    expect(desktop).toContain('--title "Draft Canvas $VERSION"');
    expect(desktop).toContain('--draft=false --prerelease --latest=false');
    expect(desktop).toContain('installer: Draft-Canvas_VERSION_macOS_arm64.dmg');
    expect(desktop).toContain('installer: Draft-Canvas_VERSION_Windows_x64.exe');
  });

  it('prints the release notes when the script is reached through a linked folder', () => {
    // Node runs a script from its real path, so a check against argv[1] as given never matched a
    // linked checkout and the script exited 0 having printed nothing.
    const dir = mkdtempSync(join(tmpdir(), 'dc-linked-scripts-'));
    const linked = join(dir, 'scripts');
    // A junction on Windows, which needs no special rights; a plain link elsewhere.
    symlinkSync(join(root, 'scripts'), linked, 'junction');
    try {
      const stable = parseChangelog(read('CHANGELOG.md')).find((entry) => !entry.version.includes('-'));
      const tag = `v${stable?.version}`;
      const run = spawnSync(process.execPath, [join(linked, 'release-notes.mjs'), tag], { encoding: 'utf8' });
      expect(run.status, run.stderr).toBe(0);
      expect(run.stdout.trim()).not.toBe('');
    } finally {
      // The link itself first, so removing the folder can never reach into the real scripts.
      unlinkSync(linked);
      rmSync(dir, { recursive: true, force: true });
    }
  });
});


describe('current installation guidance', () => {
  it('offers Homebrew for stable desktop releases', () => {
    const command = 'brew install --cask acltabontabon/tap/draft-canvas';
    for (const version of ['1.13.0', '1.13.1']) {
      for (const platform of ['all', 'desktop', 'web'] as const) {
        const body = releaseBody(`v${version}`, read('CHANGELOG.md'), { platform });
        expect(body.includes(command)).toBe(platform !== 'web');
        expect(body).not.toContain('### Run it on your own server');
      }
    }
  });

  it('links the command-line tool and the GitHub Action from 2.0 on, and never from a release without them', () => {
    const two = CHANGELOG.replace(
      '## [1.10.0]',
      '## [2.0.1-alpha.1] - 2026-12-11\n\n### Desktop\n\n#### Fixed\n\n- A fix.\n\n## [2.0.0] - 2026-12-10\n\nOne canvas.\n\n### Shared\n\n#### Added\n\n- Checks.\n\n## [1.10.0]',
    );
    const body = releaseBody('v2.0.0', two);
    expect(body).toContain('### Command line and CI');
    expect(body).toContain('[`Draft-Canvas_2.0.0_cli.mjs`](https://github.com/acltabontabon/draft-canvas/releases/download/v2.0.0/Draft-Canvas_2.0.0_cli.mjs)');
    expect(body).toContain('`uses: acltabontabon/draft-canvas@v2.0.0`');
    expect(body).toContain('https://draftcanvas.dev/docs/checking-a-diagram/#as-a-github-action');
    // The file is named as the release workflow names it, which is the name the action downloads.
    expect(read('.github/workflows/desktop-release.yml')).toContain('Draft-Canvas_${VERSION}_cli.mjs');
    expect(commandLine('v2.0.0')).toContain(assetName('v2.0.0'));
    // One platform's notes are a preview of that platform, not the page the files are on.
    for (const platform of ['web', 'desktop'] as const) expect(releaseBody('v2.0.0', two, { platform })).not.toContain('### Command line and CI');
    // A desktop preview carries the file; the action takes a release tag only.
    const preview = releaseBody('desktop-v2.0.1-alpha.1', two);
    expect(preview).toContain('/releases/download/desktop-v2.0.1-alpha.1/Draft-Canvas_2.0.1-alpha.1_cli.mjs');
    expect(preview).not.toContain('uses: acltabontabon/draft-canvas@');
    // Before the tool existed there is no file to link.
    for (const tag of ['v1.10.0', 'desktop-v1.10.0-alpha.2']) {
      expect(commandLine(tag)).toBe('');
      expect(releaseBody(tag, CHANGELOG)).not.toContain('_cli.mjs');
    }
    for (const version of ['1.13.0', '1.13.1', '1.22.1']) expect(releaseBody(`v${version}`, read('CHANGELOG.md'))).not.toContain('### Command line and CI');
  });

  it('does not advertise the stable cask for a preview', () => {
    const preview = releaseBody('desktop-v1.10.0-alpha.2', CHANGELOG);
    expect(preview).not.toContain('brew install');
    const rc = releaseBody('v1.10.0-rc.1', CHANGELOG.replace('## [1.10.0]', '## [1.10.0-rc.1]'));
    expect(rc).not.toContain('brew install');
  });
});
