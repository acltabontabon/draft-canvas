// @vitest-environment node
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
// @ts-expect-error -- a plain Node script, run by the action as it is
import { assetName, baseRevision, listedChecksum, releaseTag, run, sha256, sourceChangesWanted, SUMMARY_LIMIT } from '../scripts/architecture-review-action.mjs';

const ROOT = join(import.meta.dirname, '..');
const dir = mkdtempSync(join(tmpdir(), 'dc-action-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('the architecture review action', () => {
  const action = parse(readFileSync(join(ROOT, 'action.yml'), 'utf8')) as { inputs: Record<string, unknown>; runs: { using: string; steps: { run?: string; uses?: string; env?: Record<string, string> }[] } };

  it('never pastes an input or an event value into a command line', () => {
    expect(action.runs.using).toBe('composite');
    for (const step of action.runs.steps) {
      // `${{ }}` in a script is replaced before the shell reads it: a branch named `$(…)` would run.
      expect(step.run ?? '').not.toMatch(/\$\{\{/);
      expect(step.uses).toBeUndefined();
    }
    expect(Object.keys(action.runs.steps[0]!.env ?? {}).sort()).toEqual(['DC_ACTION_REF', 'DC_BASE', 'DC_BASE_SHA', 'DC_CLI', 'DC_FAIL_ON', 'DC_REPO', 'DC_SOURCE', 'DC_SOURCE_CHANGES', 'DC_VERSION', 'GH_TOKEN']);
  });

  it('runs no shell and reaches only the release it names', () => {
    const script = readFileSync(join(ROOT, 'scripts/architecture-review-action.mjs'), 'utf8');
    // Only the two calls that take a program and its arguments apart; never one that parses a command line.
    expect(script).toContain("import { execFileSync, spawnSync } from 'node:child_process';");
    expect(script).not.toMatch(/shell:\s*true/);
    expect(script).not.toMatch(/\bfetch\(|https?:\/\//);
    expect(script.match(/execFileSync\('gh'/g)).toHaveLength(2);
  });

  it('takes the release from the input, else from the tag the action was referenced by', () => {
    expect(releaseTag('v2.0.0', 'main')).toBe('v2.0.0');
    expect(releaseTag('', 'v2.1.3')).toBe('v2.1.3');
    expect(releaseTag(' v2.0.0-beta.1 ', '')).toBe('v2.0.0-beta.1');
    expect(() => releaseTag('', 'main')).toThrow(/Name the Draft Canvas release/);
    expect(() => releaseTag('', '0123abc')).toThrow();
    for (const bad of ['2.0.0', 'latest', 'v2', 'v2.0.0; rm -rf /', '--repo=evil/x', 'v2.0.0/../x']) expect(() => releaseTag(bad, 'v2.0.0'), bad).toThrow(/must be a release tag/);
    expect(assetName('v2.0.0')).toBe('Draft-Canvas_2.0.0_cli.mjs');
    expect(assetName('v2.0.0-beta.1')).toBe('Draft-Canvas_2.0.0-beta.1_cli.mjs');
  });

  it('reads a checksum list as sha256sum writes it, and only for the exact name', () => {
    const sums = [`${'a'.repeat(64)}  ./Draft-Canvas_2.0.0_macOS_arm64.dmg`, `${'b'.repeat(64)}  ./Draft-Canvas_2.0.0_cli.mjs`, `${'c'.repeat(64)} *Draft-Canvas_2.0.0_Windows_x64.exe`, 'not a line'].join('\n');
    expect(listedChecksum(sums, 'Draft-Canvas_2.0.0_cli.mjs')).toBe('b'.repeat(64));
    expect(listedChecksum(sums, 'Draft-Canvas_2.0.0_Windows_x64.exe')).toBe('c'.repeat(64));
    expect(listedChecksum(sums, 'Draft-Canvas_2.0.0_cli.mj')).toBeNull();
    expect(listedChecksum(sums, 'cli.mjs')).toBeNull();
    const file = join(dir, 'x.txt');
    writeFileSync(file, 'abc');
    expect(sha256(file)).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });

  it('compares with the base named, else the pull request\'s', () => {
    expect(baseRevision('origin/main', 'abc')).toBe('origin/main');
    expect(baseRevision('', 'abc123')).toBe('abc123');
    expect(() => baseRevision('', '')).toThrow(/pull_request/);
  });

  // A stand-in CLI: records its arguments in the report it was asked for, and exits as told for each command.
  const stub = (name: string): string => {
    const cli = join(dir, name);
    writeFileSync(
      cli,
      [
        "import { writeFileSync } from 'node:fs';",
        'const a = process.argv.slice(2);',
        "const heading = a[0] === 'changes' ? '## Source changes' : '## Architecture review';",
        "const exit = Number((a[0] === 'changes' ? process.env.STUB_CHANGES_EXIT : process.env.STUB_EXIT) ?? 0);",
        "if (!(a[0] === 'changes' && exit !== 0)) writeFileSync(a[a.indexOf('--output') + 1], heading + '\\n\\n' + JSON.stringify(a.filter((x) => !x.endsWith('.md'))) + '\\n' + 'x'.repeat(Number(process.env.STUB_PADDING ?? 0)) + '\\n');",
        'process.exit(exit);',
        '',
      ].join('\n'),
    );
    chmodSync(cli, 0o644);
    return cli;
  };
  /** Runs the action with `extra` in the process's environment too: the stand-in CLI reads it from there. */
  const withEnv = <T>(extra: Record<string, string>, body: () => T): T => {
    for (const [key, value] of Object.entries(extra)) process.env[key] = value;
    try {
      return body();
    } finally {
      for (const key of Object.keys(extra)) delete process.env[key];
    }
  };
  const runner = (name: string) => {
    const temp = join(dir, name);
    mkdirSync(temp);
    return { RUNNER_TEMP: temp, GITHUB_STEP_SUMMARY: join(temp, 'summary.md'), GITHUB_OUTPUT: join(temp, 'output.txt'), DC_BASE: '', DC_BASE_SHA: 'abc123', DC_REPO: '', DC_FAIL_ON: 'warning', DC_VERSION: '', DC_ACTION_REF: 'main' };
  };

  it('runs the CLI it is given, writes the report to the job summary and passes its exit code on', () => {
    const env = { ...runner('runner'), DC_CLI: stub('cli.mjs'), DC_SOURCE_CHANGES: 'false' };
    const temp = env.RUNNER_TEMP;

    expect(run(env)).toBe(0);
    const summary = readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8');
    expect(summary).toContain('## Architecture review');
    expect(summary).toContain('["review","--repo",".","--base","abc123","--fail-on","warning","--output"]');
    // Turned off, the source is not read and nothing is said of it.
    expect(summary).not.toContain('Source changes');
    expect(readFileSync(env.GITHUB_OUTPUT, 'utf8')).toBe(`report=${join(temp, 'architecture-review.md')}\n`);

    // A value that would be dangerous in a shell is passed through as one plain argument.
    expect(withEnv({ STUB_EXIT: '1' }, () => run({ ...env, DC_BASE: '$(touch pwned); main' }))).toBe(1);
    expect(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8')).toContain('"--base","$(touch pwned); main"');
    expect(() => run({ ...env, DC_CLI: join(dir, 'missing.mjs') })).toThrow(/not a file/);
    expect(() => run({ ...env, DC_BASE_SHA: '' })).toThrow(/pull_request/);
    expect(SUMMARY_LIMIT).toBeLessThan(1024 * 1024);
  });

  it('adds what the source reads differently after the review, unless it is turned off', () => {
    expect(sourceChangesWanted('')).toBe(true);
    expect(sourceChangesWanted(undefined)).toBe(true);
    expect(sourceChangesWanted(' TRUE ')).toBe(true);
    expect(sourceChangesWanted('false')).toBe(false);
    expect(() => sourceChangesWanted('yes; rm -rf /')).toThrow(/takes true or false/);

    const env = { ...runner('with-source'), DC_CLI: stub('both.mjs'), DC_SOURCE_CHANGES: 'true', DC_SOURCE: '' };
    expect(run(env)).toBe(0);
    const summary = readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8');
    // The review first, then the source, read against the same base and written short when it has nothing to say.
    expect(summary.indexOf('## Architecture review')).toBeLessThan(summary.indexOf('## Source changes'));
    expect(summary).toContain('["changes","--repo",".","--base","abc123","--brief","--output"]');
    expect(readFileSync(env.GITHUB_OUTPUT, 'utf8')).toBe(`report=${join(env.RUNNER_TEMP, 'architecture-review.md')}\nsource-changes-report=${join(env.RUNNER_TEMP, 'source-changes.md')}\n`);

    // The source a diagram with several is read as, passed as one plain argument whatever it holds.
    const named = { ...runner('named'), DC_CLI: env.DC_CLI, DC_SOURCE: '$(touch pwned) orders' };
    expect(run(named)).toBe(0);
    expect(readFileSync(named.GITHUB_STEP_SUMMARY, 'utf8')).toContain('"--brief","--output","--source","$(touch pwned) orders"]');
    expect(() => run({ ...named, DC_SOURCE_CHANGES: 'maybe' })).toThrow(/takes true or false/);
  });

  it('never lets what is read from source decide how the step ends', () => {
    const cli = stub('advisory.mjs');
    // The source could not be read (a tool too old to know the command, a repository it cannot finish): one line, and the review's own exit code.
    for (const [review, changes] of [['0', '2'], ['0', '3'], ['1', '3']] as const) {
      const env = { ...runner(`advisory-${review}-${changes}`), DC_CLI: cli };
      expect(withEnv({ STUB_EXIT: review, STUB_CHANGES_EXIT: changes }, () => run(env))).toBe(Number(review));
      const summary = readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8');
      expect(summary).toContain('## Architecture review');
      expect(summary).toContain('**Source changes:** not compared.');
      expect(readFileSync(env.GITHUB_OUTPUT, 'utf8')).not.toContain('source-changes-report');
    }
    // A review that could not finish has said why: the source is not read against the same base to say it again.
    const stopped = { ...runner('stopped'), DC_CLI: cli };
    expect(withEnv({ STUB_EXIT: '3' }, () => run(stopped))).toBe(3);
    expect(readFileSync(stopped.GITHUB_STEP_SUMMARY, 'utf8')).not.toContain('Source changes');
    // A review that failed on findings still has the source read: both are what the pull request is about.
    const failing = { ...runner('failing'), DC_CLI: cli };
    expect(withEnv({ STUB_EXIT: '1' }, () => run(failing))).toBe(1);
    expect(readFileSync(failing.GITHUB_STEP_SUMMARY, 'utf8')).toContain('## Source changes');
    // The two reports share one summary: together they stay inside what a step may write.
    const long = { ...runner('long'), DC_CLI: cli };
    expect(withEnv({ STUB_PADDING: String(SUMMARY_LIMIT) }, () => run(long))).toBe(0);
    const cut = readFileSync(long.GITHUB_STEP_SUMMARY, 'utf8');
    expect(Buffer.byteLength(cut)).toBeLessThan(1024 * 1024);
    expect(cut).toContain('the report is longer than a job summary holds');
  });
});
