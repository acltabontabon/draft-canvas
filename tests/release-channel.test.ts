import { describe, expect, it } from 'vitest';
// @ts-expect-error -- a Node script without types
import * as rc from '../scripts/release-channel.mjs';

type Live = Record<string, { tag?: string | null; error?: string }>;
const C1 = 'a'.repeat(40);
const C2 = 'b'.repeat(40);

let clock = 0;
/** A deployment record as the API returns it, with statuses newest first. */
function record(payload: Record<string, unknown>, statuses: { state: string; description?: string }[]) {
  clock += 1;
  return rc.readRecord({ id: clock, created_at: `2026-12-01T00:00:${String(clock).padStart(2, '0')}Z`, payload }, [...statuses].reverse());
}
const finished = (version: string, parts: string[], extra: Record<string, unknown> = {}, commit = C1) =>
  record({ kind: 'release', version, commit, parts, ...extra }, [{ state: 'in_progress', description: `release ${version}` }, ...parts.map((p) => ({ state: 'in_progress', description: `done:${p}` })), { state: 'success', description: 'ok' }]);
const tagged = (versions: Record<string, string>): Live => Object.fromEntries(Object.entries(versions).map(([part, v]) => [part, { tag: `v${v}` }]));
const PROD = ['relay', 'app', 'site', 'www'];

describe('release tags', () => {
  it('classifies the release table', () => {
    expect(rc.classifyTag('v1.22.2')).toMatchObject({ kind: 'stable', channels: ['production', 'preview'], site: true, pointers: ['stable', 'alpha', 'preview'] });
    expect(rc.classifyTag('v2.0.0-beta.1')).toMatchObject({ kind: 'prerelease', channels: ['preview'], site: false, pointers: ['preview'] });
    expect(rc.classifyTag('v2.0.0-rc.1')).toMatchObject({ kind: 'prerelease', channels: ['preview'] });
    expect(rc.classifyTag('v2.0.0-alpha.3').pointers).toEqual(['preview']);
    expect(rc.classifyTag('v1.23.0-beta.1').pointers).toEqual(['alpha']);
    expect(rc.classifyTag('desktop-v2.1.0-beta.2')).toMatchObject({ kind: 'desktop-preview', channels: [], site: false, pointers: ['preview'] });
    expect(rc.classifyTag('desktop-v1.12.0-beta.2').pointers).toEqual(['alpha']);
  });

  it('refuses anything it cannot classify', () => {
    for (const bad of ['v2.0.0-beta', 'v2.0.0-preview.1', 'v2.0.0-rc1', 'v2.0.0+build.1', '2.0.0', 'v02.0.0', 'v2.0', 'desktop-v2.0.0', 'extension-v0.1.0', 'v2.0.0-beta.01', '', 'v2.0.0 ', 'v1.0.0-beta.1-x']) {
      expect(() => rc.parseTag(bad), bad).toThrow();
    }
  });

  it('orders prereleases below their release', () => {
    const sorted = ['2.0.0', '2.0.0-rc.1', '1.22.2', '2.0.0-alpha.2', '2.0.0-beta.10', '2.0.0-beta.9'].sort(rc.compareVersions);
    expect(sorted).toEqual(['1.22.2', '2.0.0-alpha.2', '2.0.0-beta.9', '2.0.0-beta.10', '2.0.0-rc.1', '2.0.0']);
  });

  it('marks only the newest stable release Latest, so a 1.x fix after 2.0 is not', () => {
    const releases = [
      { tag_name: 'v1.22.1', draft: false, prerelease: false },
      { tag_name: 'v2.0.0-rc.1', draft: false, prerelease: true },
    ];
    expect(rc.isLatest('v1.22.2', releases)).toBe(true);
    expect(rc.isLatest('v2.0.0-rc.1', releases)).toBe(false);
    const afterGa = [...releases, { tag_name: 'v2.0.0', draft: false, prerelease: false }];
    expect(rc.isLatest('v1.22.3', afterGa)).toBe(false);
    expect(rc.isLatest('v2.0.1', afterGa)).toBe(true);
    // A draft (a release still being built) never counts.
    expect(rc.isLatest('v1.22.3', [...releases, { tag_name: 'v2.0.0', draft: true, prerelease: false }])).toBe(true);
  });
});

