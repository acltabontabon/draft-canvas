import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { REPO_LIMITS } from '../../src/discovery/reader';
import * as refusals from '../../src/discovery/refusals';
import { holdsPrivateKey, plainName, plainPath, refusedName } from '../../src/discovery/refusals';
import { MAX_ENTRIES, MAX_LISTING_BYTES } from '../../src/sources/directoryReader';
import { MAX_IGNORE_BYTES, MAX_IGNORE_RULES } from '../../src/discovery/ignore';

/**
 * The desktop app's reader is Rust and the browser's is TypeScript, and they have to refuse the
 * same names and stop at the same limits. Neither is made from the other: this reads the Rust
 * source and holds the two equal, and runs the browser's rules over the one list of names the
 * Rust tests run theirs over.
 */

const ROOT = join(import.meta.dirname, '..', '..');
const RUST = join(ROOT, 'src-tauri', 'src', 'sources');
const names = readFileSync(join(RUST, 'names.rs'), 'utf8');
const reader = readFileSync(join(RUST, 'reader.rs'), 'utf8');
const ignore = readFileSync(join(RUST, 'ignore.rs'), 'utf8');
const corpus = JSON.parse(readFileSync(join(ROOT, 'tests', 'fixtures', 'source-reader', 'names.json'), 'utf8')) as {
  refused: (string | [string, string])[];
  read: (string | [string, string])[];
  notPlain: string[];
  keys: string[];
  notKeys: string[];
};

/** The string literals of `pub const NAME: … = &[ … ];` in a Rust file, in order. */
function rustList(source: string, name: string): string[] {
  const found = new RegExp(`pub const ${name}: [^=]+= &\\[([\\s\\S]*?)\\];`).exec(source);
  if (!found) throw new Error(`${name} is not in the Rust source`);
  return [...found[1]!.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((match) => match[1]!);
}

function rustValue(source: string, pattern: RegExp): number {
  const found = pattern.exec(source);
  if (!found) throw new Error(`${pattern} is not in the Rust source`);
  // `2 * 1024 * 1024`, `50_000`: products of plain numbers, worked out without evaluating anything.
  return found[1]!.split('*').reduce((product, factor) => product * Number(factor.replace(/_/g, '').trim()), 1);
}

describe('the two readers refuse the same names', () => {
  it.each(['VCS_DIRS', 'IGNORED_DIRS', 'HIDDEN_NAMES_READ', 'SECRET_NAMES', 'SECRET_PREFIXES', 'SECRET_WORD_STARTS', 'SECRET_SUFFIXES', 'SECRET_WORDS', 'SECRET_WORD_EXTENSIONS', 'KEY_LINES'] as const)(
    '%s is the same list in Rust and in TypeScript',
    (name) => {
      expect(rustList(names, name)).toEqual([...refusals[name]]);
      expect(refusals[name].length).toBeGreaterThan(0);
    },
  );

  it('SECRET_IN is the same pairs', () => {
    const flat = rustList(names, 'SECRET_IN');
    const pairs = flat.flatMap((_, index) => (index % 2 === 0 ? [[flat[index]!, flat[index + 1]!]] : []));
    expect(pairs).toEqual(refusals.SECRET_IN.map((pair) => [...pair]));
  });

  it('a private key is looked for the same way', () => {
    expect(/pub const KEY_OPENING: &str = "([^"]*)";/.exec(names)![1]).toBe(refusals.KEY_OPENING);
    expect(/pub const KEY_WORDS: &str = "([^"]*)";/.exec(names)![1]).toBe(refusals.KEY_WORDS);
    expect(rustValue(names, /pub const KEY_REACH: usize = ([^;]+);/)).toBe(refusals.KEY_REACH);
    expect(rustValue(names, /pub const MAX_NAME_BYTES: usize = ([^;]+);/)).toBe(refusals.MAX_NAME_BYTES);
    expect(rustValue(names, /pub const MAX_PATH_BYTES: usize = ([^;]+);/)).toBe(refusals.MAX_PATH_BYTES);
    expect(rustValue(reader, /const BINARY_SAMPLE: usize = ([^;]+);/)).toBe(refusals.BINARY_SAMPLE);
  });

  it('every name is lower case, as it is compared', () => {
    for (const list of [refusals.VCS_DIRS, refusals.IGNORED_DIRS, refusals.HIDDEN_NAMES_READ, refusals.SECRET_NAMES, refusals.SECRET_PREFIXES, refusals.SECRET_WORD_STARTS, refusals.SECRET_SUFFIXES, refusals.SECRET_WORDS, refusals.SECRET_WORD_EXTENSIONS, refusals.SECRET_IN.flat()]) {
      for (const name of list) expect(name).toBe(name.toLowerCase());
    }
  });
});

