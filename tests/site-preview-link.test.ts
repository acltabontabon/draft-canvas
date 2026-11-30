// @vitest-environment node
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
// @ts-expect-error -- a plain script of the site's build
import { previewLink, readPreviewOverride } from '../www/scripts/previewLink.mjs';

describe('the site’s link to Draft Canvas Preview', () => {
  it('appears only while the deploy says Preview is ahead, and the override allows it', () => {
    expect(previewLink({ DC_PREVIEW_VERSION: '2.0.0-beta.1' }, 'auto')).toContain('href="https://preview.draftcanvas.dev/"');
    expect(previewLink({ DC_PREVIEW_VERSION: '2.0.0-beta.1' }, 'hidden')).toBe('');
    expect(previewLink({}, 'auto')).toBe('');
    expect(previewLink({ DC_PREVIEW_VERSION: '"><script>' }, 'auto')).toBe('');
  });

  it('reads the override, hiding the link when the file is missing or unclear', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dc-preview-link-'));
    const file = (text: string) => {
      const path = join(dir, `${Math.random()}.json`);
      writeFileSync(path, text);
      return pathToFileURL(path);
    };
    expect(readPreviewOverride(file('{"link":"auto"}'))).toBe('auto');
    expect(readPreviewOverride(file('{"link":"hidden"}'))).toBe('hidden');
    expect(readPreviewOverride(file('{"link":"yes"}'))).toBe('hidden');
    expect(readPreviewOverride(pathToFileURL(join(dir, 'missing.json')))).toBe('hidden');
  });

  it('ships with the link left to the deploy', () => {
    expect(readPreviewOverride(new URL('../www/preview.json', import.meta.url))).toBe('auto');
  });
});