describe('deploy decisions', () => {
  const decide = (state: unknown, tag: string, commit = C1, channel = 'production', mode = 'release') =>
    rc.decideDeploy({ channel, mode, tag, version: rc.parseTag(tag).version, commit, state });

  it('refuses every deploy until the channel is bootstrapped', () => {
    const empty = rc.deploymentState('production', [], tagged({}));
    expect(decide(empty, 'v1.22.2').action).toBe('refuse');
    expect(decide(empty, 'v1.22.1', C1, 'production', 'bootstrap')).toMatchObject({ action: 'deploy', parts: PROD });
    // Live Workers deployed before tagging are not known either.
    const untagged = rc.deploymentState('production', [finished('1.22.1', PROD)], { app: { tag: null } });
    expect(decide(untagged, 'v1.22.2').action).toBe('refuse');
    expect(decide(untagged, 'v1.22.1', C1, 'production', 'bootstrap').action).toBe('deploy');
  });

  it('deploys a newer stable release, and skips an older one', () => {
    const state = rc.deploymentState('production', [finished('1.22.1', PROD)], tagged({ relay: '1.22.1', app: '1.22.1', site: '1.22.1', www: '1.22.1' }));
    expect(decide(state, 'v1.22.2')).toMatchObject({ action: 'deploy', parts: PROD });
    expect(decide(state, 'v1.22.0').action).toBe('skip');
  });

  it('never sends a prerelease to production, and never the site to preview', () => {
    const state = rc.deploymentState('production', [finished('1.22.1', PROD)], {});
    expect(decide(state, 'v2.0.0-beta.1').action).toBe('refuse');
    expect(decide(state, 'desktop-v2.0.0-beta.1').action).toBe('refuse');
    const preview = rc.deploymentState('preview', [finished('2.0.0-beta.1', ['relay', 'app'])], {});
    expect(decide(preview, 'v2.0.0-beta.2', C1, 'preview')).toMatchObject({ action: 'deploy', parts: ['relay', 'app'] });
  });

  it('skips a stable release while Preview is ahead, and deploys GA to both', () => {
    const preview = rc.deploymentState('preview', [finished('2.0.0-rc.1', ['relay', 'app'])], {});
    expect(decide(preview, 'v1.22.2', C1, 'preview').action).toBe('skip');
    expect(decide(preview, 'v2.0.0', C1, 'preview').action).toBe('deploy');
  });

  it('lets the same version finish from the same commit only', () => {
    const partial = record({ kind: 'release', version: '1.22.2', commit: C1, parts: PROD }, [{ state: 'in_progress', description: 'start:relay' }, { state: 'in_progress', description: 'done:relay' }, { state: 'in_progress', description: 'start:app' }, { state: 'error' }]);
    const state = rc.deploymentState('production', [finished('1.22.1', PROD), partial], {});
    expect(decide(state, 'v1.22.2', C1).action).toBe('deploy');
    expect(decide(state, 'v1.22.2', C2).action).toBe('refuse');
  });

  it('never goes below a partial newer deploy, so the relay is not downgraded', () => {
    const partial = record({ kind: 'release', version: '1.23.0', commit: C1, parts: PROD }, [{ state: 'in_progress', description: 'done:relay' }, { state: 'error' }]);
    const state = rc.deploymentState('production', [finished('1.22.1', PROD), partial], {});
    expect(state.current.app).toBe('1.22.1');
    expect(state.highest.relay).toBe('1.23.0');
    expect(decide(state, 'v1.22.2').action).toBe('skip');
  });

  it('counts a run that never wrote a final status as possibly applied', () => {
    const interrupted = record({ kind: 'release', version: '1.23.0', commit: C1, parts: PROD }, [{ state: 'in_progress', description: 'start:relay' }]);
    const state = rc.deploymentState('production', [finished('1.22.1', PROD), interrupted], {});
    expect(state.highest.relay).toBe('1.23.0');
    expect(state.current.relay).toBe('1.22.1');
    expect(decide(state, 'v1.22.2').action).toBe('skip');
  });

  it('trusts Cloudflare over the records, and reports the drift', () => {
    // The run reached Cloudflare but died before recording anything past "start".
    const state = rc.deploymentState('production', [finished('1.22.1', PROD)], tagged({ relay: '1.23.0', app: '1.23.0', site: '1.22.1', www: '1.22.1' }));
    expect(state.drift.map((d: { part: string }) => d.part)).toEqual(['relay', 'app']);
    expect(state.current.app).toBe('1.23.0');
    expect(decide(state, 'v1.22.2').action).toBe('skip');
  });

  it('refuses when Cloudflare cannot be read', () => {
    const state = rc.deploymentState('production', [finished('1.22.1', PROD)], { app: { error: 'network' } });
    expect(decide(state, 'v1.22.2').action).toBe('refuse');
  });

  it('keeps a withdrawn version from coming back through a stale retry', () => {
    const history = [finished('1.22.1', PROD), finished('1.22.2', PROD)];
    const rollback = record({ kind: 'rollback', version: '1.22.1', commit: C1, parts: ['app', 'site', 'www'], withdraws: ['1.22.2'] }, [{ state: 'success' }]);
    const state = rc.deploymentState('production', [...history, rollback], {});
    expect(state.current.app).toBe('1.22.1');
    expect(state.withdrawn).toEqual(['1.22.2']);
    expect(decide(state, 'v1.22.2').action).toBe('refuse');
    // A superseded version below the withdrawn one stays older than what may be live.
    expect(decide(state, 'v1.22.1').action).not.toBe('deploy');
    expect(decide(state, 'v1.22.3').action).toBe('deploy');
  });

  it('deploys site-only pushes beside the live editor only', () => {
    const state = rc.deploymentState('production', [finished('1.22.1', PROD)], {});
    expect(rc.decideDeploy({ channel: 'production', mode: 'site', version: '1.22.1', commit: C2, state })).toMatchObject({ action: 'deploy', parts: ['site', 'www'] });
    expect(rc.decideDeploy({ channel: 'production', mode: 'site', version: '1.22.0', commit: C2, state }).action).toBe('refuse');
    expect(rc.decideDeploy({ channel: 'preview', mode: 'site', version: '1.22.1', commit: C2, state }).action).toBe('refuse');
  });
});

