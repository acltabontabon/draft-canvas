import { describe, expect, it } from 'vitest';
import { projectFilePath } from '../../src/desktop/paths';

/** A project file's path, written as the shell writes its own (`display_path`). */
describe('projectFilePath', () => {
  it('joins with `/` on macOS and Linux', () => {
    expect(projectFilePath('/Users/me/shop', 'api/orders.draftcanvas')).toBe('/Users/me/shop/api/orders.draftcanvas');
    expect(projectFilePath('~/shop/', 'orders.draftcanvas')).toBe('~/shop/orders.draftcanvas');
  });

  it('joins with `\\` on Windows, so it matches the shell’s own path for the same file', () => {
    expect(projectFilePath('C:\\work\\shop', 'api/orders.draftcanvas')).toBe('C:\\work\\shop\\api\\orders.draftcanvas');
    expect(projectFilePath('\\\\server\\share\\shop\\', 'orders.draftcanvas')).toBe('\\\\server\\share\\shop\\orders.draftcanvas');
  });
});
