// @vitest-environment node
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const script = fileURLToPath(new URL('../scripts/ci-plan.mjs', import.meta.url));
const workflow = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'commit.gpgsign=false', ...args], {
  cwd, encoding: 'utf8', stdio: 'pipe',
}).trim();

const lock = (version: string) => JSON.stringify({ packages: { 'node_modules/@playwright/test': { version } } });

describe('CI scope from the complete tested changeset', () => {
  let root: string;
  let repo: string;
  let before: string;
  let revision: string;

  const write = (path: string, content = 'changed') => {
    const dest = join(repo, path);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, content);
  };
  const commit = () => {
    git(repo, 'add', '.');
    git(repo, 'commit', '-m', 'Test changes');
    revision = git(repo, 'rev-parse', 'HEAD');
  };
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'draft-canvas-ci-'));
    repo = join(root, 'repo');
    git(root, 'init', '--initial-branch=main', repo);
    git(repo, 'config', 'user.name', 'CI test');
    git(repo, 'config', 'user.email', 'ci@example.test');
    git(repo, 'remote', 'add', 'origin', repo);
    write('package-lock.json', lock('1.63.0'));
    write('docs/index.md', 'original');
    write('src/app.ts', 'original');
    commit();
    before = revision;
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  const plan = (eventName = 'pull_request', overrides: Record<string, unknown> = {}, force = false) => {
    const eventPath = join(root, 'event.json');
    const output = join(root, 'output');
    writeFileSync(eventPath, JSON.stringify({ pull_request: { base: { sha: before } }, before, ref: 'refs/heads/main', ...overrides }));
    writeFileSync(output, '');
    const result = spawnSync(process.execPath, [script], {
      cwd: repo, encoding: 'utf8',
      env: { ...process.env, SOURCE_REVISION: revision, GITHUB_EVENT_NAME: eventName,
        GITHUB_EVENT_PATH: eventPath, GITHUB_OUTPUT: output, DEFAULT_BRANCH: 'main', FORCE_FULL: String(force) },
    });
    return { ...result, output: readFileSync(output, 'utf8') };
  };

  it.each(['docs/guides/new-guide.md', 'docs/media/new-shot.png', 'README.md', 'CONTRIBUTING.md',
    'AGENTS.md', 'CODE_OF_CONDUCT.md', 'SECURITY.md'])('uses documentation checks for %s', (path) => {
    write(path);
    commit();
    const result = plan();
    expect(result.status).toBe(0);
    expect(result.output).toContain('full=false\n');
    expect(result.output).toContain('desktop=false\n');
  });

  it.each(['src/app.ts', 'www/index.html', 'CHANGELOG.md', 'tests/new.test.ts', 'e2e/new.spec.ts',
    'scripts/new.mjs', '.github/workflows/ci.yml', 'public/icon.svg', 'docs/tool.mjs', 'unknown.txt'])
  ('requires all checks for %s, even with documentation changes', (path) => {
    write(path);
    write('docs/index.md');
    commit();
    expect(plan().output).toContain('full=true\n');
  });

  it.each(['src/app.ts', 'src-tauri/Cargo.toml', 'tests/desktop/boot.test.ts',
    'e2e/desktop/home.spec.ts', 'scripts/check-desktop-version.mjs', 'scripts/build-sidecar.mjs',
    'scripts/desktop-bindings.mjs', 'scripts/ci-plan.mjs', 'scripts/ci-reuse.mjs', 'scripts/verify-source.mjs',
    'tests/ci-plan.test.ts', 'tests/ci-reuse.test.ts', '.github/workflows/ci.yml', '.github/workflows/shared-checks.yml',
    '.github/workflows/desktop-ci.yml', 'playwright.desktop.config.ts', 'vite.config.ts',
    'tsconfig.test.json', 'package.json', 'tray.html', 'index.html'])
  ('requires native and desktop browser checks for %s', (path) => {
    write(path);
    commit();
    expect(plan().output).toContain('desktop=true\n');
  });

  it.each(['www/index.html', 'tests/document.test.ts', 'e2e/editing.spec.ts', 'CHANGELOG.md'])
  ('keeps web/shared checks without native runners for %s', (path) => {
    write(path);
    commit();
    const output = plan().output;
    expect(output).toContain('full=true\n');
    expect(output).toContain('desktop=false\n');
  });

  it.each(['relay/src/conn.rs', 'relay/Cargo.lock', 'relay/Dockerfile', 'deploy/helm/draft-canvas-relay/values.yaml',
    'deploy/compose/compose.yaml', 'src/collab/transport/carry.ts', 'tests/relay-conformance/protocol.conformance.ts',
    '.github/workflows/relay-ci.yml', '.github/workflows/desktop-release.yml', '.github/dependabot.yml',
    'scripts/dependency-audit.ts', 'scripts/third-party-licenses.mjs', 'scripts/ci-plan.mjs', 'tests/ci-plan.test.ts'])
  ('runs the relay checks for %s', (path) => {
    write(path);
    commit();
    const output = plan().output;
    expect(output).toContain('full=true\n');
    expect(output).toContain('relay=true\n');
  });

  it.each(['src/app.ts', 'src/ui/collab/JoinDialog.tsx', 'www/index.html', 'e2e/editing.spec.ts', 'src-tauri/src/lib.rs'])
  ('builds the relay without its own checks for %s', (path) => {
    write(path);
    commit();
    const output = plan().output;
    expect(output).toContain('full=true\n');
    expect(output).toContain('relay=false\n');
  });

  it('never asks for relay checks without full CI', () => {
    write('docs/guides/collaboration.md');
    commit();
    expect(plan().output).toContain('full=false\ndesktop=false\nrelay=false\n');
    expect(plan('push', { ref: 'refs/tags/v1.0.0' }).output).toContain('relay=true\n');
  });

  it('includes desktop changes from earlier commits and both sides of a rename', () => {
    write('src/app.ts');
    commit();
    write('docs/index.md');
    commit();
    expect(plan().output).toContain('desktop=true\n');
    git(repo, 'mv', 'src/app.ts', 'docs/app.md');
    commit();
    expect(plan().output).toContain('desktop=true\n');
  });

  it('includes earlier commits in a pull request', () => {
    write('src/app.ts');
    commit();
    write('docs/index.md');
    commit();
    expect(plan().output).toContain('full=true\n');
  });

  it.each([['src/app.ts', 'docs/app.md'], ['docs/index.md', 'src/guide.md']])
  ('checks both paths when renaming %s to %s', (from, to) => {
    git(repo, 'mv', from, to);
    commit();
    expect(plan().output).toContain('full=true\n');
  });

  it('permits documentation deletions', () => {
    git(repo, 'rm', 'docs/index.md');
    commit();
    expect(plan().output).toContain('full=false\n');
  });

  it('uses the before revision for main pushes', () => {
    write('docs/index.md');
    commit();
    expect(plan('push').output).toContain('full=false\n');
  });

  it.each(['workflow_dispatch', 'schedule'])('runs full checks for %s', (eventName) => {
    write('docs/index.md');
    commit();
    expect(plan(eventName).output).toContain('full=true\n');
  });

  it('runs full checks for release tags and reusable callers', () => {
    write('docs/index.md');
    commit();
    expect(plan('push', { ref: 'refs/tags/v1.0.0' }).output).toContain('full=true\n');
    expect(plan('push', { ref: 'refs/tags/v1.0.0' }).output).toContain('desktop=true\n');
    expect(plan('pull_request', {}, true).output).toContain('desktop=true\n');
    expect(plan('pull_request', {}, true).output).toContain('full=true\n');
  });

  it('falls back to full checks for missing history, metadata, or an empty diff', () => {
    expect(plan().output).toContain('full=true\n');
    expect(plan().output).toContain('desktop=true\n');
    write('docs/index.md');
    commit();
    expect(plan('push', { before: '0'.repeat(40) }).output).toContain('full=true\n');
    expect(plan('push', { before: 'a'.repeat(40) }).output).toContain('full=true\n');
    expect(plan('pull_request', { pull_request: null }).output).toContain('full=true\n');
    expect(plan('push', { before: 'a'.repeat(40) }).output).toContain('desktop=true\n');
    expect(plan('pull_request', { pull_request: null }).output).toContain('desktop=true\n');
  });

  it('classifies changes without reading a browser version from the lockfile', () => {
    rmSync(join(repo, 'package-lock.json'));
    commit();
    const result = plan();
    expect(result.status).toBe(0);
    expect(result.output).toBe('full=true\ndesktop=true\nrelay=false\n');
  });
});

