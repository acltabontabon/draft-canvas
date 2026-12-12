import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ignored, MAX_IGNORE_RULES, NO_IGNORES, parseIgnore, rulesOf, withIgnores, type Ignores } from '../../src/discovery/ignore';

/** The cases `src-tauri/src/sources/ignore.rs` is run against: the two matchers have to agree on every one. */
const corpus = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'fixtures', 'source-reader', 'gitignore.json'), 'utf8')) as {
  cases: { name: string; files: { in: string; text: string }[]; ignored: string[]; kept: string[] }[];
};

const namesOf = (path: string): string[][] => path.split('/').map((name) => [...name]);

/** A path is ignored when a pattern takes it as a file, or any folder above it as a folder: how a walk meets it. */
function hidden(ignores: Ignores, path: string): boolean {
  const names = namesOf(path);
  return names.some((_, index) => ignored(ignores, names.slice(0, index + 1), index + 1 < names.length));
}

describe('.gitignore, as both readers read it', () => {
  it.each(corpus.cases)('$name', ({ files, ignored: gone, kept }) => {
    // As a walk holds them: the patterns of the folders a path is under, and no others.
    const under = (path: string): Ignores =>
      files.reduce((ignores, file) => (file.in === '' ? withIgnores(ignores, 0, rulesOf(file.text)) : path.startsWith(`${file.in}/`) ? withIgnores(ignores, file.in.split('/').length, rulesOf(file.text)) : ignores), NO_IGNORES);
    for (const path of gone) expect(hidden(under(path), path), `${path} should be ignored`).toBe(true);
    for (const path of kept) expect(hidden(under(path), path), `${path} should be kept`).toBe(false);
  });

  it('has cases to run', () => {
    expect(corpus.cases.length).toBeGreaterThanOrEqual(8);
  });

  it('skips a line that hides nothing in Git either', () => {
    for (const line of ['', '   ', '# comment', '!negated', '[unclosed', 'trailing\\', '/', '../up', 'a/../b', '[[:nope:]]']) expect(parseIgnore(line), line).toBeNull();
    expect(parseIgnore('*.log')).not.toBeNull();
  });

  it('reads a long file up to its limit of patterns, and Windows line endings', () => {
    expect(rulesOf(Array.from({ length: MAX_IGNORE_RULES + 50 }, (_, n) => `f${n}.txt`).join('\n'))).toHaveLength(MAX_IGNORE_RULES);
    const rules = withIgnores(NO_IGNORES, 0, rulesOf('target/\r\n*.log\r\n'));
    expect(hidden(rules, 'target/x.class')).toBe(true);
    expect(hidden(rules, 'run.log')).toBe(true);
  });

  it('keeps a nested file to its own folder', () => {
    const ignores = withIgnores(withIgnores(NO_IGNORES, 0, rulesOf('*.log')), 2, rulesOf('/local.yml\nout/'));
    expect(hidden(ignores, 'a/b/local.yml')).toBe(true);
    expect(hidden(ignores, 'a/local.yml')).toBe(false);
    expect(hidden(ignores, 'out/x.txt')).toBe(false);
    expect(hidden(ignores, 'a/b/c/x.log')).toBe(true);
  });
});
