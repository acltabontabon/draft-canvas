import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { transformWithOxc } from 'vite';
import { describe, expect, it } from 'vitest';
import { desktopNotes, majorNotice } from '../../scripts/update-manifest.mjs';

/**
 * A new major's update notes are read by copies already installed, through the panel each one shipped
 * with. These are that panel's notes renderer as released in v1.10.0 (the first desktop release, which
 * shows a link as its raw text) and v1.22.1 (the last before 2.0), vendored because CI's checkout has
 * no tags. Each is run as it was written, so the notice is checked against the code people have.
 */
const FIXTURES = join(__dirname, '../fixtures/update-panels');
const RELEASES = ['v1.10.0', 'v1.22.1'] as const;
const FILES = { 'updates.ts.txt': 'src/desktop/updates.ts', 'Updates.tsx.txt': 'src/desktop/ui/Updates.tsx' } as const;

const fixture = (tag: string, name: keyof typeof FILES) => readFileSync(join(FIXTURES, tag, name), 'utf8');

type ReleaseNotes = (props: { notes: string | null }) => React.ReactNode;

/** The release's own `ReleaseNotes`, with the `parseNotes` and `inlineParts` it was released with. */
async function releasedNotes(tag: string): Promise<ReleaseNotes> {
  // ReleaseNotes needs nothing from the imports, so they go, and exports become plain declarations:
  // the two files then run as one script whose last expression is the component.
  const strip = (source: string) => source.replace(/^import [^;]*;\n/gm, '').replace(/^export (?=(?:function|const|let|type|interface)\b)/gm, '');
  const source = `${strip(fixture(tag, 'updates.ts.txt'))}\n${strip(fixture(tag, 'Updates.tsx.txt'))}\n;({ ReleaseNotes });\n`;
  const { code } = await transformWithOxc(source, `${tag}-updates.tsx`, { lang: 'tsx', jsx: { runtime: 'classic' } });
  return (runInNewContext(code, { React }) as { ReleaseNotes: ReleaseNotes }).ReleaseNotes;
}

const hasTag = (tag: string) => {
  try {
    execFileSync('git', ['rev-parse', '--verify', '--quiet', `refs/tags/${tag}`], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
};

const CHANGELOG = [
  '# Changelog',
  '',
  '## [2.0.0] - 2026-12-20',
  '',
  '### Desktop',
  '',
  '- **Preview**: read the [guide](https://draftcanvas.dev/docs) for what changed.',
  '',
  '## [1.22.1] - 2026-11-27',
  '',
  '### Desktop',
  '',
  '- A fix.',
  '',
].join('\n');

describe('a new major’s notes in the panels already installed', () => {
  it.each(RELEASES)('are the code %s shipped', (tag) => {
    if (!hasTag(tag)) return; // A shallow checkout; the fixture was taken from the tag.
    for (const [name, path] of Object.entries(FILES)) {
      const shipped = execFileSync('git', ['show', `${tag}:${path}`], { encoding: 'utf8' });
      expect(fixture(tag, name as keyof typeof FILES), `${tag} ${path}`).toBe(shipped);
    }
  });

  it.each(RELEASES)('open with the notice as one plain paragraph in %s', async (tag) => {
    const notes = desktopNotes(CHANGELOG, '2.0.0', 'v2.0.0');
    expect(notes.startsWith(`${majorNotice(2)}\n\n`)).toBe(true);

    const ReleaseNotes = await releasedNotes(tag);
    const host = document.createElement('div');
    host.innerHTML = renderToStaticMarkup(<ReleaseNotes notes={notes} />);
    const section = host.querySelector('section')!;
    const first = section.firstElementChild!;
    expect(first.tagName).toBe('P');
    expect(first.getAttribute('data-kind')).toBe('text');
    expect(first.textContent).toBe(
      "Draft Canvas 2.0 is a new chapter: diagrams you save in 2.0 can't be opened by 1.x. Before its first 2.0 save, a copy of each 1.x diagram is kept.",
    );
    expect(first.children).toHaveLength(0);
    // The release's own notes still follow, under their heading.
    expect(section.querySelector('h3')?.textContent).toBe('Desktop');
    expect(section.textContent).toContain('Preview');
  });
});
