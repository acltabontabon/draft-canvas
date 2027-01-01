// What a release tag may change, and whether a web deploy may go ahead. One answer for every
// workflow: the release, the web deploy (including site-only pushes, rollbacks and the first
// bootstrap), Homebrew and GitHub's "Latest" badge. See docs/reference/releases.md.
//
// The deploy runs this file from a checkout of the default branch, never from the tag or the
// artifact being deployed, so a tag cannot change the rules it is judged by. It is therefore
// self-contained: Node built-ins only, no imports from the rest of the repository.
//
// Everything that decides is a pure function of its inputs (a tag, the published releases, the
// recorded deployments, what Cloudflare says is live), tested in tests/release-channel.test.ts. The
// CLI at the bottom only reads those inputs from files and prints the answer as JSON.

import { readFileSync, realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// ---------------------------------------------------------------------------------------------
// Versions and tags

// Strict semver without build metadata. Prereleases are only alpha.N, beta.N and rc.N: anything
// else (`-preview.1`, `-beta`, `-rc1`) is a typo or a scheme this file does not know, and a deploy
// decision must not guess which.
const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-(alpha|beta|rc)\.(0|[1-9]\d*))?$/;
const STAGES = { alpha: 0, beta: 1, rc: 2 };

export function parseVersion(text) {
  if (typeof text !== 'string' || text.length > 64) return null;
  const match = VERSION.exec(text);
  if (!match) return null;
  const [, major, minor, patch, stage, n] = match;
  return {
    text,
    major: Number(major),
    minor: Number(minor),
    patch: Number(patch),
    pre: stage ? { stage, n: Number(n) } : null,
  };
}

function mustParse(text) {
  const parsed = parseVersion(text);
  if (!parsed) throw new Error(`Not a release version: ${JSON.stringify(text)}`);
  return parsed;
}

/** Semver precedence: a prerelease sorts below its release, alpha < beta < rc. */
export function compareVersions(a, b) {
  const x = typeof a === 'string' ? mustParse(a) : a;
  const y = typeof b === 'string' ? mustParse(b) : b;
  for (const key of ['major', 'minor', 'patch']) {
    if (x[key] !== y[key]) return x[key] < y[key] ? -1 : 1;
  }
  if (!x.pre && !y.pre) return 0;
  if (!x.pre) return 1;
  if (!y.pre) return -1;
  if (x.pre.stage !== y.pre.stage) return STAGES[x.pre.stage] < STAGES[y.pre.stage] ? -1 : 1;
  return x.pre.n === y.pre.n ? 0 : x.pre.n < y.pre.n ? -1 : 1;
}

const maxVersion = (versions) => versions.reduce((best, v) => (best === null || compareVersions(v, best) > 0 ? v : best), null);

/**
 * A tag's kind:
 * - `vX.Y.Z` is a stable release.
 * - `vX.Y.Z-alpha.N|beta.N|rc.N` is a full-product prerelease.
 * - `desktop-vX.Y.Z-…` is a desktop-only preview: it never touches the web.
 * Anything else throws: a workflow that cannot classify its tag must stop.
 */
export function parseTag(tag) {
  if (typeof tag !== 'string') throw new Error('A tag is required.');
  const desktop = tag.startsWith('desktop-v');
  const text = desktop ? tag.slice('desktop-v'.length) : tag.startsWith('v') ? tag.slice(1) : null;
  const version = text === null ? null : parseVersion(text);
  if (!version) throw new Error(`Not a release tag: ${JSON.stringify(tag)}`);
  if (desktop && !version.pre) throw new Error(`A desktop-only tag must be a prerelease: ${tag}`);
  const kind = desktop ? 'desktop-preview' : version.pre ? 'prerelease' : 'stable';
  return { tag, version: version.text, major: version.major, kind };
}

// ---------------------------------------------------------------------------------------------
// Channels and what each may serve