describe('the final CI verification gate', () => {
  // Execute the gate shipped in the workflow, so moving coverage cannot silently weaken it.
  const gate = workflow.match(/node <<'NODE'\n([\s\S]*?)\n          NODE/)![1]!;
  const results = (full: boolean, desktop = full, performance = false) => Object.fromEntries(['source', 'workflows', 'build', 'relay', 'shared',
    'docs', 'e2e', 'desktop', 'security', 'performance'].map((job) => [job, {
    result: (job === 'performance' ? performance : job === 'desktop' ? desktop
      : job === 'source' || job === 'workflows' || (full ? job !== 'docs' : job === 'docs')) ? 'success' : 'skipped',
  }]));
  const verify = (full: string, checks = results(full === 'true'), desktop = full, reused = 'false', performance = 'false', relay = full) => spawnSync(process.execPath, ['-e', gate], {
    encoding: 'utf8', env: { ...process.env, FULL: full, DESKTOP: desktop, RELAY: relay, REUSED: reused, PERFORMANCE: performance, RESULTS: JSON.stringify(checks) },
  }).status;

  it('accepts full verification and intentional documentation skips', () => {
    expect(verify('true')).toBe(0);
    expect(verify('false')).toBe(0);
  });

  it.each(['build', 'relay', 'shared', 'e2e', 'desktop', 'security', 'workflows'])
  ('rejects a failure, cancellation or unexpected skip in %s', (job) => {
    for (const result of ['failure', 'cancelled', 'skipped']) {
      const checks = results(true);
      checks[job] = { result };
      expect(verify('true', checks)).not.toBe(0);
    }
  });

  it('accepts intentional desktop skips for web-only changes and rejects unknown scopes', () => {
    expect(verify('true', results(true, false), 'false')).toBe(0);
    expect(verify('true', results(true, false), 'true')).not.toBe(0);
    expect(verify('true', results(true), 'false')).not.toBe(0);
    expect(verify('true', results(true), '')).not.toBe(0);
    expect(verify('false', results(false), 'true')).not.toBe(0);
  });

  it('requires successful performance checks for tagged releases and permits ordinary CI skips', () => {
    expect(verify('true', results(true, true, true), 'true', 'false', 'true')).toBe(0);
    expect(verify('true', results(true))).toBe(0);
    for (const result of ['failure', 'cancelled', 'skipped']) {
      const checks = results(true, true, true);
      checks.performance = { result };
      expect(verify('true', checks, 'true', 'false', 'true')).not.toBe(0);
    }
    expect(verify('true', results(true, true, true), 'true', 'true', 'true')).not.toBe(0);
    expect(verify('false', results(false, false, true), 'true', 'false', 'true')).not.toBe(0);
    expect(verify('true', results(true), 'true', 'false', '')).not.toBe(0);
    expect(verify('true', results(true, false, true), 'false', 'false', 'true')).not.toBe(0);
  });

  it('accepts reuse only with fresh workflow validation and applicable security checks', () => {
    for (const full of ['true', 'false']) {
      const checks = results(full === 'true');
      for (const job of ['build', 'relay', 'shared', 'docs', 'e2e', 'desktop', 'performance']) checks[job] = { result: 'skipped' };
      expect(verify(full, checks, full, 'true')).toBe(0);
      checks.workflows = { result: 'skipped' };
      expect(verify(full, checks, full, 'true')).not.toBe(0);
    }
    const checks = results(true);
    for (const job of ['build', 'relay', 'shared', 'e2e', 'desktop', 'performance']) checks[job] = { result: 'skipped' };
    checks.security = { result: 'skipped' };
    expect(verify('true', checks, 'true', 'true')).not.toBe(0);
    expect(verify('true', results(true), 'true', '')).not.toBe(0);
    expect(verify('true', results(true), 'true', 'true')).not.toBe(0);
  });

  // The relay job builds the binary the browser suites need, so it runs on every full run whatever
  // the relay scope says; the scope only decides how much it checks.
  it('requires the relay job on every full run, whatever the relay scope', () => {
    expect(verify('true', results(true), 'true', 'false', 'false', 'false')).toBe(0);
    expect(verify('true', results(true), 'true', 'false', 'false', 'true')).toBe(0);
    const checks = results(true);
    checks.relay = { result: 'skipped' };
    expect(verify('true', checks, 'true', 'false', 'false', 'false')).not.toBe(0);
    expect(verify('true', results(true), 'true', 'false', 'false', '')).not.toBe(0);
    expect(verify('false', results(false), 'false', 'false', 'false', 'true')).not.toBe(0);
    const docs = results(false);
    docs.relay = { result: 'success' };
    expect(verify('false', docs)).not.toBe(0);
  });

  it('hands the relay binary to every browser shard', () => {
    expect(workflow).toContain('    needs: [source, build, relay]\n');
    expect(workflow).toContain('          name: relay-linux-x64\n          path: relay/target/release\n');
    expect(workflow).toContain("    if: needs.source.outputs.full == 'true' && needs.source.outputs.reused != 'true'\n    uses: ./.github/workflows/relay-ci.yml");
    const relay = readFileSync(new URL('../.github/workflows/relay-ci.yml', import.meta.url), 'utf8');
    expect(relay).toContain('          name: relay-linux-x64\n          path: relay-bin/draft-canvas-relay\n          if-no-files-found: error\n');
    // The binary is built whether or not the relay's own checks run.
    expect(relay).toMatch(/- name: Build the release binary\n        run:/);
  });

  it('requires the lightweight docs check and a known scope', () => {
    const checks = results(false);
    checks.docs = { result: 'failure' };
    expect(verify('false', checks)).not.toBe(0);
    expect(verify('')).not.toBe(0);
  });
});

