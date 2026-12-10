import { defineConfig, devices } from '@playwright/test';

/**
 * The editor's dev server port. `PLAYWRIGHT_PORT` moves it, for a second checkout (a worktree) whose
 * run must not reuse — and so test — another checkout's server already on 5180.
 */
const PORT = Number(process.env.PLAYWRIGHT_PORT ?? 5180);

export default defineConfig({
  testDir: './e2e',
  // `offline.spec.ts` runs only against `dist/` via `playwright.dist.config.ts` (`npm run e2e:offline`) —
  // `vite dev` never registers the Service Worker it depends on, so it hangs here instead of failing fast.
  // `desktop/` needs the desktop build and a faked shell: `playwright.desktop.config.ts` (`npm run e2e:desktop`).
  // `web-deploy.spec.ts` is about the assembled artifact — site and editor, each served
  // as it is hosted — which this config cannot produce: it serves the app alone, from `vite dev`.
  // `playwright.web.config.ts` (`npm run e2e:web`).
  // `fence/` serves real 1.x builds beside this one from its own server: `npm run e2e:fence`.
  testIgnore: ['offline.spec.ts', 'channels.spec.ts', 'bring-to-stable.spec.ts', 'web-deploy.spec.ts', '**/e2e/desktop/**', '**/e2e/fence/**', '**/e2e/rehearsal/**'],
  // A cold `vite dev` compiles the editor chunk on the first test's clock — see `e2e/warm.ts`.
  globalSetup: './e2e/warm.ts',
  fullyParallel: false,
  workers: Number(process.env.PLAYWRIGHT_WORKERS ?? 1),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : [['list']],
  timeout: 60_000,
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'on-first-retry',
    // Downloads are asserted in the export tests.
    acceptDownloads: true,
  },
  // Every engine the app ships to. `--project=firefox` or `PLAYWRIGHT_BROWSER=firefox` runs one;
  // CI splits each engine with `--fully-parallel --shard`. A local run takes all three, slowest last.
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ].filter((project) => !process.env.PLAYWRIGHT_BROWSER || project.name === process.env.PLAYWRIGHT_BROWSER),
  webServer: [
    // Live collaboration's rendezvous relay, which `npm run dev` points the app at
    // (`__COLLAB_RELAY__`): the knock-and-let-in tests in `collab.spec.ts` go through it.
    {
      command: 'node scripts/dev-relay.mjs --port 8791',
      url: 'http://localhost:8791/health',
      reuseExistingServer: !process.env.CI,
      timeout: 30_000,
    },
    {
      command: `npm run dev -- --port ${PORT} --strictPort`,
      url: `http://localhost:${PORT}`,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
  ],
});
