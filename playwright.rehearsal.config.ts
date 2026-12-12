import { defineConfig, devices } from '@playwright/test';

/**
 * A release, rehearsed: this checkout built as the release it is about to become
 * (`DC_RELEASE_AS`, `vite.config.ts`), so what only that release shows can be driven in a browser
 * before the version is bumped: a major release's welcome on Home and its edition in What's New.
 * The web build and the desktop build (the shell faked in the page, `e2e/desktop/mockShell.ts`),
 * each built here and served on a port of its own. `npm run e2e:rehearsal`.
 */
export const REHEARSED = '2.0.0';
export const WEB = 'http://localhost:5187';
export const DESKTOP = 'http://localhost:5188';

const OUT = 'node_modules/.cache/draft-canvas-rehearsal';
const served = (mode: 'web' | 'desktop', url: string) => {
  const flags = mode === 'desktop' ? '--mode desktop ' : '';
  const port = new URL(url).port;
  return {
    command: `npx vite build ${flags}--outDir ${OUT}/${mode} --emptyOutDir && npx vite preview ${flags}--outDir ${OUT}/${mode} --port ${port} --strictPort`,
    url,
    env: { DC_RELEASE_AS: REHEARSED },
    reuseExistingServer: !process.env.CI,
    timeout: 300_000,
  };
};

export default defineConfig({
  testDir: './e2e/rehearsal',
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { outputFolder: 'playwright-report-rehearsal', open: 'never' }]] : [['list']],
  timeout: 60_000,
  use: { trace: 'on-first-retry', serviceWorkers: 'block' },
  // Every engine the app ships to; `PLAYWRIGHT_BROWSER=<name>` runs one (how CI shards).
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ].filter((project) => !process.env.PLAYWRIGHT_BROWSER || project.name === process.env.PLAYWRIGHT_BROWSER),
  webServer: [served('web', WEB), served('desktop', DESKTOP)],
});