/** The trusted shape of each hosted channel: its Workers, configs and domains. */
export const CHANNELS = {
  production: {
    branches: ['main'],
    parts: {
      relay: { worker: 'draftcanvas-relay', config: 'relay.jsonc', domain: 'relay.draftcanvas.dev' },
      app: { worker: 'draftcanvas-app', config: 'app.jsonc', domain: 'app.draftcanvas.dev' },
      site: { worker: 'draftcanvas-site', config: 'site.jsonc', domain: 'draftcanvas.dev' },
      www: { worker: 'draftcanvas-www', config: 'www.jsonc', domain: 'www.draftcanvas.dev' },
    },
  },
  preview: {
    // A prerelease may be cut from the development line; production only ever from main.
    branches: ['main', 'develop/2.x'],
    parts: {
      relay: { worker: 'draftcanvas-relay-preview', config: 'relay-preview.jsonc', domain: 'relay-preview.draftcanvas.dev' },
      app: { worker: 'draftcanvas-app-preview', config: 'app-preview.jsonc', domain: 'preview.draftcanvas.dev' },
    },
  },
};

/** The order parts deploy in: the relay before the editor that speaks to it, the site last. */
export const PART_ORDER = ['relay', 'app', 'site', 'www'];

function channelOf(name) {
  const channel = CHANNELS[name];
  if (!channel) throw new Error(`Unknown channel: ${JSON.stringify(name)}`);
  return channel;
}

/**
 * What a tag may do, before looking at any state. Stable serves both channels (Preview runs the
 * newest release of any kind); a full-product prerelease serves Preview only; a desktop-only tag
 * serves neither. Only a stable release touches the site.
 */
export function classifyTag(tag) {
  const parsed = parseTag(tag);
  const { kind, major } = parsed;
  const channels = kind === 'stable' ? ['production', 'preview'] : kind === 'prerelease' ? ['preview'] : [];
  const pointers = kind === 'stable' ? ['stable', 'alpha', 'preview'] : major <= 1 ? ['alpha'] : ['preview'];
  return { ...parsed, prerelease: kind !== 'stable', channels, site: kind === 'stable', pointers };
}

/**
 * Whether GitHub should mark this release "Latest" (and so Homebrew follow it): only a stable
 * release newer than every other published stable one. A 1.x fix published after 2.0 is not.
 * `releases` is the GitHub releases list; drafts and prereleases never count.
 */
export function isLatest(tag, releases) {
  const { version, kind } = parseTag(tag);
  if (kind !== 'stable') return false;
  const others = releases
    .filter((r) => !r.draft && !r.prerelease && r.tag_name !== tag)
    .map((r) => parseVersion(String(r.tag_name).replace(/^v/, ''))?.text)
    .filter((v) => v && !parseVersion(v).pre);
  const newest = maxVersion(others);
  return newest === null || compareVersions(version, newest) > 0;
}

// ---------------------------------------------------------------------------------------------
// Deployment state
//
// Each web deploy keeps a GitHub Deployments record (task `deploy:web`) whose payload says what it
// meant to do, and whose statuses say how far it got. Statuses are appended, never edited:
// `in_progress` with `start:<part>` before a part's Wrangler call and `done:<part>` after it, then
// `success`, or `error` from the failure handler. GitHub may later add `inactive` on its own; that
// carries no information here and is ignored.
//
// A record with no final status was interrupted: whatever it started may be live. It therefore
// counts toward the highest version each part may be at, so nothing older can follow it, but never
// as a completed deploy.

const RECORD_KINDS = new Set(['release', 'rollback', 'bootstrap', 'reconcile', 'site']);

/** One record from the API's deployment plus its statuses (newest first, as the API lists them). */
export function readRecord(deployment, statuses) {
  const payload = typeof deployment.payload === 'string' ? safeJson(deployment.payload) : deployment.payload;
  if (!payload || !RECORD_KINDS.has(payload.kind) || !parseVersion(payload.version)) return null;
  const started = new Set();
  const done = new Set();
  let outcome = 'unknown';
  for (const status of statuses) {
    const description = String(status.description ?? '');
    for (const token of description.split(/\s+/)) {
      const [verb, part] = token.split(':');
      if (!PART_ORDER.includes(part)) continue;
      if (verb === 'start') started.add(part);
      if (verb === 'done') {
        started.add(part);
        done.add(part);
      }
    }
    if (status.state === 'success') outcome = 'success';
    else if ((status.state === 'error' || status.state === 'failure') && outcome !== 'success') outcome = 'failed';
  }
  const parts = (payload.parts ?? []).filter((p) => PART_ORDER.includes(p));
  return {
    id: deployment.id,
    createdAt: deployment.created_at,
    kind: payload.kind,
    version: payload.version,
    commit: String(payload.commit ?? ''),
    parts,
    withdraws: (payload.withdraws ?? []).filter((v) => parseVersion(v)),
    migrations: Array.isArray(payload.migrations) ? payload.migrations.map(String) : null,
    outcome,
    // A completed record touched every part it named. Anything else touched what it started.
    touched: outcome === 'success' ? parts : parts.filter((p) => started.has(p)),
    done: outcome === 'success' ? parts : parts.filter((p) => done.has(p)),
  };
}

function safeJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * What the records and Cloudflare say about one channel.
 *
 * - `current[part]`: what is live, by Cloudflare's tag when it has one, else the newest record that
 *   finished the part.
 * - `highest[part]`: the highest version that may be live, counting interrupted and failed records
 *   that started the part and anything Cloudflare reports. An ordinary deploy never goes below it.
 * - `withdrawn`: versions a rollback took away; only another explicit rollback brings one back.
 * - `migrations`: the relay's Durable Object migration tags as last recorded.
 * - `known`: false while there is nothing to go on (no records); every deploy but the bootstrap
 *   refuses then.
 * - `drift`: parts where Cloudflare's live tag differs from the records, which a deploy records as a
 *   `reconcile` before deciding.
 *
 * `live` maps part to `{ tag }` (the Worker version's tag, null when untagged) or `{ error }`.
 */
export function deploymentState(channelName, records, live = {}) {
  const channel = channelOf(channelName);
  const parts = Object.keys(channel.parts);
  const sorted = [...records].filter(Boolean).sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
  const current = {};
  const highest = {};
  const commits = {};
  const withdrawn = new Set();
  let migrations = null;
  for (const record of sorted) {
    for (const v of record.withdraws) withdrawn.add(v);
    for (const part of record.touched) {
      if (!parts.includes(part)) continue;
      if (!highest[part] || compareVersions(record.version, highest[part]) >= 0) highest[part] = record.version;
      const key = `${part}@${record.version}`;
      (commits[key] ??= new Set()).add(record.commit);
    }
    for (const part of record.done) {
      if (parts.includes(part)) current[part] = record.version;
    }
    if (record.done.includes('relay') && record.migrations) migrations = record.migrations;
  }
  const drift = [];
  const unreadable = [];
  const untagged = [];
  for (const part of parts) {
    const reading = live[part];
    if (!reading) continue;
    if (reading.error) {
      unreadable.push(part);
      continue;
    }
    const tag = reading.tag && parseVersion(String(reading.tag).replace(/^v/, '')) ? String(reading.tag).replace(/^v/, '') : null;
    if (tag === null) {
      // Live, but not deployed by this workflow (or deployed before it tagged versions): what is
      // running is not known.
      untagged.push(part);
      continue;
    }
    if (current[part] !== tag) drift.push({ part, recorded: current[part] ?? null, live: tag });
    current[part] = tag;
    if (!highest[part] || compareVersions(tag, highest[part]) > 0) highest[part] = tag;
  }
  return {
    channel: channelName,
    known: sorted.length > 0,
    current,
    highest,
    withdrawn: [...withdrawn].sort(compareVersions),
    migrations,
    drift,
    unreadable,
    untagged,
    commitsOf: (part, version) => [...(commits[`${part}@${version}`] ?? [])],
  };
}

// ---------------------------------------------------------------------------------------------
// Decisions

/**
 * Whether an ordinary deploy (a release, or a site-only push) may go ahead.
 *
 * `mode`:
 * - `release`: deploys the editor (and relay) for `version` from `commit`.
 * - `site`: deploys only site and www, built beside the editor that is live (`version` must be it).
 * - `bootstrap`: the first deploy of a channel with no records, which re-deploys a published
 *   release through the same verified path so the state is known from then on.
 *
 * Returns `{ action: 'deploy' | 'skip' | 'refuse', parts, reasons }`. `skip` is the normal answer for
 * a release that is simply not newest for this channel (a 1.x fix after 2.0, a stable release while
 * Preview is ahead); `refuse` is everything that must stop the workflow.
 */
export function decideDeploy({ channel: channelName, mode, tag, version, commit, state }) {
  const channel = channelOf(channelName);
  const reasons = [];
  const refuse = (reason) => ({ action: 'refuse', parts: [], reasons: [...reasons, reason] });
  if (!parseVersion(version)) return refuse(`Not a release version: ${JSON.stringify(version)}`);
  if (!/^[0-9a-f]{40}$/.test(String(commit))) return refuse('A deploy needs the full commit it was verified at.');
  if (state.unreadable.length) return refuse(`Cloudflare's live state could not be read for: ${state.unreadable.join(', ')}.`);

  const unknownLive = () => refuse(`What is live is not known for: ${state.untagged.join(', ')} (deployed outside this workflow). Run the bootstrap to re-establish it.`);

  if (mode === 'site') {
    if (channelName !== 'production') return refuse('Only production has a site.');
    if (state.untagged.length) return unknownLive();
    if (!state.known) return refuse('No deployment records yet: run the bootstrap first.');
    if (state.current.app !== version) return refuse(`The site is built beside the live editor (${state.current.app ?? 'unknown'}), not ${version}.`);
    return { action: 'deploy', parts: ['site', 'www'], reasons };
  }

  const classified = classifyTag(tag);
  if (classified.version !== version) return refuse(`The tag ${tag} is not version ${version}.`);
  if (!classified.channels.includes(channelName)) return refuse(`${tag} is a ${classified.kind} and never deploys to ${channelName}.`);
  const wanted = PART_ORDER.filter((p) => channel.parts[p] && (p !== 'site' && p !== 'www' ? true : classified.site));

  if (mode === 'bootstrap') {
    if (state.known && !state.untagged.length) return refuse('This channel already has deployment records and tagged live versions; a bootstrap is only for a channel whose state is not known.');
    const top = maxVersion(Object.values(state.highest));
    if (top && compareVersions(version, top) < 0) return refuse(`A bootstrap never goes below ${top}, which may be live.`);
    if (classified.kind !== 'stable' && channelName === 'production') return refuse('Production is bootstrapped from a stable release.');
    return { action: 'deploy', parts: wanted, reasons: ['First deploy: no records yet.'] };
  }
  if (mode !== 'release') return refuse(`Unknown deploy mode: ${JSON.stringify(mode)}`);
  if (!state.known) return refuse('No deployment records yet: run the bootstrap first.');
  if (state.untagged.length) return unknownLive();
  if (state.withdrawn.includes(version)) return refuse(`${version} was withdrawn by a rollback; only an explicit rollback can bring it back.`);

  const older = [];
  for (const part of wanted) {
    const top = state.highest[part];
    if (!top) continue;
    const order = compareVersions(version, top);
    if (order < 0) older.push(`${part} is at ${top}`);
    else if (order === 0) {
      const commits = state.commitsOf(part, version);
      if (commits.length && !commits.includes(commit)) return refuse(`${version} was deployed to ${part} from ${commits[0].slice(0, 7)}, not ${commit.slice(0, 7)}.`);
    }
  }
  if (older.length) {
    // Older than what may be live: never deployed by an ordinary run. For a release this is the
    // expected outcome (Preview ahead of Stable, a 1.x fix after 2.0), so it is a skip; the deploy
    // boundary is still the one that decided.
    return { action: 'skip', parts: [], reasons: [`${version} is older than what this channel may be serving (${older.join('; ')}).`] };
  }
  return { action: 'deploy', parts: wanted, reasons };
}

/**
 * Everything a hosted rollback must leave unchanged, read from a revision's sources (see
 * `capabilitiesFromSources`). A rollback is refused unless both releases agree on all of it: the
 * same major version alone says nothing about whether an older editor can read what the newer one
 * stored.
 */
export function compareCapabilities(from, to) {
  const differences = [];
  const keys = new Set([...Object.keys(from), ...Object.keys(to)]);
  for (const key of [...keys].sort()) {
    const a = JSON.stringify(from[key] ?? null);
    const b = JSON.stringify(to[key] ?? null);
    if (a !== b) differences.push(`${key}: ${a} → ${b}`);
  }
  return differences;
}

/**
 * Whether an explicit rollback (or a redeploy of a withdrawn version) may go ahead.
 * `target` is the release being put back; `published` is its GitHub release; `capabilities` are the
 * live release's and the target's.
 */
export function decideRollback({ channel: channelName, target, published, state, capabilities, relay = false }) {
  const channel = channelOf(channelName);
  const refuse = (reason) => ({ action: 'refuse', parts: [], withdraws: [], reasons: [reason] });
  let classified;
  try {
    classified = classifyTag(target);
  } catch (error) {
    return refuse(error.message);
  }
  if (!published || published.draft) return refuse(`${target} is not a published release.`);
  if (channelName === 'production' && (classified.kind !== 'stable' || published.prerelease)) return refuse('Production only rolls back to a published stable release.');
  if (!classified.channels.includes(channelName)) return refuse(`${target} never deploys to ${channelName}.`);
  if (!state.known) return refuse('No deployment records yet: run the bootstrap first.');
  if (state.unreadable.length) return refuse(`Cloudflare's live state could not be read for: ${state.unreadable.join(', ')}.`);
  if (state.untagged.length) return refuse(`What is live is not known for: ${state.untagged.join(', ')}. Run the bootstrap first.`);
  const live = state.current.app;
  if (!live) return refuse('What the editor is running is not known; fix forward instead.');
  if (compareVersions(classified.version, live) >= 0) return refuse(`${target} is not older than the live ${live}; deploy it as a release instead.`);
  const differences = compareCapabilities(capabilities.live, capabilities.target);
  if (differences.length) {
    return refuse(`${target} cannot safely replace ${live}: ${differences.join('; ')}. Fix forward with a new release instead.`);
  }
  const parts = PART_ORDER.filter((p) => channel.parts[p] && p !== 'site' && p !== 'www' && (p !== 'relay' || relay));
  if (channel.parts.site && classified.site) parts.push('site', 'www');
  // Everything above the target that may be live is withdrawn, so a retry of it cannot return.
  const withdraws = [...new Set(Object.values(state.highest).filter((v) => compareVersions(v, classified.version) > 0))].sort(compareVersions);
  return { action: 'deploy', parts, withdraws, reasons: [] };
}

// ---------------------------------------------------------------------------------------------
// Capabilities, read from sources without running them

const CAPABILITY_FILES = {
  format: { path: 'src/document/types.ts', pattern: /export const CURRENT_VERSION = (\d+);/ },
  collabProtocol: { path: 'src/collab/protocol.ts', pattern: /export const PROTOCOL_VERSION = (\d+);/ },
  relayProtocol: { path: 'www/cloudflare/relay-room.js', pattern: /const PROTOCOL = '([^']+)'/ },
};

