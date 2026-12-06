import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';

/**
 * Whether this machine lets a test make a symbolic link. Windows refuses one (`EPERM`) unless
 * Developer Mode is on or the process is elevated, so a test that needs one skips there rather
 * than fail; where links can be made, Windows included, the test runs.
 */
export const symlinksAllowed: boolean = (() => {
  const at = mkdtempSync(join(tmpdir(), 'draftcanvas-symlink-probe-'));
  try {
    writeFileSync(join(at, 'target'), '');
    symlinkSync(join(at, 'target'), join(at, 'link'));
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EPERM') return false;
    throw error;
  } finally {
    rmSync(at, { recursive: true, force: true });
  }
})();

/**
 * `text` with `dir` written as `<dir>`, so what the command line printed reads the same on every
 * machine. On Windows the path it prints after the folder is in `\`s, doubled in JSON, and comes
 * back in `/`s; elsewhere nothing but the folder changes.
 */
export function scrubDir(text: string, dir: string): string {
  const named = text.split(JSON.stringify(dir).slice(1, -1)).join('<dir>').split(dir).join('<dir>');
  if (sep !== '\\') return named;
  return named.replace(/<dir>(?:(?:\\\\|\\)[\w.-]+)+/g, (path) => path.replace(/\\\\|\\/g, '/'));
}
