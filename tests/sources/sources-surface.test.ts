import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { commandsFor } from '../../src/commands/registry';
import { createDocument } from '../../src/document/factory';
import { useEditorStore } from '../../src/store/editorStore';
import { useUiStore } from '../../src/store/uiStore';
import { stubContext } from '../commandStubs';

/**
 * What a person who never connects a source sees of connected sources: one `⌘K` entry, and nothing
 * else. And what their browser loads of it: nothing, until the panel is opened.
 */

const preferences = vi.hoisted(() => new Map<string, string>());
vi.mock('../../src/lib/preferences', () => ({
  readPreference: (key: string) => preferences.get(key) ?? null,
  writePreference: (key: string, value: string) => void preferences.set(key, value),
  removePreference: (key: string) => void preferences.delete(key),
}));

const titles = () => commandsFor(stubContext()).map((command) => command.title);

beforeEach(() => {
  preferences.clear();
  useUiStore.setState(useUiStore.getInitialState(), true);
  useEditorStore.setState(useEditorStore.getInitialState(), true);
  useEditorStore.getState().setDocument(createDocument('Shop'));
});

describe('⌘K', () => {
  it('offers the way to connect a source while editing, and no Sources entry until the diagram lists one', () => {
    expect(titles()).toContain('Connect a source…');
    expect(titles()).not.toContain('Sources');
    // A Source Connector is a shape to draw: it brings data in, and has nothing to do with where one was read from.
    expect(titles().filter((title) => /source/i.test(title) && title !== 'Add Source Connector')).toEqual(['Connect a source…']);
  });

  it('lists Sources once the diagram lists one, with how many', () => {
    useEditorStore.setState({ document: { ...createDocument('Shop'), sources: [{ id: 'src_a', name: 'shop' }] } });
    const sources = commandsFor(stubContext()).find((command) => command.id === 'sources')!;
    expect(sources).toMatchObject({ title: 'Sources', hint: '1 source' });
    sources.run(stubContext());
    expect(useUiStore.getState()).toMatchObject({ sourcesPanelOpen: true, sourcesPanelFocus: null });
  });

  it('opens the panel on its way to connect, in the corner Checks and Open points share', () => {
    useUiStore.getState().setChecksPanelOpen(true);
    commandsFor(stubContext()).find((command) => command.id === 'sources-connect')!.run(stubContext());
    expect(useUiStore.getState()).toMatchObject({ sourcesPanelOpen: true, sourcesPanelFocus: 'connect', checksPanelOpen: false, openPointsPanelOpen: false });
    useUiStore.getState().setOpenPointsPanelOpen(true);
    expect(useUiStore.getState().sourcesPanelOpen).toBe(false);
  });

  it('does not offer to connect while presenting', () => {
    useEditorStore.setState({ mode: 'present' });
    expect(titles()).not.toContain('Connect a source…');
  });
});

/* ------------------------------------------------------------------ the chunk -- */

const ROOT = resolve(__dirname, '../..');
const SRC = join(ROOT, 'src');

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) out.push(...sourceFiles(path));
    else if (/\.(ts|tsx)$/.test(entry) && !entry.endsWith('.d.ts')) out.push(path);
  }
  return out;
}

const named = (file: string): string => relative(ROOT, file).split('\\').join('/');
const KNOWN = new Set(sourceFiles(SRC).map(named));

function target(file: string, specifier: string): string | undefined {
  const base = named(resolve(dirname(join(ROOT, file)), specifier.replace(/\?.*$/, '')));
  return [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`].find((candidate) => KNOWN.has(candidate));
}

/** What a module loads when it loads: its `import … from` and `export … from`, not `import type`, and not an `import(…)` call, which is a chunk of its own. */
function loadedWith(file: string): { files: string[]; packages: string[] } {
  const text = readFileSync(join(ROOT, file), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:\\])\/\/.*$/gm, '$1');
  const files: string[] = [];
  const packages: string[] = [];
  const add = (specifier: string) => {
    if (!specifier.startsWith('.')) return void packages.push(specifier);
    const to = target(file, specifier);
    if (to) files.push(to);
  };
  for (const match of text.matchAll(/(?:^|\n)\s*(?:import|export)\s+([^;'"]*?)\s*from\s+['"]([^'"]+)['"]/g)) if (!/^type\b/.test(match[1]!.trim())) add(match[2]!);
  for (const match of text.matchAll(/(?:^|\n)\s*import\s+['"]([^'"]+)['"]/g)) add(match[1]!);
  return { files, packages };
}

/** Everything that loads with `entry`, following only what loads at once. */
function reached(entry: string): { files: Set<string>; packages: Set<string> } {
  const files = new Set<string>([entry]);
  const packages = new Set<string>();
  const queue = [entry];
  while (queue.length > 0) {
    const next = loadedWith(queue.pop()!);
    for (const name of next.packages) packages.add(name);
    for (const file of next.files) {
      if (files.has(file)) continue;
      files.add(file);
      queue.push(file);
    }
  }
  return { files, packages };
}

describe('what loads before the Sources panel is opened', () => {
  // The app, and the editor it loads when a diagram is opened: everything but what an `import()` defers.
  const editor = reached('src/main.tsx');
  for (const file of reached('src/ui/Editor/EditorScreen.tsx').files) editor.files.add(file);
  for (const name of reached('src/ui/Editor/EditorScreen.tsx').packages) editor.packages.add(name);

  it('follows the editor’s own imports (the walk is not empty)', () => {
    expect(existsSync(join(ROOT, 'src/main.tsx'))).toBe(true);
    expect(editor.files.has('src/store/editorStore.ts')).toBe(true);
    expect(editor.files.has('src/canvas/SourceEvidenceDetails.tsx')).toBe(true);
    expect(editor.files.has('src/ui/Editor/StatusBar.tsx')).toBe(true);
  });

  it('holds nothing that runs a read: no run, no reader of a kind of file, no YAML parser', () => {
    const heavy = [...editor.files].filter((file) => file === 'src/discovery/run.ts' || file === 'src/discovery/index.ts' || file === 'src/discovery/serve.ts' || file === 'src/discovery/worker.ts' || file.startsWith('src/discovery/providers/'));
    expect(heavy).toEqual([]);
    expect([...editor.packages].filter((name) => name === 'yaml' || name.startsWith('yaml/'))).toEqual([]);
  });

  it('holds nothing of the panel, its store or what the device keeps for a source', () => {
    const early = [...editor.files].filter(
      (file) => file.startsWith('src/ui/Editor/sources/') || file === 'src/store/sourcesStore.ts' || file === 'src/store/sourceCheck.ts' || file.startsWith('src/sources/') || file === 'src/agent/discovered.ts' || file === 'src/discovery/diff.ts',
    );
    expect(early).toEqual([]);
  });

  it('and the panel itself, once opened, still runs no read on the page', () => {
    const panel = reached('src/ui/Editor/sources/index.tsx');
    expect(panel.files.has('src/store/sourcesStore.ts')).toBe(true);
    expect([...panel.files].filter((file) => file === 'src/discovery/run.ts' || file === 'src/discovery/index.ts' || file.startsWith('src/discovery/providers/'))).toEqual([]);
    expect([...panel.packages].filter((name) => name === 'yaml')).toEqual([]);
  });
});
