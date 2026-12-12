import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { closingIssues } from '../scripts/closing-issues.mjs';

const REPO = 'acltabontabon/draft-canvas';

describe('the issues a pull request says it closes', () => {
  it('reads every GitHub closing keyword, with or without a colon, in any case', () => {
    const text = 'Closes #181. fixes #182, Resolved: #183\nclose #19 and Fixed #21; resolves #7';
    expect(closingIssues(text, REPO)).toEqual([181, 182, 183, 19, 21, 7]);
  });

  it('names each issue once, in the order first named', () => {
    expect(closingIssues('Closes #21. Also closes #19, and closes #21 again.', REPO)).toEqual([21, 19]);
  });

  it('takes a full reference to this repository, and leaves another repository’s alone', () => {
    expect(closingIssues('Closes acltabontabon/draft-canvas#5, fixes someone/else#6', REPO)).toEqual([5]);
    expect(closingIssues('Closes ACLTabontabon/Draft-Canvas#5', REPO)).toEqual([5]);
  });

  it('closes nothing for a mention without a keyword, or a keyword inside code', () => {
    expect(closingIssues('Part of #241. See #181 and #182.', REPO)).toEqual([]);
    expect(closingIssues('Write `Closes #9` in the body.\n```\nfixes #10\n```', REPO)).toEqual([]);
    expect(closingIssues('enclosed #3, prefixes #4', REPO)).toEqual([]);
    expect(closingIssues(undefined as unknown as string, REPO)).toEqual([]);
  });
});

describe('the workflow', () => {
  const workflow = readFileSync(resolve(__dirname, '../.github/workflows/close-issues.yml'), 'utf8');

  it('runs only for a merge into a development branch, with nothing but the right to close issues', () => {
    // `pull_request_target` is always taken from the default branch, so on `develop/2.x` it never ran.
    expect(workflow).toMatch(/^\s{2}pull_request:\s*\n\s*types: \[closed\]\s*\n\s*branches: \['develop\/\*\*'\]/m);
    expect(workflow).not.toMatch(/^\s*pull_request_target:/m);
    // Merged, and from a branch of this repository: a fork's run has a read-only token, and is skipped.
    expect(workflow).toContain('if: github.event.pull_request.merged == true && github.event.pull_request.head.repo.full_name == github.repository');
    expect(workflow).toMatch(/^permissions: \{\}$/m);
    expect(workflow).toMatch(/permissions:\s*\n\s*contents: read\s*\n\s*issues: write/);
  });

  it('never checks out or runs anything from the pull request itself', () => {
    expect(workflow).toContain('ref: ${{ github.event.pull_request.base.ref }}');
    expect(workflow).not.toMatch(/head\.(sha|ref)/);
    // Its words are read from the event file as data, never written into a shell command.
    expect(workflow).not.toMatch(/\$\{\{\s*github\.event\.pull_request\.(title|body)/);
  });
});
