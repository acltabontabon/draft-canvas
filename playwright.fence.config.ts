import { defineConfig, devices } from '@playwright/test';

/**
 * The 2.0 upgrade fence against real builds: v1.1.0, v1.9.4 and v1.22.1 built from their tags, and
 * this checkout, served one at a time from a single origin (`e2e/fence/servedBuild.ts`) the way a
 * deploy replaces the app. `npm run e2e:fence` builds what is missing first
 * (`scripts/fence-builds.mjs`); the old releases are built once and kept.
 */
export default defineConfig({
  testDir: './e2e/fence',
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI
    ? [['github'], ['html', { outputFolder: 'playwright-report-fence', open: 'never' }]]
    : [['list']],
  timeout: 120_000,
  use: { trace: 'retain-on-failure', acceptDownloads: true },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ].filter((project) => !process.env.PLAYWRIGHT_BROWSER || project.name === process.env.PLAYWRIGHT_BROWSER),
});
