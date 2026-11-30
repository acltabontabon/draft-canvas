// The web deploy itself: the only code the credential-bearing job runs. See docs/reference/website.md.
//
// It runs from a checkout of the default branch (never from the tag or the artifact), with Wrangler
// installed from that checkout's lockfile without install scripts. From the artifact it takes only
// static assets, Worker sources (bundled by Wrangler, never run here) and Wrangler configs, which
// `configProblems` checks against the channel's trusted shape before Wrangler reads them.
//
// One run:
//   1. reads the channel's GitHub Deployments records and what Cloudflare says is live;
//   2. records any drift between them as a `reconcile`, so a deploy that reached Cloudflare but
//      never recorded it still counts;
//   3. decides (release-channel.mjs), and stops on anything but `deploy`;
//   4. opens a record, then deploys each part in order, appending `start:<part>` before and
//      `done:<part>` after its Wrangler call, and `success` at the end.
// `fail` marks an open record `error` from the job's failure/cancel handler; a record left with no
// final status at all still counts as possibly applied.

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  CHANNELS,
  capabilitiesFromSources,
  classifyTag,
  configProblems,
  decideDeploy,
  decideRollback,
  deployableConfig,
  deploymentState,
  parseJsonc,
  parseVersion,
  readRecord,
} from './release-channel.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const TASK = 'deploy:web';

/** The commands this script needs, as functions, so tests can stand in for GitHub and Cloudflare. */
export function realSystem({ repo, wrangler, cwd }) {
  const run = (cmd, args, options = {}) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 64 << 20, ...options });
  return {
    api(path, { method = 'GET', body } = {}) {
      const args = ['api', '-X', method, '-H', 'Accept: application/vnd.github+json', path];
      if (body !== undefined) args.push('--input', '-');
      return JSON.parse(run('gh', args, { input: body === undefined ? undefined : JSON.stringify(body) }) || 'null');
    },
    paginate(path) {
      return JSON.parse(run('gh', ['api', '--paginate', '--slurp', path])).flat();
    },
    wrangler(args) {
      return run(wrangler, args, { cwd });
    },
    git(args) {
      return run('git', args, { cwd: resolve(here, '..') });
    },
    repo,
  };
}

// ---------------------------------------------------------------------------------------------
// Reading state

export function readRecords(system, channel) {
  const deployments = system.paginate(`repos/${system.repo}/deployments?environment=${channel}&task=${encodeURIComponent(TASK)}&per_page=100`);
  return deployments.map((deployment) => readRecord(deployment, system.paginate(`repos/${system.repo}/deployments/${deployment.id}/statuses?per_page=100`))).filter(Boolean);
}

/** The tag of the Worker version that serves all traffic, as Cloudflare reports it. */
export function readLive(system, channel) {
  const live = {};
  for (const [part, { worker }] of Object.entries(CHANNELS[channel].parts)) {
    try {
      const listed = JSON.parse(system.wrangler(['deployments', 'list', '--name', worker, '--json']));
      const deployments = (Array.isArray(listed) ? listed : (listed?.deployments ?? [])).slice();
      deployments.sort((a, b) => String(b.created_on ?? '').localeCompare(String(a.created_on ?? '')));
      const latest = deployments[0];
      const version = latest?.versions?.find((v) => Number(v.percentage) === 100) ?? latest?.versions?.[0];
      if (!version?.version_id) throw new Error('no active version');
      const viewed = JSON.parse(system.wrangler(['versions', 'view', version.version_id, '--name', worker, '--json']));
      const annotations = viewed?.annotations ?? viewed?.metadata?.annotations ?? {};
      live[part] = { tag: annotations['workers/tag'] ?? null, message: annotations['workers/message'] ?? null };
    } catch (error) {
      live[part] = { error: String(error.message ?? error).slice(0, 200) };
    }
  }
  return live;
}

// ---------------------------------------------------------------------------------------------
// Writing records

function createRecord(system, channel, payload) {
  const created = system.api(`repos/${system.repo}/deployments`, {
    method: 'POST',
    body: {
      ref: payload.commit,
      task: TASK,
      environment: channel,
      payload,
      description: `${payload.kind} ${payload.version}`.slice(0, 140),
      auto_merge: false,
      required_contexts: [],
      production_environment: channel === 'production',
      transient_environment: false,
    },
  });
  if (!created?.id) throw new Error('GitHub did not create the deployment record.');
  return created.id;
}

function postStatus(system, id, state, description) {
  // auto_inactive: false — this record's own statuses are its history; another deploy must not
  // overwrite them.
  system.api(`repos/${system.repo}/deployments/${id}/statuses`, { method: 'POST', body: { state, description: description.slice(0, 140), auto_inactive: false } });
}