/**
 * `read(path)` returns a file's text at the revision (or null when absent); `databases` is every
 * source file that opens IndexedDB. Each database's version is the number its `openDB` call uses.
 */
export function capabilitiesFromSources(read, databaseFiles) {
  const capabilities = {};
  for (const [key, { path, pattern }] of Object.entries(CAPABILITY_FILES)) {
    const text = read(path);
    capabilities[key] = text === null ? null : (pattern.exec(text)?.[1] ?? 'unreadable');
  }
  const databases = {};
  for (const file of [...databaseFiles].sort()) {
    const text = read(file) ?? '';
    const versions = [...text.matchAll(/\b[A-Z_]*VERSION\s*=\s*(\d+)\b/g)].map((m) => Number(m[1]));
    databases[file] = versions;
  }
  capabilities.databases = databases;
  const relayConfig = read('www/cloudflare/relay.jsonc');
  capabilities.relayMigrations = relayConfig === null ? null : migrationTags(parseJsonc(relayConfig));
  return capabilities;
}

// ---------------------------------------------------------------------------------------------
// Wrangler configs from the artifact
//
// The artifact's configs are data, checked against the trusted channel shape before Wrangler sees
// them. Wrangler runs a config's `build.command` and can point a Worker anywhere, so only the keys
// these Workers use are allowed, and the name must be the channel's own.
//
// Custom domains are attached once by a maintainer and never by a deploy. Wrangler puts a config's
// custom-domain routes on every deploy, changed or not, and that needs zone access the deploy's
// token does not have: the first production bootstrap stopped there. A config names no route; one
// from a release made before that (v1.22.1 and earlier) may name only the channel's own domain, and
// is deployed without it (`deployableConfig`).

