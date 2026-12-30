import { chromium, firefox, webkit, type FullConfig } from '@playwright/test';
import { installMockShell } from './mockShell';

/**
 * The web suite's warm-up (`e2e/warm.ts`), for this suite's own dev server and behind the faked
 * shell. The editor is a lazy chunk Vite compiles when it is first asked for, and the first test to
 * open a file (`agent-activity.spec.ts`) paid for all of it: in CI, WebKit was still behind
 * "Opening the diagram" when its expectation for `.dc-editor` ran out, and passed on its retry.
 * Opening the editor once here pays for that outside any test's clock.
 */
export default async function warm(config: FullConfig): Promise<void> {
  const project = config.projects[0];
  const baseURL = project?.use.baseURL;
  if (!baseURL) return;
  // The engine this run uses: a CI shard installs only its own browser.
  const engines = { chromium, firefox, webkit };
  const browser = await engines[project?.use.defaultBrowserType ?? 'chromium'].launch();
  try {
    const page = await browser.newPage();
    await installMockShell(page);
    await page.goto(baseURL, { waitUntil: 'load', timeout: 120_000 });
    const quickDraft = page.getByRole('button', { name: 'New Quick Draft' });
    await quickDraft.waitFor({ state: 'visible', timeout: 120_000 });
    await quickDraft.click();
    await page.locator('.dc-editor').waitFor({ state: 'visible', timeout: 120_000 });
  } finally {
    await browser.close();
  }
}