/** Writes what Cloudflare reports for each drifted part as a completed `reconcile` record. */
export function reconcile(system, channel, state, live) {
  for (const { part, live: version } of state.drift) {
    const message = live[part]?.message;
    const commit = /^[0-9a-f]{40}$/.test(String(message)) ? message : '0'.repeat(40);
    const id = createRecord(system, channel, { kind: 'reconcile', version, commit, parts: [part] });
    postStatus(system, id, 'in_progress', `done:${part}`);
    postStatus(system, id, 'success', `reconciled ${part} to live ${version}`);
  }
  return state.drift.length > 0;
}

// ---------------------------------------------------------------------------------------------
// The artifact

export function verifyArtifact(dir, { commit, version }) {
  const source = JSON.parse(readFileSync(join(dir, 'verified-source.json'), 'utf8'));
  if (source.commit !== commit) throw new Error(`Artifact source ${source.commit} does not match the verified ${commit}.`);
  if (version !== undefined && source.version !== version) throw new Error(`Artifact version ${source.version} does not match ${version}.`);
  return source;
}

function readConfig(cloudflareDir, file) {
  const path = join(cloudflareDir, file);
  if (!existsSync(path)) throw new Error(`The artifact has no ${file}.`);
  return parseJsonc(readFileSync(path, 'utf8'));
}

// ---------------------------------------------------------------------------------------------
// Capabilities of a release, read from its tag

export function capabilitiesAt(system, tag) {
  const read = (path) => {
    try {
      return system.git(['show', `${tag}:${path}`]);
    } catch {
      return null;
    }
  };
  let files = [];
  try {
    files = system
      .git(['grep', '-l', '-E', '\\bopenDB\\b', tag, '--', 'src'])
      .split('\n')
      .filter(Boolean)
      .map((line) => line.slice(tag.length + 1));
  } catch {
    files = [];
  }
  return capabilitiesFromSources(read, files);
}

// ---------------------------------------------------------------------------------------------
// One run

/**
 * `options`: channel, mode (release | site | bootstrap | rollback), tag, version, commit,
 * artifact (the extracted artifact folder), relay (rollback only), recordFile.
 * Returns the decision; throws to fail the job.
 */
export function runDeploy(system, options, log = console.log) {
  const { channel, mode } = options;
  if (!CHANNELS[channel]) throw new Error(`Unknown channel ${channel}.`);
  const cloudflareDir = join(options.artifact, 'dist-web', 'cloudflare');
  const source = verifyArtifact(options.artifact, { commit: options.commit, version: mode === 'site' || mode === 'rollback' ? undefined : options.version });
  // The commit the editor was built from: the workflow's own for a release, the tag's for a site,
  // rollback or bootstrap build (which put a released editor beside this commit's site).
  const editorCommit = /^[0-9a-f]{40}$/.test(String(source.editorCommit)) ? source.editorCommit : options.commit;

  let records = readRecords(system, channel);
  const live = readLive(system, channel);
  let state = deploymentState(channel, records, live);
  if (state.known && reconcile(system, channel, state, live)) {
    log(`::notice::Recorded what Cloudflare reports as live: ${state.drift.map((d) => `${d.part} ${d.live}`).join(', ')}.`);
    records = readRecords(system, channel);
    state = deploymentState(channel, records, live);
  }

  let decision;
  let kind = mode;
  if (mode === 'rollback') {
    const published = system.api(`repos/${system.repo}/releases/tags/${options.tag}`);
    const liveTag = state.current.app ? `v${state.current.app}` : null;
    const capabilities = liveTag ? { live: capabilitiesAt(system, liveTag), target: capabilitiesAt(system, options.tag) } : { live: {}, target: {} };
    decision = decideRollback({ channel, target: options.tag, published, state, capabilities, relay: options.relay === true });
  } else {
    decision = decideDeploy({ channel, mode, tag: options.tag, version: options.version, commit: editorCommit, state });
    if (mode === 'release') kind = 'release';
  }
  for (const reason of decision.reasons) log(`::notice::${reason}`);
  if (decision.action === 'skip') return decision;
  if (decision.action !== 'deploy') throw new Error(decision.reasons.at(-1) ?? 'Deploy refused.');

  const configs = {};
  for (const part of decision.parts) {
    const file = CHANNELS[channel].parts[part].config;
    const config = readConfig(cloudflareDir, file);
    const problems = configProblems(channel, part, config, state.migrations);
    if (problems.length) throw new Error(`${file}: ${problems.join(' ')}`);
    // Wrangler reads the copy, written beside the original so its relative paths still resolve.
    const deployFile = file.replace(/\.jsonc$/, '.deploy.json');
    writeFileSync(join(cloudflareDir, deployFile), `${JSON.stringify(deployableConfig(config), null, 2)}\n`);
    configs[part] = { file: deployFile, config };
  }

  const version = mode === 'rollback' ? classifyTag(options.tag).version : options.version;
  const migrations = configs.relay ? (configs.relay.config.migrations ?? []).map((m) => String(m.tag)) : undefined;
  const payload = { kind, version, commit: editorCommit, parts: decision.parts, ...(decision.withdraws?.length ? { withdraws: decision.withdraws } : {}), ...(migrations ? { migrations } : {}) };
  const id = createRecord(system, channel, payload);
  if (options.recordFile) writeFileSync(options.recordFile, String(id));
  postStatus(system, id, 'in_progress', `${kind} ${version}`);
  for (const part of decision.parts) {
    postStatus(system, id, 'in_progress', `start:${part}`);
    system.wrangler(['deploy', '--config', configs[part].file, '--tag', `v${version}`, '--message', editorCommit]);
    postStatus(system, id, 'in_progress', `done:${part}`);
    log(`Deployed ${part} (${CHANNELS[channel].parts[part].domain}) at ${version}.`);
  }
  postStatus(system, id, 'success', `${kind} ${version}: ${decision.parts.join(',')}`);
  return decision;
}