const ALLOWED_KEYS = new Set([
  'name',
  'main',
  'compatibility_date',
  'compatibility_flags',
  'workers_dev',
  'preview_urls',
  'observability',
  'logpush',
  'assets',
  'durable_objects',
  'migrations',
  'ratelimits',
  'vars',
  'routes',
]);

/** JSON with // and /* comments and trailing commas, as Wrangler reads `.jsonc`. */
export function parseJsonc(text) {
  let out = '';
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      out += c;
      if (c === '\\') out += text[++i] ?? '';
      else if (c === '"') inString = false;
    } else if (c === '"') {
      inString = true;
      out += c;
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++;
      out += '\n';
    } else if (c === '/' && text[i + 1] === '*') {
      i += 2;
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i++;
      i++;
    } else out += c;
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, '$1'));
}

const migrationTags = (config) => (Array.isArray(config?.migrations) ? config.migrations.map((m) => String(m.tag)) : []);

/**
 * Problems with one part's config, or none. `recordedMigrations` is the relay's migration list as
 * last deployed (null before the first record): a deploy may only append to it.
 */
export function configProblems(channelName, part, config, recordedMigrations = null) {
  const expected = channelOf(channelName).parts[part];
  if (!expected) return [`${channelName} has no ${part}.`];
  const problems = [];
  if (!config || typeof config !== 'object' || Array.isArray(config)) return ['The config is not an object.'];
  for (const key of Object.keys(config)) {
    if (!ALLOWED_KEYS.has(key)) problems.push(`Key not allowed in a deploy config: ${key}`);
  }
  if (config.name !== expected.worker) problems.push(`Worker name is ${JSON.stringify(config.name)}, expected ${expected.worker}.`);
  if (config.workers_dev !== false) problems.push('workers_dev must be false.');
  if (config.routes !== undefined) {
    const routes = config.routes;
    const ownDomain = Array.isArray(routes) && routes.length === 1 && routes[0]?.pattern === expected.domain && routes[0]?.custom_domain === true && Object.keys(routes[0]).length === 2;
    if (!ownDomain) problems.push(`A config names no route (the custom domain ${expected.domain} is attached once, outside the deploy).`);
  }
  if (config.main !== undefined && (typeof config.main !== 'string' || !/^[a-z0-9-]+\.js$/.test(config.main))) problems.push('main must be a .js file beside the config.');
  if (config.assets !== undefined) {
    const dir = config.assets?.directory;
    if (typeof dir !== 'string' || !/^\.\.\/[a-z-]+$/.test(dir)) problems.push('assets.directory must be a sibling folder of the configs.');
    // Only the site has a Worker in front of files, and only of the film (www/cloudflare/site.js).
    const ofTheFilm = part === 'site' && config.main === 'site.js' ? { binding: 'ASSETS', run_worker_first: ['/film/*.mp4'] } : {};
    for (const [key, value] of Object.entries(config.assets ?? {})) {
      if (['directory', 'html_handling', 'not_found_handling'].includes(key)) continue;
      if (!(key in ofTheFilm) || JSON.stringify(ofTheFilm[key]) !== JSON.stringify(value)) problems.push(`assets.${key} is not allowed.`);
    }
  }
  if (part === 'relay') {
    const tags = migrationTags(config);
    if (recordedMigrations && recordedMigrations.some((tag, i) => tags[i] !== tag)) {
      problems.push(`Durable Object migrations must extend the deployed ${JSON.stringify(recordedMigrations)}, got ${JSON.stringify(tags)}.`);
    }
  } else if (config.migrations !== undefined || config.durable_objects !== undefined) {
    problems.push(`Only the relay has Durable Objects.`);
  }
  return problems;
}

