#!/usr/bin/env node
/**
 * Builds the web editor of released 1.x versions, from their tags, and of this checkout, for the
 * real-build upgrade fence test (`e2e/fence/`). Each build lands in
 * `node_modules/.cache/draft-canvas-fence/<name>/` and is reused while it is there.
 *
 *   node scripts/fence-builds.mjs            # v1.1.0, v1.9.4, v1.22.1 and this checkout
 *   node scripts/fence-builds.mjs --current  # this checkout only (after a change)
 *
 * Old releases are built in a temporary git worktree with their own lockfile, exactly as they were
 * released, so what the test serves is what people have open in their tabs.
 */
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

/** v1.1.0: the newest release with no handler for a newer version's upgrade (it holds storage).
 *  v1.9.4: the last release before the 1.10 storage format, with that handler.
 *  v1.22.1: the release `main` is on. */
export const RELEASES = ['v1.1.0', 'v1.9.4', 'v1.22.1'];
export const CACHE = resolve('node_modules/.cache/draft-canvas-fence');

function run(command, args, cwd) {
  execFileSync(command, args, { cwd, stdio: 'inherit', env: { ...process.env, CI: '1' } });
}

function buildRelease(tag) {
  const out = join(CACHE, tag);
  if (existsSync(join(out, 'index.html'))) {
    console.log(`fence: ${tag} already built`);
    return;
  }
  const source = mkdtempSync(join(tmpdir(), `draft-canvas-${tag}-`));
  try {
    run('git', ['worktree', 'add', '--detach', source, tag], process.cwd());
    run('npm', ['ci', '--no-audit', '--no-fund'], source);
    run('npm', ['run', 'build'], source);
    mkdirSync(CACHE, { recursive: true });
    cpSync(join(source, 'dist'), out, { recursive: true });
    console.log(`fence: built ${tag}`);
  } finally {
    try {
      run('git', ['worktree', 'remove', '--force', source], process.cwd());
    } catch {
      rmSync(source, { recursive: true, force: true });
    }
  }
}

function buildCurrent() {
  run('npm', ['run', 'build'], process.cwd());
  const out = join(CACHE, 'current');
  rmSync(out, { recursive: true, force: true });
  mkdirSync(CACHE, { recursive: true });
  cpSync('dist', out, { recursive: true });
  console.log('fence: built this checkout');
}

const currentOnly = process.argv.includes('--current');
if (!currentOnly) for (const tag of RELEASES) buildRelease(tag);
buildCurrent();
