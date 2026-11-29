import { expect, type Page } from '@playwright/test';

/**
 * The diagram is kept. Saved, and idle before the first edit, both look like nothing: the
 * exception strip is absent, and `data-save` is the signal a test can wait on.
 */
export function expectSettled(page: Page) {
  return expect(page.locator('.dc-editor')).toHaveAttribute('data-save', /^(idle|saved)$/);
}