/** What Wrangler is given for a checked config: the same, without routes (see above). */
export function deployableConfig(config) {
  const { routes: _routes, ...rest } = config;
  return rest;
}

// ---------------------------------------------------------------------------------------------
// CLI

function flags(args) {
  const out = {};
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (!arg.startsWith('--')) throw new Error(`Unexpected argument: ${arg}`);
    const key = arg.slice(2);
    const value = args[i + 1];
    if (value === undefined || value.startsWith('--')) out[key] = true;
    else {
      out[key] = value;
      i++;
    }
  }
  return out;
}

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));

function main() {
  const [command, ...rest] = process.argv.slice(2);
  const options = flags(rest);
  let result;
  switch (command) {
    case 'classify':
      result = classifyTag(options.tag);
      if (options.releases) result.latest = isLatest(options.tag, readJson(options.releases));
      break;
    case 'latest':
      result = { latest: isLatest(options.tag, readJson(options.releases)) };
      break;
    case 'compare':
      // -1, 0 or 1: how version `a` orders against `b` (both strict, or this fails).
      process.stdout.write(`${compareVersions(options.a, options.b)}\n`);
      return;
    default:
      throw new Error('Usage: release-channel.mjs classify|latest --tag TAG [--releases FILE] | compare --a X --b Y');
  }
  process.stdout.write(`${JSON.stringify(result)}\n`);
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
    console.error(error.message);
    process.exitCode = 1;
  }
}
