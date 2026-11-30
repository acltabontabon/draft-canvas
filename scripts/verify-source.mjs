import { execFileSync } from 'node:child_process';

// This script must come from the workflow's own checkout, before switching to a caller's ref.
// A manual run on main can write main's caches even with a read-only GITHUB_TOKEN. Resolve an
// alternate source only after proving it is part of the repository's reviewed default history.
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

try {
  const workflow = process.env.WORKFLOW_REVISION;
  if (!workflow || git('rev-parse', 'HEAD') !== workflow) {
    throw new Error('Source verification must start from the workflow revision.');
  }
  const source = process.env.SOURCE_REF || workflow;
  if (source.startsWith('-') || /\s/.test(source)) throw new Error('Invalid source ref.');
  if (source === workflow) {
    console.log(workflow);
  } else {
    // The reviewed branches a source may come from: the default branch, or an explicit list
    // (TRUSTED_BRANCHES, comma-separated) such as a Preview deploy's `main,develop/2.x`.
    const branch = process.env.DEFAULT_BRANCH;
    if (!branch) throw new Error('The repository default branch is required.');
    const branches = (process.env.TRUSTED_BRANCHES || branch).split(',').map((name) => name.trim());
    if (branches.some((name) => !/^[A-Za-z0-9._/-]+$/.test(name) || name.startsWith('-') || name.includes('..'))) {
      throw new Error('Invalid trusted branch.');
    }
    const unshallow = git('rev-parse', '--is-shallow-repository') === 'true' ? ['--unshallow'] : [];
    const refs = branches.map((name, i) => ({ name, ref: `refs/remotes/origin/verified-${i}` }));
    git('fetch', '--no-tags', ...unshallow, '--', 'origin', ...refs.map(({ name, ref }) => `+refs/heads/${name}:${ref}`));
    git('fetch', '--no-tags', '--', 'origin', source);
    const revision = git('rev-parse', '--verify', 'FETCH_HEAD^{commit}');
    const reviewed = refs.some(({ ref }) => {
      try {
        git('merge-base', '--is-ancestor', revision, ref);
        return true;
      } catch {
        return false;
      }
    });
    if (!reviewed) {
      throw new Error(`The selected source is outside the reviewed history of ${branches.join(', ')}.`);
    }
    console.log(revision);
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
