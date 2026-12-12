// @vitest-environment node
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { main } from '../../cli/main';

const dir = mkdtempSync(join(tmpdir(), 'draftcanvas-discover-across-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const ROOT = join(import.meta.dirname, '..', 'fixtures', 'sources', 'across');
const NAMES = ['orders', 'payments', 'notifications', 'platform', 'contracts', 'shared-lib'];
const snapshot = (name: string) => join(dir, `${name}.json`);

beforeAll(async () => {
  for (const name of NAMES) expect((await main(['discover', '--repo', join(ROOT, name), '--name', name, '--output', snapshot(name)])).code).toBe(0);
});

describe('draftcanvas discover --across', () => {
  it('prints the candidates in the panel\'s words, with where each side says it, and exits 0', async () => {
    const result = await main(['discover', '--across', ...NAMES.map(snapshot)]);
    expect(result.code).toBe(0);
    const lines = result.stdout.split('\n');
    expect(lines[0]).toBe('Across 6 sources: 3 candidates to look at.');
    expect(lines.filter((line) => line !== '' && !line.startsWith('  ')).slice(1).sort()).toEqual([
      'The payments specification describes payments-service',
      'orders-api calls payments-service',
      'orders-api publishes orders.created.v1, notifications consumes it',
    ]);
    expect(result.stdout).toContain('  same host payments.internal:8080\n  orders: src/main/java/com/shop/orders/payments/PaymentsClient.java:8\n');
    expect(result.stdout).not.toMatch(/likely|probabl|score|confiden|%|decid/i);
  });

  it('says so when nothing is to look at, and as JSON says every candidate whole', async () => {
    expect((await main(['discover', '--across', snapshot('platform'), snapshot('shared-lib')])).stdout).toBe('Across 2 sources: nothing to look at.\n');
    const json = JSON.parse((await main(['discover', '--across', snapshot('orders'), snapshot('notifications'), '--json'])).stdout);
    expect(json).toMatchObject({ schema: 'draftcanvas.discovery-across/1', partial: false, sources: [expect.objectContaining({ name: expect.any(String) }), expect.objectContaining({ name: expect.any(String) })] });
    expect(json.candidates).toHaveLength(1);
    expect(json.candidates[0]).toMatchObject({ kind: 'publishes-consumes', key: { kind: 'channel', value: 'orders.created.v1', broker: 'kafka-1.internal', via: 'kafka' } });
  });

  it('takes two snapshots or more, of different sources', async () => {
    expect((await main(['discover', '--across', snapshot('orders')])).code).not.toBe(0);
    const twice = await main(['discover', '--across', snapshot('orders'), snapshot('orders')]);
    expect(twice.code).not.toBe(0);
    expect(twice.stderr).toContain('the same source');
    expect((await main(['discover', '--across', snapshot('orders'), join(dir, 'nothing.json')])).code).not.toBe(0);
  });
});
