import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
// @ts-expect-error -- a Node script without types
import { markFailed, runDeploy } from '../scripts/deploy-web.mjs';

const COMMIT = 'c'.repeat(40);
type Status = { state: string; description: string };
type Deployment = { id: number; created_at: string; environment: string; task: string; payload: Record<string, unknown>; statuses: Status[] };

/** GitHub's deployments API and Wrangler, in memory. */
function fakeSystem({ live = {} as Record<string, string | null>, failOn = '' } = {}) {
  const deployments: Deployment[] = [];
  const wranglerCalls: string[][] = [];
  const liveTags = { ...live };
  let n = 0;
  const system = {
    repo: 'o/r',
    api(path: string, { method = 'GET', body }: { method?: string; body?: Record<string, unknown> } = {}) {
      if (method === 'POST' && path === 'repos/o/r/deployments') {
        n += 1;
        deployments.push({ id: n, created_at: `2026-12-01T00:00:${String(n).padStart(2, '0')}Z`, environment: String(body!.environment), task: String(body!.task), payload: body!.payload as Record<string, unknown>, statuses: [] });
        return { id: n };
      }
      const status = /^repos\/o\/r\/deployments\/(\d+)\/statuses$/.exec(path);
      if (method === 'POST' && status) {
        deployments.find((d) => d.id === Number(status[1]))!.statuses.unshift({ state: String(body!.state), description: String(body!.description) });
        return {};
      }
      if (path.startsWith('repos/o/r/releases/tags/')) return { draft: false, prerelease: false };
      throw new Error(`unexpected api ${method} ${path}`);
    },
    paginate(path: string) {
      const statuses = /deployments\/(\d+)\/statuses/.exec(path);
      if (statuses) return deployments.find((d) => d.id === Number(statuses[1]))!.statuses;
      const environment = /environment=([a-z]+)/.exec(path)![1];
      return deployments.filter((d) => d.environment === environment).map(({ statuses: _s, ...d }) => d);
    },
    wrangler(args: string[]) {
      wranglerCalls.push(args);
      const worker = args[args.indexOf('--name') + 1] ?? '';
      const part = worker.replace('draftcanvas-', '').replace('-preview', '');
      if (args[0] === 'deployments') {
        if (!(part in liveTags)) throw new Error('not found');
        return JSON.stringify([{ created_on: '2026-12-01', versions: [{ version_id: `id-${part}`, percentage: 100 }] }]);
      }
      if (args[0] === 'versions') return JSON.stringify({ annotations: liveTags[part] ? { 'workers/tag': liveTags[part], 'workers/message': COMMIT } : {} });
      if (args[0] === 'deploy') {
        const config = args[args.indexOf('--config') + 1] ?? '';
        if (config === failOn) throw new Error('wrangler failed');
        liveTags[config.replace('.deploy.json', '').replace('-preview', '')] = args[args.indexOf('--tag') + 1] ?? null;
        return '';
      }
      throw new Error(`unexpected wrangler ${args.join(' ')}`);
    },
    git() {
      throw new Error('no git here');
    },
  };
  return { system, deployments, wranglerCalls, liveTags };
}

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'dc-deploy-'));
  mkdirSync(join(dir, 'dist-web'), { recursive: true });
  cpSync('www/cloudflare', join(dir, 'dist-web', 'cloudflare'), { recursive: true });
  writeFileSync(join(dir, 'verified-source.json'), JSON.stringify({ commit: COMMIT, version: '1.22.2' }));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const run = (system: unknown, extra: Record<string, unknown> = {}) =>
  runDeploy(system, { channel: 'production', mode: 'release', tag: 'v1.22.2', version: '1.22.2', commit: COMMIT, artifact: dir, recordFile: join(dir, 'record'), ...extra }, () => {});