describe('the two readers stop at the same limits', () => {
  it('the limits of a run are the ones the pure core names', () => {
    expect(rustValue(reader, /max_files: ([0-9_ *]+),/)).toBe(REPO_LIMITS.maxFiles);
    expect(rustValue(reader, /max_depth: ([0-9_ *]+),/)).toBe(REPO_LIMITS.maxDepth);
    expect(rustValue(reader, /max_file_bytes: ([0-9_ *]+),/)).toBe(REPO_LIMITS.maxFileBytes);
    expect(rustValue(reader, /max_reads: ([0-9_ *]+),/)).toBe(REPO_LIMITS.maxReads);
    expect(REPO_LIMITS).toEqual({ maxFiles: 50_000, maxDepth: 24, maxFileBytes: 2 * 1024 * 1024, maxReads: 5_000 });
  });

  it('and their own', () => {
    expect(rustValue(reader, /max_entries: ([0-9_ *]+),/)).toBe(MAX_ENTRIES);
    expect(rustValue(reader, /max_listing_bytes: ([0-9_ *]+),/)).toBe(MAX_LISTING_BYTES);
    expect(rustValue(ignore, /pub const MAX_IGNORE_BYTES: u64 = ([^;]+);/)).toBe(MAX_IGNORE_BYTES);
    expect(rustValue(ignore, /pub const MAX_IGNORE_RULES: usize = ([^;]+);/)).toBe(MAX_IGNORE_RULES);
  });
});

describe('one list of names, run by both', () => {
  const split = (entry: string | [string, string]): [string | null, string] => (typeof entry === 'string' ? [null, entry] : entry);

  it('refuses what the list says is refused', () => {
    expect(corpus.refused.length).toBeGreaterThan(80);
    for (const entry of corpus.refused) expect(refusedName(...split(entry)), JSON.stringify(entry)).not.toBeNull();
  });

  it('reads what the list says is read', () => {
    for (const entry of corpus.read) expect(refusedName(...split(entry)), JSON.stringify(entry)).toBeNull();
  });

  it('takes no name a platform would read as something else', () => {
    for (const name of corpus.notPlain) expect(plainName(name), JSON.stringify(name)).toBe(false);
    expect(plainName('App.java')).toBe(true);
    expect(plainName('設計.md')).toBe(true);
    expect(plainName('x'.repeat(256))).toBe(false);
    // Three bytes a letter: 86 of them are past what a name may be.
    expect(plainName('設'.repeat(86))).toBe(false);
  });

  it('knows a private key by how it opens', () => {
    for (const text of corpus.keys) expect(holdsPrivateKey(text), text).toBe(true);
    for (const text of corpus.notKeys) expect(holdsPrivateKey(text), text).toBe(false);
  });

  it('says why', () => {
    expect(refusedName(null, '.git')).toBe('vcs');
    expect(refusedName(null, 'node_modules')).toBe('ignored');
    expect(refusedName(null, '.env.production')).toBe('secret');
    expect(refusedName(null, '.vscode')).toBe('hidden');
    expect(refusedName('.docker', 'config.json')).toBe('secret');
    expect(refusedName('app', 'config.json')).toBeNull();
  });

  it('judges a name in ASCII alone, as the Rust side does', () => {
    // The Kelvin sign lowercases to `k` in JavaScript. Here it is another letter; a reader that
    // reads only what it listed is what keeps it from being a second name for a key file.
    expect(refusedName(null, 'server.\u212aey')).toBeNull();
    expect(refusedName(null, 'server.KEY')).toBe('secret');
  });

  it('takes a path only as plain names', () => {
    expect(plainPath('src/main/App.java')).toEqual(['src', 'main', 'App.java']);
    for (const path of ['', '/etc/passwd', '../x', 'a/../b', 'a/./b', 'a//b', 'a/b/', 'a\\b', 'C:/x', 'a/b:c', 'a/NUL', 'a/.env.']) expect(plainPath(path), path).toBeNull();
    expect(plainPath('a/'.repeat(600))).toBeNull();
  });
});
