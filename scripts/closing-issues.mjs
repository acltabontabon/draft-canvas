// Closes the issues a pull request says it closes, when it merges into a development branch.
//
// GitHub closes an issue named with a closing keyword ("Closes #181") only when the pull request
// merges into the default branch. 2.x is built on `develop/2.x`, so its pull requests left every
// issue they finished open. `.github/workflows/close-issues.yml` runs this when one of them merges.
//
// Self-contained, Node built-ins only: the workflow runs it from the base branch, never from the
// pull request, and reads the pull request's text only as data. The parsing is a pure function,
// tested in tests/closing-issues.test.ts; the CLI at the bottom reads the event and calls `gh`
// without a shell.

import { readFileSync, realpathSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

// GitHub's own closing keywords, with or without a colon, then one issue: `#N` in this repository
// or `owner/repo#N`. Case does not matter, and neither does where in the text it stands.
const KEYWORD = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?):?\s+(?:([\w.-]+)\/([\w.-]+))?#(\d+)\b/gi;

/**
 * The issue numbers `text` says it closes in `repository` ("owner/name"), in the order first named,
 * each once. A reference to another repository is left alone, as GitHub would leave it to that one.
 */
export function closingIssues(text, repository) {
  if (typeof text !== 'string' || !text) return [];
  // Code is quoted, not said: "Closes #1" inside backticks or a fenced block closes nothing.
  const prose = text.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '');
  const [owner, name] = repository.toLowerCase().split('/');
  const found = [];
  for (const match of prose.matchAll(KEYWORD)) {
    const [, otherOwner, otherName, number] = match;
    if (otherOwner && (otherOwner.toLowerCase() !== owner || otherName.toLowerCase() !== name)) continue;
    const issue = Number(number);
    if (issue > 0 && !found.includes(issue)) found.push(issue);
  }
  return found;
}

function main() {
  const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
  const pull = event.pull_request;
  const repository = process.env.GITHUB_REPOSITORY;
  if (!pull?.merged || !repository) return;
  const issues = closingIssues(`${pull.title ?? ''}\n${pull.body ?? ''}`, repository);
  for (const issue of issues) {
    // Only an open issue, never a pull request: `gh issue view` refuses a pull request's number.
    let state;
    try {
      state = JSON.parse(execFileSync('gh', ['issue', 'view', String(issue), '--repo', repository, '--json', 'state'], { encoding: 'utf8' })).state;
    } catch {
      process.stdout.write(`#${issue}: not an issue here, left alone\n`);
      continue;
    }
    if (state !== 'OPEN') continue;
    const comment = `Closed by #${pull.number}, merged into \`${pull.base.ref}\`.`;
    execFileSync('gh', ['issue', 'close', String(issue), '--repo', repository, '--reason', 'completed', '--comment', comment], { stdio: 'inherit' });
  }
}

// Run as a script, not imported. An argument that is not a file (as when `node -e` imports this
// with its own arguments) means "imported", never a crash.
function invokedDirectly() {
  try {
    return Boolean(process.argv[1]) && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
  } catch {
    return false;
  }
}

if (invokedDirectly()) main();
