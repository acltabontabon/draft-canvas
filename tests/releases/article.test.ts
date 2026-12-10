import { describe, expect, it } from 'vitest';
import releases from 'virtual:release-highlights';
import notes from 'virtual:release-notes';
import { articleLines, inlineOf, readArticle, releaseTag, resolveNoteLink } from '../../src/releases/article';

const plain = (inline: { text: string }[]) => inline.map((part) => part.text).join('');

describe('a release’s notes as an article', () => {
  const body = [
    '#### Added',
    '',
    '- **Sequence diagrams** — press `L` to start with a participant. See',
    '  [Sequence diagrams](docs/guides/sequence-diagrams.md#participants).',
    '  - A nested point.',
    '- **Present** now walks a diagram that has no flows.',
    '',
    '#### Fixed',
    '',
    '- A connector no longer loses its label.',
    '',
    'A closing paragraph',
    'over two lines.',
    '',
    '```sh',
    'draftcanvas check',
    '```',
  ].join('\n');

  it('groups changes by their kind, in the order written', () => {
    const [section] = readArticle([{ platform: 'shared', body }], '1.20.0');
    expect(section!.platform).toBe('shared');
    expect(section!.groups.map((group) => group.category)).toEqual(['added', 'fixed']);
  });

  it('reads a change’s name apart from what it does', () => {
    const [section] = readArticle([{ platform: 'shared', body }], '1.20.0');
    const list = section!.groups[0]!.blocks[0]!;
    if (list.kind !== 'list') throw new Error('expected a list');
    expect(list.items[0]!.lead).toBe('Sequence diagrams');
    // Set under its name, the rest is a sentence of its own.
    expect(plain(list.items[0]!.text)).toBe('Press L to start with a participant. See Sequence diagrams.');
    expect(list.items[0]!.children.map((child) => plain(child.text))).toEqual(['A nested point.']);
    // Bold that only opens a sentence is emphasis, not a name.
    expect(list.items[1]!.lead).toBeUndefined();
    expect(plain(list.items[1]!.text)).toBe('Present now walks a diagram that has no flows.');
  });

  it('keeps paragraphs whole and code as written', () => {
    const [section] = readArticle([{ platform: 'shared', body }], '1.20.0');
    const blocks = section!.groups[1]!.blocks;
    expect(blocks.map((block) => block.kind)).toEqual(['list', 'paragraph', 'code']);
    expect(blocks[1]!.kind === 'paragraph' && plain(blocks[1]!.text)).toBe('A closing paragraph over two lines.');
    expect(blocks[2]!.kind === 'code' && blocks[2]!.text).toBe('draftcanvas check');
  });

  it('reads notes written before categories had platforms', () => {
    const [section] = readArticle([{ body: '### Added\n\n- One thing.\n\n### Notes\n\nA remark.' }], '0.3.0');
    expect(section!.platform).toBeNull();
    expect(section!.groups.map((group) => [group.category, group.title])).toEqual([
      ['added', null],
      [null, 'Notes'],
    ]);
  });

  it('leaves out a part with nothing in it', () => {
    expect(readArticle([{ platform: 'web', body: '\n\n' }], '1.0.0')).toEqual([]);
  });

  it('gives every line as plain words, for search', () => {
    const lines = articleLines(readArticle([{ platform: 'shared', body }], '1.20.0'));
    expect(lines).toContain('Sequence diagrams: Press L to start with a participant. See Sequence diagrams.');
    expect(lines).toContain('A connector no longer loses its label.');
    expect(lines).toContain('draftcanvas check');
  });
});