describe('rollback', () => {
  const caps = { format: '34', collabProtocol: '2', relayProtocol: 'draft-canvas.relay.v1', databases: { 'src/storage/IndexedDbRepository.ts': [4] }, relayMigrations: ['v1'] };
  const state = () => rc.deploymentState('production', [finished('1.22.1', PROD), finished('1.22.2', PROD)], {});
  const published = { draft: false, prerelease: false };

  it('puts back an older compatible stable release and withdraws what was live', () => {
    const decision = rc.decideRollback({ channel: 'production', target: 'v1.22.1', published, state: state(), capabilities: { live: caps, target: caps } });
    expect(decision).toMatchObject({ action: 'deploy', parts: ['app', 'site', 'www'], withdraws: ['1.22.2'] });
    expect(rc.decideRollback({ channel: 'production', target: 'v1.22.1', published, state: state(), capabilities: { live: caps, target: caps }, relay: true }).parts).toEqual(['relay', 'app', 'site', 'www']);
  });

  it('refuses when the releases differ in format, storage, protocol or relay migrations', () => {
    for (const change of [{ format: '40' }, { databases: { 'src/storage/IndexedDbRepository.ts': [5] } }, { collabProtocol: '3' }, { relayMigrations: ['v1', 'v2'] }]) {
      const decision = rc.decideRollback({ channel: 'production', target: 'v1.22.1', published, state: state(), capabilities: { live: { ...caps, ...change }, target: caps } });
      expect(decision.action, JSON.stringify(change)).toBe('refuse');
      expect(decision.reasons[0]).toMatch(/Fix forward/);
    }
  });

  it('refuses prereleases, unpublished tags and anything not older', () => {
    const go = (target: string, pub: unknown = published) => rc.decideRollback({ channel: 'production', target, published: pub, state: state(), capabilities: { live: caps, target: caps } }).action;
    expect(go('v2.0.0-beta.1', { draft: false, prerelease: true })).toBe('refuse');
    expect(go('v1.22.1', { draft: true, prerelease: false })).toBe('refuse');
    expect(go('v1.22.1', null)).toBe('refuse');
    expect(go('v1.22.2')).toBe('refuse');
    expect(go('v1.22.3')).toBe('refuse');
  });
});

