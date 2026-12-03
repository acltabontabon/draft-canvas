// @vitest-environment node
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Who may write the open diagram from outside the person's own hands.
 *
 * `editorStore.applyToFile` is the person at this window and is held by the viewer. Two other
 * writers are not: the person's agent, and the completion of a history operation a crash left half
 * done. Each is its own function with exactly one legitimate caller. They are entry points for
 * those two writers and must never become a way round the viewer for anything else, so who calls
 * them is held here: a new caller is a decision, made in this file.
 */
const WRITERS: Record<string, string[]> = {
  applyExternalChange: ['src/host/agentBridge.ts'],
  applyRecovery: ['src/store/evolution/operations.ts'],
  // Called by the experience controller only: what finishes work already under way while a change
  // to the viewer waits. Anything else calling these could write while nothing may.
  settling: ['src/commands/experience.ts'],
  beginSettlement: ['src/commands/experience.ts'],
  putDownAuthoring: ['src/commands/experience.ts'],
};

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

const ROOT = process.cwd();
const FILES = sources(join(ROOT, 'src')).map((path) => ({ path: relative(ROOT, path).split('\\').join('/'), text: readFileSync(path, 'utf8') }));

describe('writers from outside the person’s own hands', () => {
  it.each(Object.entries(WRITERS))('%s is used only where it belongs', (name, allowed) => {
    // Module functions can only be reached by importing them by name from the store.
    const imported = new RegExp(`import\\s*(?:type\\s*)?\\{[^}]*\\b${name}\\b[^}]*\\}\\s*from\\s*['"][^'"]*editorStore['"]`);
    const users = FILES.filter((file) => imported.test(stripComments(file.text))).map((file) => file.path);
    expect(users.sort()).toEqual([...allowed].sort());
  });

  it('are not reachable through the store: nothing on it writes for the outside', () => {
    const store = FILES.find((file) => file.path === 'src/store/editorStore.ts')!.text;
    // Module functions, not actions: a caller has to import them by name, which the check above sees.
    for (const name of ['applyExternalChange', 'applyRecovery']) {
      expect(store).toMatch(new RegExp(`export function ${name}\\(`));
      expect(store).not.toMatch(new RegExp(`^\\s+${name}\\(`, 'm'));
    }
  });

  it('refuse where access is read-only, as the person’s own writes do', () => {
    const store = FILES.find((file) => file.path === 'src/store/editorStore.ts')!.text;
    for (const name of ['applyExternalChange', 'applyRecovery']) {
      const body = store.slice(store.indexOf(`export function ${name}(`)).split('\n}\n')[0]!;
      expect(body).toContain('if (interaction) return false;');
      expect(body).toContain('if (useUiStore.getState().readOnly) return false;');
    }
  });
});

function stripComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
}
