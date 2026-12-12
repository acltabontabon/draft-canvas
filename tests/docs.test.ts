import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The documentation's links, checked rather than trusted.
 *
 * Docs move (they did, once, from ALL_CAPS files to `docs/guides` and `docs/reference`), and a
 * moved file leaves every link to it quietly pointing nowhere. This walks the Markdown that GitHub
 * renders and fails on a relative link whose file is gone or whose `#anchor` no longer matches a
 * heading. External URLs are not fetched: the app makes no network calls and neither does its
 * test suite.
 */

const ROOT = join(import.meta.dirname, '..');

/** Markdown a reader can land on. Dependencies and build output are not docs. */
function markdownFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    // Dot-directories are tooling (`.git`) —
    // except `.github`, whose issue and PR templates are Markdown a reader lands on.
    // `target` is cargo's build output (src-tauri/), `gen` the schemas Tauri regenerates there.
    // `dist-web` is the assembled site, whose docs copy only the media a guide references.
    // `marketing/launch-film` is a local-only working folder (git-ignored): its notes link to renders that come and go.
    if (['node_modules', 'dist', 'dist-desktop', 'dist-web', 'target', 'gen', 'test-results', 'playwright-report', 'launch-film'].includes(entry)) continue;
    if (entry.startsWith('.') && entry !== '.github') continue;
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) out.push(...markdownFiles(path));
    else if (entry.endsWith('.md')) out.push(path);
  }
  return out;
}

/** The text of a Markdown file with fenced code removed — a `[x](y)` in an example is not a link. */
function prose(file: string): string {
  return readFileSync(file, 'utf8').replace(/^(```|~~~)[\s\S]*?^\1/gm, '');
}

/** GitHub's heading-to-anchor rule: lowercase, drop punctuation, spaces to hyphens. */
function slug(heading: string): string {
  return heading
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{N} _-]/gu, '')
    .replace(/ /g, '-');
}

function anchorsOf(file: string): Set<string> {
  const seen = new Map<string, number>();
  const anchors = new Set<string>();
  for (const [, heading] of prose(file).matchAll(/^#{1,6}\s+(.+?)\s*#*\s*$/gm)) {
    const base = slug(heading!);
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    anchors.add(n === 0 ? base : `${base}-${n}`);
  }
  // Explicit anchors, for the few places that need one.
  for (const [, id] of readFileSync(file, 'utf8').matchAll(/<a\s+(?:name|id)="([^"]+)"/g)) anchors.add(id!);
  return anchors;
}

const FILES = markdownFiles(ROOT);
/** A file's path from the root with `/` on every platform: the checks below are written that way. */
const rel = (file: string) => relative(ROOT, file).split(sep).join('/');

describe('documentation links', () => {
  it('finds the docs', () => {
    expect(FILES.map(rel)).toEqual(expect.arrayContaining(['README.md', 'docs/index.md']));
  });

  it('every relative link resolves to a file, and every #anchor to a heading', () => {
    const broken: string[] = [];
    for (const file of FILES) {
      // `[text](target)` — a target may not contain spaces or a closing parenthesis.
      for (const [, target] of prose(file).matchAll(/\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
        if (/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(target!)) continue; // https:, mailto:, …
        const [pathPart, anchor] = target!.split('#') as [string, string | undefined];
        const dest = pathPart === '' ? file : resolve(dirname(file), pathPart);
        if (!existsSync(dest)) {
          broken.push(`${rel(file)} → ${target} (no such file)`);
        } else if (anchor && dest.endsWith('.md') && !anchorsOf(dest).has(anchor)) {
          broken.push(`${rel(file)} → ${target} (no such heading)`);
        }
      }
    }
    expect(broken).toEqual([]);
  });

  it('keeps docs filenames lowercase kebab-case', () => {
    const offenders = FILES.map(rel).filter(
      (f) => f.startsWith(`docs${'/'}`) && !/^docs\/([a-z0-9-]+\/)*[a-z0-9-]+\.md$/.test(f),
    );
    expect(offenders).toEqual([]);
  });
});

describe('the README', () => {
  /**
   * While a major version is being built, the README describes it and says so in a note between
   * `in-development` markers. The note is true until that version is released and false the moment
   * it is: left in, the front page would tell people the release they just installed is not out.
   */
  it('says a version is in development only until that version is released', () => {
    const readme = readFileSync(join(ROOT, 'README.md'), 'utf8');
    const note = /<!-- in-development:start -->([\s\S]*?)<!-- in-development:end -->/.exec(readme);
    if (!note) return;
    const named = /Draft Canvas (\d+)\.0 is in development/.exec(note[1]!);
    expect(named, 'the note names the version it is about').not.toBeNull();
    const { version } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { version: string };
    const stable = /^(\d+)\.\d+\.\d+$/.exec(version);
    // A prerelease of that version is still not the release: the note stands through a beta.
    if (stable) expect(Number(stable[1]), `package.json is ${version}: remove the README's in-development note`).toBeLessThan(Number(named![1]));
  });
});