describe('deploy configs from the artifact', () => {
  const relay = {
    name: 'draftcanvas-relay',
    main: 'relay.js',
    compatibility_date: '2026-10-01',
    workers_dev: false,
    preview_urls: false,
    durable_objects: { bindings: [{ name: 'ROOMS', class_name: 'RelayRoom' }] },
    migrations: [{ tag: 'v1', new_sqlite_classes: ['RelayRoom'] }],
  };

  it('accepts the configs this repository ships', async () => {
    const { readFileSync } = await import('node:fs');
    for (const [channel, part, file] of [
      ['production', 'relay', 'relay.jsonc'],
      ['production', 'app', 'app.jsonc'],
      ['production', 'site', 'site.jsonc'],
      ['production', 'www', 'www.jsonc'],
      ['preview', 'relay', 'relay-preview.jsonc'],
      ['preview', 'app', 'app-preview.jsonc'],
    ]) {
      const config = rc.parseJsonc(readFileSync(`www/cloudflare/${file}`, 'utf8'));
      expect(rc.configProblems(channel, part, config, ['v1']), file).toEqual([]);
      // A domain is attached once, outside the deploy: a route here would make every deploy ask
      // for zone access the deploy's token does not have.
      expect(config.routes, file).toBeUndefined();
    }
  });

  it('keeps Preview’s relay apart from production’s: its own rooms, budget and pages', async () => {
    const { readFileSync } = await import('node:fs');
    const production = rc.parseJsonc(readFileSync('www/cloudflare/relay.jsonc', 'utf8'));
    const preview = rc.parseJsonc(readFileSync('www/cloudflare/relay-preview.jsonc', 'utf8'));
    expect(preview.name).not.toBe(production.name);
    expect(preview.ratelimits[0].namespace_id).not.toBe(production.ratelimits[0].namespace_id);
    const origins = (config: { vars: { ALLOWED_ORIGINS: string } }) => config.vars.ALLOWED_ORIGINS.split(',');
    expect(origins(preview)).toContain('https://preview.draftcanvas.dev');
    expect(origins(preview)).not.toContain('https://app.draftcanvas.dev');
    // The production relay never admits Preview, so Preview cannot fall back to it.
    expect(origins(production)).not.toContain('https://preview.draftcanvas.dev');
  });

  it('deploys a release made before that without its own domain route, and refuses any other route', () => {
    const legacy = { ...relay, routes: [{ pattern: 'relay.draftcanvas.dev', custom_domain: true }] };
    expect(rc.configProblems('production', 'relay', legacy)).toEqual([]);
    expect(rc.deployableConfig(legacy)).toEqual(relay);
    expect(rc.configProblems('preview', 'relay', { ...legacy, name: 'draftcanvas-relay-preview' }).length).toBeGreaterThan(0);
    expect(rc.configProblems('production', 'relay', { ...relay, routes: [] }).length).toBeGreaterThan(0);
    expect(rc.configProblems('production', 'relay', { ...relay, routes: ['relay.draftcanvas.dev/*'] }).length).toBeGreaterThan(0);
    expect(rc.configProblems('production', 'relay', { ...relay, routes: [{ pattern: 'relay.draftcanvas.dev', zone_name: 'draftcanvas.dev' }] }).length).toBeGreaterThan(0);
  });

  it('refuses another Worker, another route, a build command or a rewritten migration', () => {
    expect(rc.configProblems('production', 'relay', { ...relay, name: 'draftcanvas-app' }).length).toBeGreaterThan(0);
    expect(rc.configProblems('preview', 'relay', relay).length).toBeGreaterThan(0);
    expect(rc.configProblems('production', 'relay', { ...relay, routes: [{ pattern: 'evil.example', custom_domain: true }] }).length).toBeGreaterThan(0);
    expect(rc.configProblems('production', 'relay', { ...relay, build: { command: 'curl x | sh' } }).length).toBeGreaterThan(0);
    expect(rc.configProblems('production', 'relay', { ...relay, workers_dev: true }).length).toBeGreaterThan(0);
    expect(rc.configProblems('production', 'relay', { ...relay, migrations: [{ tag: 'v0' }] }, ['v1']).length).toBeGreaterThan(0);
    expect(rc.configProblems('production', 'relay', { ...relay, migrations: [...relay.migrations, { tag: 'v2' }] }, ['v1'])).toEqual([]);
    expect(rc.configProblems('production', 'app', { name: 'draftcanvas-app', workers_dev: false, assets: { directory: '/etc' } }).length).toBeGreaterThan(0);
  });
});

