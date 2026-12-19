import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BUNDLED_DEV, LICENSE_FILES } from '../scripts/third-party-licenses.mjs';

/**
 * THIRD_PARTY_LICENSES.txt is generated (`npm run licenses`) and committed, so the build can ship it
 * without a package manager at hand. A dependency added or bumped without regenerating it would ship
 * a notices file that misses an author — this fails the moment package.json and the file disagree.
 * The desktop CI, which has cargo, runs the full `npm run licenses:check`; here, the npm side.
 */
const ROOT = resolve(__dirname, '..');
const text = readFileSync(resolve(ROOT, 'THIRD_PARTY_LICENSES.txt'), 'utf8');
const pkg = JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf8')) as {
  dependencies: Record<string, string>;
  devDependencies: Record<string, string>;
};
const lock = JSON.parse(readFileSync(resolve(ROOT, 'package-lock.json'), 'utf8')) as {
  packages: Record<string, { version?: string; dev?: boolean }>;
};

describe('THIRD_PARTY_LICENSES.txt', () => {
  it('names every production dependency at the version the lockfile pins', () => {
    for (const name of Object.keys(pkg.dependencies)) {
      const version = lock.packages[`node_modules/${name}`]?.version;
      expect(version, name).toBeDefined();
      expect(text, `${name}@${version}`).toContain(`### ${name} ${version} — `);
    }
  });

  it('names the production closure, not the development tools', () => {
    for (const name of ['vitest', 'oxlint', 'typescript', '@playwright/test']) {
      expect(text).not.toMatch(new RegExp(`^### ${name.replace(/[.*+?^${}()|[\]\\/@]/g, '\\$&')} `, 'm'));
    }
    const shipped = Object.entries(lock.packages).filter(([path, entry]) => path.startsWith('node_modules/') && !entry.dev && entry.version);
    expect(shipped.length).toBeGreaterThan(5);
    for (const [path, entry] of shipped) {
      const name = path.slice('node_modules/'.length).split('/node_modules/').at(-1)!;
      expect(text, `${name}@${entry.version}`).toContain(`### ${name} ${entry.version} — `);
    }
  });

  it('carries licence text, not only names', () => {
    expect(text).toMatch(/MIT License/);
    expect(text).toMatch(/^## Rust crates/m);
    expect(text).not.toContain('cargo was not available');
  });

  // Most crates ship LICENSE-MIT and LICENSE-APACHE rather than a bare LICENSE; matching only the
  // bare name left 385 of them, and the npm package `ignore`, without their text.
  it('reads the licence files packages and crates actually ship', () => {
    for (const name of ['LICENSE', 'LICENSE.md', 'LICENCE', 'COPYING', 'NOTICE', 'LICENSE-MIT', 'LICENSE-APACHE', 'LICENSE_APACHE-2.0', 'license-mit']) {
      expect(LICENSE_FILES.test(name), name).toBe(true);
    }
    for (const name of ['README.md', 'licensing.js', 'unlicensed', 'package.json']) {
      expect(LICENSE_FILES.test(name), name).toBe(false);
    }
    const serde = text.match(/^### serde \S+ — [^\n]*\n\n([\s\S]*?)(?=^### )/m)?.[1];
    expect(serde).toMatch(/^#### LICENSE-MIT$/m);
    expect(serde).not.toContain('no licence file in the package');
  });

  // A build copies their code into what ships, though nothing installs them at run time: Workbox's
  // service-worker runtime in the web app, the Tauri API in the desktop front end.
  it('names the development packages whose code ships in a build', () => {
    for (const name of BUNDLED_DEV) {
      expect(text, name).toMatch(new RegExp(`^### ${name.replace(/[.*+?^${}()|[\]\\/@]/g, '\\$&')} `, 'm'));
    }
  });

  // The relay ships alone (a binary, an image), so its notices are a file of its own that both carry.
  it('has a relay file naming the crates linked into the relay, at the versions its lockfile pins', () => {
    const relay = readFileSync(resolve(ROOT, 'relay/THIRD_PARTY_LICENSES.txt'), 'utf8');
    const relayLock = readFileSync(resolve(ROOT, 'relay/Cargo.lock'), 'utf8');
    // A crate may be locked at two versions when a development dependency still wants the older one
    // (getrandom 0.3 through tokio-tungstenite's rand), so one of them is what the binary links.
    const pinned = (name: string) =>
      [...relayLock.matchAll(new RegExp(`name = "${name}"\nversion = "([^"]+)"`, 'g'))].map((match) => match[1]);
    for (const name of ['tokio', 'hyper', 'serde_json', 'toml', 'clap', 'sha2', 'subtle', 'getrandom']) {
      const versions = pinned(name);
      expect(versions.length, name).toBeGreaterThan(0);
      expect(
        versions.some((version) => relay.includes(`### ${name} ${version} — `)),
        `${name} at one of ${versions.join(', ')}`,
      ).toBe(true);
    }
    // Development dependencies never reach the binary.
    for (const name of ['tokio-tungstenite', 'tungstenite', 'futures-util']) {
      expect(relay).not.toMatch(new RegExp(`^### ${name} `, 'm'));
    }
    expect(relay).not.toContain('cargo was not available');
    expect(relay).not.toContain('no licence file in the package');
  });
});
