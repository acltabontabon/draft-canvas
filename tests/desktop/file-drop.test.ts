import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const SHELL = join(__dirname, '../../src-tauri');

/**
 * A file dropped on the desktop window is the shell's to take: `lifecycle.rs` opens a `.draftcanvas`
 * through the controller, which asks about unsaved changes first. The page has a drop handler of its
 * own (`EditorScreen`, `importIntoEditor.ts`) that adopts a dropped diagram into the editor; reached
 * on the desktop, it would put the dropped diagram on screen under the open file's name, and the next
 * Save would write it into that file.
 *
 * It is not reached there only because the webview's native drop handler is on: with it, wry answers
 * the drop itself and the page never gets a `drop` event (read in wry 0.58's `drag_drop.rs` for
 * macOS, Windows and Linux; not tried in the running app). Turning the handler off, to use HTML5 drag
 * and drop in the page, has to come with a page that leaves dropped files to the shell.
 */
describe('desktop file drops', () => {
  it('are taken by the shell in every window, never by the page', () => {
    const config = JSON.parse(readFileSync(join(SHELL, 'tauri.conf.json'), 'utf8')) as { app: { windows: { label: string; dragDropEnabled?: boolean }[] } };
    expect(config.app.windows.length).toBeGreaterThan(0);
    for (const window of config.app.windows) expect(window.dragDropEnabled, window.label).toBe(true);
    // Nor switched off where the window is built.
    const sources = readdirSync(join(SHELL, 'src'), { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.rs'));
    for (const name of sources) expect(readFileSync(join(SHELL, 'src', name), 'utf8'), name).not.toMatch(/disable_drag_drop_handler|drag_and_drop\(false\)/);
    expect(readFileSync(join(SHELL, 'src/lifecycle.rs'), 'utf8')).toContain('WindowEvent::DragDrop(DragDropEvent::Drop { paths, .. }) => open_paths(app, paths)');
  });
});