describe('the site’s Worker', () => {
  const site = { name: 'draftcanvas-site', main: 'site.js', workers_dev: false, assets: { directory: '../site', binding: 'ASSETS', run_worker_first: ['/film/*.mp4'] } };

  it('stands in front of the film and nothing else', () => {
    expect(rc.configProblems('production', 'site', site)).toEqual([]);
    for (const run_worker_first of [true, ['/*'], ['/film/*.mp4', '/docs/*']]) {
      expect(rc.configProblems('production', 'site', { ...site, assets: { ...site.assets, run_worker_first } }), String(run_worker_first)).toEqual(['assets.run_worker_first is not allowed.']);
    }
    // The editor is files alone: no code of the deploy's ever stands between it and a browser.
    const app = { ...site, name: 'draftcanvas-app', assets: { ...site.assets, directory: '../app' } };
    expect(rc.configProblems('production', 'app', app)).toEqual(['assets.binding is not allowed.', 'assets.run_worker_first is not allowed.']);
  });

  it('is not asked of a release made before it', () => {
    expect(rc.configProblems('production', 'site', { name: 'draftcanvas-site', workers_dev: false, assets: { directory: '../site', not_found_handling: '404-page' } })).toEqual([]);
  });
});

describe('capabilities', () => {
  it('reads format, databases, protocols and migrations from sources', () => {
    const files: Record<string, string> = {
      'src/document/types.ts': 'export const CURRENT_VERSION = 34;',
      'src/collab/protocol.ts': 'export const PROTOCOL_VERSION = 2;',
      'www/cloudflare/relay-room.js': "const PROTOCOL = 'draft-canvas.relay.v1';",
      'www/cloudflare/relay.jsonc': '{ // c\n "migrations": [{ "tag": "v1" }], }',
      'src/storage/IndexedDbRepository.ts': 'const DB_VERSION = 4;',
    };
    const caps = rc.capabilitiesFromSources((p: string) => files[p] ?? null, ['src/storage/IndexedDbRepository.ts']);
    expect(caps).toEqual({ format: '34', collabProtocol: '2', relayProtocol: 'draft-canvas.relay.v1', databases: { 'src/storage/IndexedDbRepository.ts': [4] }, relayMigrations: ['v1'] });
  });
});

describe('the workflow’s own use of the classifier', () => {
  // pages.yml reads a channel's trusted branches by importing this file from `node -e`. Importing
  // it must never act on the command line: an argument that is not a file once crashed the import
  // and stopped the production bootstrap before it began.
  it('imports cleanly with an argument that is not a file, and answers from the environment', async () => {
    const { execFileSync } = await import('node:child_process');
    const workflow = (await import('node:fs')).readFileSync('.github/workflows/pages.yml', 'utf8');
    const line = /branches="\$\(node --input-type=module -e "([^"]+)"\)"/.exec(workflow);
    expect(line, 'pages.yml reads the trusted branches with node -e').not.toBeNull();
    const run = (channel: string) =>
      execFileSync(process.execPath, ['--input-type=module', '-e', line![1]!, 'not-a-file'], { encoding: 'utf8', env: { ...process.env, CHANNEL: channel } }).trim();
    expect(run('production')).toBe('main');
    expect(run('preview')).toBe('main,develop/2.x');
  });
});