describe('standalone desktop release verification', () => {
  const desktop = readFileSync(new URL('../.github/workflows/desktop-ci.yml', import.meta.url), 'utf8');
  const release = readFileSync(new URL('../.github/workflows/desktop-release.yml', import.meta.url), 'utf8');
  const shared = readFileSync(new URL('../.github/workflows/shared-checks.yml', import.meta.url), 'utf8');
  const gate = (source: string) => source.match(/node <<'NODE'\n([\s\S]*?)\n          NODE/)![1]!;
  const run = (source: string, env: Record<string, string>) => spawnSync(process.execPath, ['-e', gate(source)], {
    encoding: 'utf8', env: { ...process.env, ...env },
  }).status;

  it('has one PR/main entry point and one definition of common checks', () => {
    expect(desktop).not.toMatch(/^  (push|pull_request|workflow_dispatch):/m);
    expect(shared).toContain('npm run lint');
    expect(shared).toContain('npm run typecheck:tooling');
    expect(shared).toContain('npm run test:coverage');
    for (const source of [workflow, desktop]) {
      expect(source).not.toMatch(/run: npm (test|run (lint|typecheck:tooling|test:coverage))/);
      expect(source).toContain('uses: ./.github/workflows/shared-checks.yml');
    }
    expect(workflow).toContain('      shared-checks: false');
    expect(workflow).toContain("  security:\n    needs: source\n    if: needs.source.outputs.full == 'true'\n");
    expect(workflow.match(/CI_DESKTOP: \$\{\{ steps.plan.outputs.desktop \}\}/g)).toHaveLength(2);
    expect(workflow).toContain("    if: needs.source.outputs.desktop == 'true' && needs.source.outputs.reused != 'true'");
    expect(desktop).toMatch(/shared-checks:[\s\S]*?default: true/);
    expect(desktop).toContain("      - if: inputs.web-artifact-name == ''\n        run: npm run build");
  });

  it('validates the shared helper source before restoring caches or running selected code', () => {
    const refs = [...shared.matchAll(/          ref: (.+)/g)].map((match) => match[1]);
    expect(refs).toEqual(['${{ github.sha }}', '${{ steps.source.outputs.revision }}']);
    expect(shared).toContain('          SOURCE_REF: ${{ inputs.ref }}');
    expect(shared).toContain('          WORKFLOW_REVISION: ${{ github.sha }}');
    expect(shared).toContain('          DEFAULT_BRANCH: ${{ github.event.repository.default_branch }}');
    const validate = shared.indexOf('node scripts/verify-source.mjs');
    const selected = shared.indexOf('ref: ${{ steps.source.outputs.revision }}');
    expect(validate).toBeGreaterThan(0);
    expect(selected).toBeGreaterThan(validate);
    expect(shared.indexOf('uses: actions/setup-node@')).toBeGreaterThan(selected);
    expect(shared.indexOf('run: npm ci')).toBeGreaterThan(selected);
  });

  it('validates a release’s source before any job builds or runs it', () => {
    const refs = [...release.matchAll(/          ref: (.+)/g)].map((match) => match[1]);
    // The workflow's own revision first, then only what its script accepted, in every job.
    expect(refs[0]).toBe('${{ github.sha }}');
    expect(refs[1]).toBe('${{ steps.source.outputs.revision }}');
    // Besides the release's own source, only the default branch's release rules, checked out apart
    // into `trusted/` to decide GitHub's "Latest" (scripts/release-channel.mjs).
    const trusted = '${{ github.event.repository.default_branch }}';
    expect(refs.filter((ref) => ref === trusted)).toHaveLength(1);
    expect(release).toContain(`ref: ${trusted}\n          path: trusted`);
    expect(new Set(refs.slice(2).filter((ref) => ref !== trusted))).toEqual(new Set(['${{ needs.verify.outputs.revision }}']));
    // A rebuild can name a tag and nothing else: not a branch, a pull request or a bare commit.
    const selected = release.match(/          SOURCE_REF: (.+)/)![1]!;
    expect(selected).toContain("format('refs/tags/{0}', inputs.tag)");
    expect(selected.replaceAll("format('refs/tags/{0}', inputs.tag)", '')).not.toMatch(/\|\| inputs\.tag\b|&& inputs\.tag\b/);
    const validate = release.indexOf('node scripts/verify-source.mjs');
    expect(validate).toBeGreaterThan(0);
    expect(release.indexOf('ref: ${{ steps.source.outputs.revision }}')).toBeGreaterThan(validate);
    expect(release.indexOf('uses: actions/setup-node@')).toBeGreaterThan(validate);
  });

  it.each([
    ['a release from before the command-line tool and the relay', {}, {}, 'false', 'false'],
    ['a release with the command-line tool and no relay', { 'cli:build': 'x' }, {}, 'true', 'false'],
    ['a release with both', { 'cli:build': 'x' }, { 'relay/Cargo.toml': '' }, 'true', 'true'],
  ])('builds only the parts the source has: %s', (_, scripts, files: Record<string, string>, cli, relay) => {
    const step = release.match(/      - id: parts\n        run: \|\n((?:          .*\n)+)/)![1]!;
    const dir = mkdtempSync(join(tmpdir(), 'release-parts-'));
    try {
      writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts }));
      for (const [path, text] of Object.entries(files)) {
        mkdirSync(dirname(join(dir, path)), { recursive: true });
        writeFileSync(join(dir, path), text);
      }
      const output = join(dir, 'output');
      writeFileSync(output, '');
      expect(spawnSync('bash', ['-eo', 'pipefail', '-c', step], { cwd: dir, env: { ...process.env, GITHUB_OUTPUT: output } }).status).toBe(0);
      expect(readFileSync(output, 'utf8')).toBe(`cli=${cli}\nrelay=${relay}\n`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('publishes without a part only when the source has none, never when one failed to build', () => {
    const expression = release.match(/\n  publish:\n[\s\S]*?    if: >-\n      \$\{\{ ([\s\S]*?) \}\}\n/)![1]!.replaceAll('!cancelled()', 'true');
    const publishes = (has: { cli: boolean; relay: boolean }, results: { cli: string; relay: string }) => {
      const needs = {
        verify: { result: 'success', outputs: { cli: String(has.cli), relay: String(has.relay) } },
        build: { result: 'success' }, cli: { result: results.cli }, relay: { result: results.relay },
      };
      // The expression is this repository's own workflow text, in operators JavaScript shares.
      return runInNewContext(expression, { needs }) as boolean;
    };
    expect(publishes({ cli: true, relay: true }, { cli: 'success', relay: 'success' })).toBe(true);
    expect(publishes({ cli: false, relay: false }, { cli: 'skipped', relay: 'skipped' })).toBe(true);
    expect(publishes({ cli: true, relay: false }, { cli: 'success', relay: 'skipped' })).toBe(true);
    for (const result of ['failure', 'cancelled', 'skipped']) {
      expect(publishes({ cli: true, relay: true }, { cli: result, relay: 'success' })).toBe(false);
      expect(publishes({ cli: true, relay: true }, { cli: 'success', relay: result })).toBe(false);
    }
    expect(publishes({ cli: false, relay: false }, { cli: 'failure', relay: 'skipped' })).toBe(false);
  });

  it.each(['true', 'false'])('requires all desktop jobs with shared scope %s', (scope) => {
    const checks = { source: { result: 'success' }, shared: { result: scope === 'true' ? 'success' : 'skipped' },
      frontend: { result: 'success' }, rust: { result: 'success' } };
    const verify = () => run(desktop, { SHARED: scope, RESULTS: JSON.stringify(checks) });
    expect(verify()).toBe(0);
    for (const job of ['source', 'frontend', 'rust'] as const) {
      for (const result of ['failure', 'cancelled', 'skipped']) {
        checks[job].result = result;
        expect(verify()).not.toBe(0);
      }
      checks[job].result = 'success';
    }
    checks.shared.result = scope === 'true' ? 'skipped' : 'success';
    expect(verify()).not.toBe(0);
    expect(run(desktop, { SHARED: '', RESULTS: JSON.stringify(checks) })).not.toBe(0);
  });

  it('requires timing acceptance for previews and standalone rebuilds', () => {
    const verify = (result: string) => run(release, {
      VERIFIED_COMMIT: '', SOURCE_COMMIT: 'a'.repeat(40), CHECKS_RESULT: 'success', VERIFY_RESULT: 'success',
      PERFORMANCE_RESULT: result, SECURITY_RESULT: 'success', PREVIEW: 'true',
    });
    expect(verify('success')).toBe(0);
    for (const result of ['failure', 'cancelled', 'skipped']) expect(verify(result)).not.toBe(0);
    expect(release).toContain('needs: [verify, checks, performance, security]');
    const performance = readFileSync(new URL('../.github/workflows/performance.yml', import.meta.url), 'utf8');
    expect(performance).not.toContain('schedule:');
    expect(performance).toContain('workflow_dispatch:');
  });

  it('requires fresh checks for standalone previews/rebuilds and avoids repeating orchestrated CI', () => {
    const verify = (commit: string, checks: string, source = 'success', revision = commit) => run(release, {
      VERIFIED_COMMIT: commit, SOURCE_COMMIT: revision, CHECKS_RESULT: checks, VERIFY_RESULT: source,
      PERFORMANCE_RESULT: commit ? 'skipped' : 'success', SECURITY_RESULT: commit ? 'skipped' : 'success', PREVIEW: 'false',
    });
    expect(verify('', 'success')).toBe(0);
    expect(verify('a'.repeat(40), 'skipped')).toBe(0);
    for (const result of ['failure', 'cancelled', 'skipped']) {
      expect(verify('', result)).not.toBe(0);
      expect(verify('', 'success', result)).not.toBe(0);
      expect(verify('a'.repeat(40), 'skipped', result)).not.toBe(0);
    }
    expect(verify('a'.repeat(40), 'failure')).not.toBe(0);
    expect(verify('a'.repeat(40), 'skipped', 'success', 'b'.repeat(40))).not.toBe(0);
    expect(verify('main', 'skipped')).not.toBe(0);
    expect(release).toMatch(/  checks:\n[\s\S]*?if: inputs.verified-commit == ''/);
    expect(release).toContain('uses: ./.github/workflows/desktop-ci.yml');
  });

  // Was: a desktop-v* preview reached every prerelease install without the dependency audit that
  // stable releases get through unified CI.
  it('requires the dependency audit for standalone previews and rebuilds, and not after orchestrated CI', () => {
    const verify = (commit: string, security: string) => run(release, {
      VERIFIED_COMMIT: commit, SOURCE_COMMIT: commit || 'a'.repeat(40), CHECKS_RESULT: commit ? 'skipped' : 'success',
      VERIFY_RESULT: 'success', PERFORMANCE_RESULT: 'success', SECURITY_RESULT: security, PREVIEW: 'true',
    });
    expect(verify('', 'success')).toBe(0);
    for (const result of ['failure', 'cancelled', 'skipped']) expect(verify('', result)).not.toBe(0);
    expect(verify('a'.repeat(40), 'skipped')).toBe(0);
    expect(verify('a'.repeat(40), 'failure')).not.toBe(0);
    expect(release).toContain(
      "  security:\n    needs: verify\n    if: inputs.verified-commit == ''\n    uses: ./.github/workflows/security.yml\n    with:\n      ref: ${{ needs.verify.outputs.revision }}\n",
    );
  });

  // The relay ships beside the installers: checksummed and attested by `publish`, then its image
  // is pushed from exactly those files, from tags only.
  it('publishes the relay archives with the installers and its image only from tags', () => {
    expect(release).toContain('    needs: [verify, build, cli, relay]\n');
    expect(release).toContain("needs.relay.result == 'success'");
    expect(release).toContain('"installers/Draft-Canvas_${VERSION}_relay_linux_${ARCH}.tar.gz"');
    expect(release).toMatch(/arch: x64\n[\s\S]*?target: x86_64-unknown-linux-musl[\s\S]*?arch: arm64\n[\s\S]*?target: aarch64-unknown-linux-musl/);
    expect(release).toContain("    if: ${{ !cancelled() && needs.publish.result == 'success' && needs.verify.outputs.relay == 'true' && github.ref_type == 'tag' }}\n");
    expect(release).toMatch(/relay-image:[\s\S]*?packages: write[\s\S]*?sha256sum --check --strict[\s\S]*?gh attestation verify[\s\S]*?severity-cutoff: critical[\s\S]*?push-to-registry: true/);
    expect(release).toContain('--target runtime-prebuilt');
    expect(release).toMatch(/cargo build --manifest-path relay\/Cargo.toml --release --locked/);
    const orchestrator = readFileSync(new URL('../.github/workflows/release.yml', import.meta.url), 'utf8');
    expect(orchestrator).toMatch(/  desktop:\n[\s\S]*?packages: write\n    uses: .\/.github\/workflows\/desktop-release.yml/);
  });

  it('builds and checks Rust from the committed lock in CI', () => {
    expect(desktop).toContain('--workspace --all-targets --locked -- -D warnings');
    expect(desktop).toContain('cargo test --manifest-path src-tauri/Cargo.toml --workspace --locked');
    expect(desktop).toMatch(/npx tauri build [^\n]* -- --locked\n/);
    expect(release).toMatch(/args: [^\n]* -- --locked\n/);
    const sidecar = readFileSync(new URL('../scripts/build-sidecar.mjs', import.meta.url), 'utf8');
    expect(sidecar).toContain("if (process.env.CI) args.push('--locked');");
  });
});