/** Marks a record this run opened as failed, unless it already finished. */
export function markFailed(system, recordFile) {
  if (!recordFile || !existsSync(recordFile)) return false;
  const id = readFileSync(recordFile, 'utf8').trim();
  if (!/^\d+$/.test(id)) return false;
  const statuses = system.paginate(`repos/${system.repo}/deployments/${id}/statuses?per_page=100`);
  if (statuses.some((s) => s.state === 'success')) return false;
  postStatus(system, id, 'error', 'stopped before it finished; parts it started may be live');
  return true;
}

/** The version a part is serving, from the records alone (for choosing what to build). */
export function recordedCurrent(system, channel, part) {
  const state = deploymentState(channel, readRecords(system, channel));
  return state.current[part] ?? null;
}

// ---------------------------------------------------------------------------------------------
// CLI

function flags(args) {
  const out = {};
  for (let i = 0; i < args.length; i++) {
    const key = args[i].replace(/^--/, '');
    const value = args[i + 1];
    if (value === undefined || value.startsWith('--')) out[key] = true;
    else {
      out[key] = value;
      i++;
    }
  }
  return out;
}

function main() {
  const [command, ...rest] = process.argv.slice(2);
  const o = flags(rest);
  const repo = process.env.GITHUB_REPOSITORY;
  if (!repo) throw new Error('GITHUB_REPOSITORY is required.');
  const wrangler = resolve(here, '../www/cloudflare/node_modules/.bin/wrangler');
  const system = realSystem({ repo, wrangler, cwd: o.artifact ? resolve(o.artifact, 'dist-web', 'cloudflare') : undefined });
  if (command === 'run') {
    if (o.version !== undefined && !parseVersion(o.version)) throw new Error(`Not a version: ${o.version}`);
    const decision = runDeploy(system, { channel: o.channel, mode: o.mode, tag: o.tag, version: o.version, commit: o.commit, artifact: resolve(o.artifact), relay: o.relay === 'true', recordFile: o['record-file'] });
    if (process.env.GITHUB_OUTPUT) writeFileSync(process.env.GITHUB_OUTPUT, `action=${decision.action}\nparts=${decision.parts.join(',')}\n`, { flag: 'a' });
  } else if (command === 'fail') {
    markFailed(system, o['record-file']);
  } else if (command === 'current') {
    const version = recordedCurrent(system, o.channel, o.part);
    if (!version) throw new Error(`No recorded ${o.part} deploy on ${o.channel}: run the bootstrap first.`);
    process.stdout.write(`${version}\n`);
  } else if (command === 'eligible') {
    // Whether a tag would deploy to a channel at all, from the records alone (the release workflow
    // uses this to decide whether to call the deploy; the deploy decides again with live state).
    const state = deploymentState(o.channel, readRecords(system, o.channel));
    const { version } = classifyTag(o.tag);
    const decision = decideDeploy({ channel: o.channel, mode: 'release', tag: o.tag, version, commit: '0'.repeat(40), state: { ...state, commitsOf: () => [] } });
    process.stdout.write(`${JSON.stringify({ action: state.known ? decision.action : 'deploy', reasons: decision.reasons })}\n`);
  } else {
    throw new Error('Usage: deploy-web.mjs run|fail|current|eligible …');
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

if (invokedDirectly()) {
  try {
    main();
  } catch (error) {
    console.error(`::error::${error.message}`);
    process.exitCode = 1;
  }
}