describe('where a link in the notes leads', () => {
  it('a guide is the published guide', () => {
    expect(resolveNoteLink('docs/guides/library.md#projects', 'v1.20.0')).toBe('https://draftcanvas.dev/docs/library/#projects');
    expect(resolveNoteLink('./docs/reference/architecture.md', 'v1.20.0')).toBe('https://draftcanvas.dev/docs/architecture/');
    expect(resolveNoteLink('docs/index.md', 'v1.20.0')).toBe('https://draftcanvas.dev/docs/');
  });

  it('any other file is that file at the release’s own tag', () => {
    expect(resolveNoteLink('CONTRIBUTING.md#principles', 'v1.20.0')).toBe('https://github.com/acltabontabon/draft-canvas/blob/v1.20.0/CONTRIBUTING.md#principles');
    expect(releaseTag('1.20.0')).toBe('v1.20.0');
    expect(releaseTag('1.12.0-beta.1')).toBe('desktop-v1.12.0-beta.1');
  });

  // A prerelease of everything is tagged `vX.Y.Z-rc.N`, which its version alone can't say.
  it('a part that says which tag it was written at has its links resolved there', () => {
    const body = '#### Added\n\n- See [how to contribute](CONTRIBUTING.md).';
    const at = (parts: Parameters<typeof readArticle>[0], version: string) => JSON.stringify(readArticle(parts, version));
    expect(at([{ platform: 'shared', tag: 'v2.0.0-rc.1', body }], '2.0.0-rc.1')).toContain('/blob/v2.0.0-rc.1/CONTRIBUTING.md');
    expect(at([{ platform: 'shared', from: '2.0.0-rc.1', tag: 'v2.0.0-rc.1', body }], '2.0.0')).toContain('/blob/v2.0.0-rc.1/CONTRIBUTING.md');
    expect(at([{ platform: 'shared', body }], '1.12.0-beta.1')).toContain('/blob/desktop-v1.12.0-beta.1/CONTRIBUTING.md');
    expect(at([{ platform: 'shared', from: '1.12.0-beta.1', body }], '1.12.0')).toContain('/blob/desktop-v1.12.0-beta.1/CONTRIBUTING.md');
  });

  it('only http and https addresses are ever opened', () => {
    expect(resolveNoteLink('https://example.com/a', 'v1.0.0')).toBe('https://example.com/a');
    for (const href of ['javascript:alert(1)', 'data:text/html,x', 'file:///etc/passwd', 'mailto:a@b.c', '//example.com', '/etc/passwd', '#top', '../secrets.md', 'docs/../../x.md']) {
      expect(resolveNoteLink(href, 'v1.0.0'), href).toBeNull();
    }
    // A link that leads nowhere stays the words it was.
    expect(inlineOf('See [the thing](javascript:alert(1)).', 'v1.0.0').some((part) => part.kind === 'link')).toBe(false);
  });

  it('reads bold, emphasis, code and links', () => {
    expect(inlineOf('**Apply** is `one` step, _really_, see [docs](https://example.com).', 'v1.0.0')).toEqual([
      { kind: 'strong', text: 'Apply' },
      { kind: 'text', text: ' is ' },
      { kind: 'code', text: 'one' },
      { kind: 'text', text: ' step, ' },
      { kind: 'em', text: 'really' },
      { kind: 'text', text: ', see ' },
      { kind: 'link', text: 'docs', href: 'https://example.com' },
      { kind: 'text', text: '.' },
    ]);
  });

  it('reads an address in angle brackets as a link to it, as 1.11.0’s notes write one', () => {
    expect(inlineOf('<https://example.com/a/> is now a page.', 'v1.11.0')).toEqual([
      { kind: 'link', text: 'https://example.com/a/', href: 'https://example.com/a/' },
      { kind: 'text', text: ' is now a page.' },
    ]);
    // Only http and https: anything else in angle brackets is the words it was.
    expect(inlineOf('<javascript:alert(1)>', 'v1.0.0')).toEqual([{ kind: 'text', text: '<javascript:alert(1)>' }]);
  });
});

describe('the notes this build ships', () => {
  it('every release in the history has notes, and they read as an article', () => {
    for (const release of releases) {
      const parts = notes[release.version];
      expect(parts, release.version).toBeDefined();
      const sections = readArticle(parts!, release.version);
      expect(sections.length, release.version).toBeGreaterThan(0);
      // Markdown that reached the page would be a parser that missed something.
      for (const line of articleLines(sections)) {
        expect(line, `${release.version}: ${line}`).not.toMatch(/<!--|^#{1,6} /);
      }
    }
  });

  it('every link resolves to an http(s) address', () => {
    for (const release of releases) {
      for (const section of readArticle(notes[release.version]!, release.version)) {
        const texts = section.groups.flatMap((group) =>
          group.blocks.flatMap((block) => (block.kind === 'paragraph' ? [block.text] : block.kind === 'list' ? block.items.flatMap((item) => [item.text, ...item.children.map((child) => child.text)]) : [])),
        );
        for (const part of texts.flat()) {
          if (part.kind === 'link') expect(part.href, release.version).toMatch(/^https?:\/\//);
        }
      }
    }
  });
});