describe('the web deploy', () => {
  it('refuses until the channel is bootstrapped, then bootstraps', () => {
    const { system, wranglerCalls } = fakeSystem({ live: { relay: null, app: null, site: null, www: null } });
    expect(() => run(system)).toThrow(/bootstrap/);
    expect(wranglerCalls.some((c) => c[0] === 'deploy')).toBe(false);
    run(system, { mode: 'bootstrap' });
    expect(wranglerCalls.filter((c) => c[0] === 'deploy').map((c) => c[2])).toEqual(['relay.deploy.json', 'app.deploy.json', 'site.deploy.json', 'www.deploy.json']);
  });

  it('records each part before and after its Wrangler call, tagged with the version', () => {
    const { system, deployments, wranglerCalls } = fakeSystem({ live: { relay: null, app: null, site: null, www: null } });
    writeFileSync(join(dir, 'verified-source.json'), JSON.stringify({ commit: COMMIT, version: '1.22.1' }));
    run(system, { mode: 'bootstrap', tag: 'v1.22.1', version: '1.22.1' });
    writeFileSync(join(dir, 'verified-source.json'), JSON.stringify({ commit: COMMIT, version: '1.22.2' }));
    run(system);
    const last = deployments.at(-1)!;
    expect(last.payload).toMatchObject({ kind: 'release', version: '1.22.2', parts: ['relay', 'app', 'site', 'www'], migrations: ['v1'] });
    expect(last.statuses.map((s) => s.description).reverse()).toEqual(['release 1.22.2', 'start:relay', 'done:relay', 'start:app', 'done:app', 'start:site', 'done:site', 'start:www', 'done:www', expect.stringMatching(/^release 1.22.2/)]);
    expect(last.statuses[0]!.state).toBe('success');
    expect(wranglerCalls.filter((c) => c[0] === 'deploy').at(-1)).toEqual(['deploy', '--config', 'www.deploy.json', '--tag', 'v1.22.2', '--message', COMMIT]);
  });

  it('leaves a failed run marked, and refuses anything older afterwards', () => {
    const { system, deployments } = fakeSystem({ live: { relay: null, app: null, site: null, www: null }, failOn: 'app.deploy.json' });
    writeFileSync(join(dir, 'verified-source.json'), JSON.stringify({ commit: COMMIT, version: '1.22.1' }));
    expect(() => run(system, { mode: 'bootstrap', tag: 'v1.22.1', version: '1.22.1' })).toThrow(/wrangler failed/);
    expect(markFailed(system, join(dir, 'record'))).toBe(true);
    expect(deployments[0]!.statuses[0]!.state).toBe('error');
    expect(deployments[0]!.statuses.map((s) => s.description)).toContain('done:relay');
  });

  it('records what Cloudflare reports when a run deployed without recording it', () => {
    const { system, deployments, liveTags } = fakeSystem({ live: { relay: null, app: null, site: null, www: null } });
    writeFileSync(join(dir, 'verified-source.json'), JSON.stringify({ commit: COMMIT, version: '1.22.1' }));
    run(system, { mode: 'bootstrap', tag: 'v1.22.1', version: '1.22.1' });
    // An earlier run deployed 1.22.3's relay and app, then lost its record.
    liveTags.relay = 'v1.22.3';
    liveTags.app = 'v1.22.3';
    writeFileSync(join(dir, 'verified-source.json'), JSON.stringify({ commit: COMMIT, version: '1.22.2' }));
    const decision = run(system);
    expect(decision.action).toBe('skip');
    expect(deployments.filter((d) => d.payload.kind === 'reconcile').map((d) => d.payload.parts)).toEqual([['relay'], ['app']]);
  });

  it('checks the artifact and its configs before deploying anything', () => {
    const { system, wranglerCalls } = fakeSystem({ live: { relay: null, app: null, site: null, www: null } });
    writeFileSync(join(dir, 'verified-source.json'), JSON.stringify({ commit: 'd'.repeat(40), version: '1.22.1' }));
    expect(() => run(system, { mode: 'bootstrap', tag: 'v1.22.1', version: '1.22.1' })).toThrow(/does not match/);
    writeFileSync(join(dir, 'verified-source.json'), JSON.stringify({ commit: COMMIT, version: '1.22.1' }));
    const config = join(dir, 'dist-web', 'cloudflare', 'app.jsonc');
    writeFileSync(config, readFileSync(config, 'utf8').replace('"name": "draftcanvas-app"', '"name": "draftcanvas-site"'));
    expect(() => run(system, { mode: 'bootstrap', tag: 'v1.22.1', version: '1.22.1' })).toThrow(/Worker name/);
    expect(wranglerCalls.some((c) => c[0] === 'deploy')).toBe(false);
  });

  it('hands Wrangler a release’s config without its domain route, so a deploy never touches the zone', () => {
    // v1.22.1's artifact still names its custom domain; deploying it asked Cloudflare for zone access.
    const config = join(dir, 'dist-web', 'cloudflare', 'relay.jsonc');
    writeFileSync(config, readFileSync(config, 'utf8').replace(/\n\}\s*$/, ',\n  "routes": [{ "pattern": "relay.draftcanvas.dev", "custom_domain": true }]\n}\n'));
    expect(readFileSync(config, 'utf8')).toContain('"custom_domain": true');
    const { system } = fakeSystem({ live: { relay: null, app: null, site: null, www: null } });
    writeFileSync(join(dir, 'verified-source.json'), JSON.stringify({ commit: COMMIT, version: '1.22.1' }));
    run(system, { mode: 'bootstrap', tag: 'v1.22.1', version: '1.22.1' });
    for (const part of ['relay', 'app', 'site', 'www']) {
      const deployed = JSON.parse(readFileSync(join(dir, 'dist-web', 'cloudflare', `${part}.deploy.json`), 'utf8'));
      expect(deployed.name, part).toBe(`draftcanvas-${part}`);
      expect(deployed.routes, part).toBeUndefined();
    }
  });

  it('refuses when Cloudflare cannot be read', () => {
    const { system } = fakeSystem({ live: { relay: null, app: null, site: null } });
    expect(() => run(system, { mode: 'bootstrap', tag: 'v1.22.1', version: '1.22.1' })).toThrow();
  });
});
