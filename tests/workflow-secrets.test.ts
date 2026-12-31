import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

const WORKFLOWS = resolve(__dirname, '../.github/workflows');
const files = readdirSync(WORKFLOWS).filter((file) => /\.ya?ml$/.test(file));

describe('workflow secrets', () => {
  it('finds the workflows', () => {
    expect(files).toEqual(expect.arrayContaining(['release.yml', 'pages.yml', 'pages-site.yml']));
  });

  // `secrets: inherit` handed a called workflow, and the third-party packages it builds with, every
  // repository secret: the web deploy was given the update signing key and the Homebrew tap key.
  it('are passed to a called workflow by name, never inherited whole', () => {
    for (const file of files) {
      expect(readFileSync(join(WORKFLOWS, file), 'utf8'), file).not.toMatch(/^\s*secrets:\s*inherit\b/m);
    }
  });

  // A called workflow sees only the secrets it is passed, even in a job whose environment holds them.
  // Release runs could not deploy for want of this, and once that was fixed site deploys still could
  // not: another workflow made the same call, and nobody had told it.
  it('that a called workflow declares are passed by every job that calls it', () => {
    interface Workflow {
      on?: { workflow_call?: { secrets?: Record<string, unknown> } | null };
      jobs: Record<string, { uses?: string; secrets?: Record<string, string> }>;
    }
    const read = (file: string) => parse(readFileSync(join(WORKFLOWS, file), 'utf8')) as Workflow;
    const calls = files.flatMap((file) => Object.entries(read(file).jobs)
      .filter(([, job]) => job.uses?.startsWith('./.github/workflows/'))
      .map(([name, job]) => ({ from: `${file} (${name})`, to: job.uses!.split('/').pop()!, passed: job.secrets ?? {} })));
    expect(calls.map((call) => call.from)).toEqual(expect.arrayContaining(['release.yml (pages)', 'pages-site.yml (deploy)']));
    for (const { from, to, passed } of calls) {
      for (const name of Object.keys(read(to).on?.workflow_call?.secrets ?? {})) {
        expect(passed[name], `${from} passes ${name} to ${to}`).toBe(`\${{ secrets.${name} }}`);
      }
    }
  });
});
