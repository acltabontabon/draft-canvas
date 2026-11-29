// @vitest-environment node
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { main } from '../../cli/main';
import { memoryReader, parseSnapshot, springProvider, type Snapshot } from '../../src/discovery';
import { fixture, outline } from '../discovery/spring-support';
import { run } from '../discovery/support';

const dir = mkdtempSync(join(tmpdir(), 'draftcanvas-discover-spring-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** The fuller Spring Boot project, as a folder on disk: read through the reader the command line makes. */
const repo = join(import.meta.dirname, '..', 'fixtures', 'sources', 'spring', 'shop');
const read = (path: string): Snapshot => {
  const parsed = parseSnapshot(JSON.parse(readFileSync(path, 'utf8')));
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.snapshot;
};

describe('draftcanvas discover, over a Spring Boot project', () => {
  it('reads the folder to the same outline a reader over memory gives, and says how much it read', async () => {
    const output = join(dir, 'shop.json');
    const result = await main(['discover', '--repo', repo, '--name', 'shop', '--output', output]);
    // Every file a reader chose was read to its end: nothing is said to be unread. The two
    // migrations are listed and never opened.
    expect(result).toEqual({ code: 0, stdout: 'shop: 88 facts, 51 links from 47 files read, of 49 listed.\n', stderr: '' });
    const snapshot = read(output);
    expect(snapshot.providers.map((provider) => provider.id)).toEqual(['asyncapi', 'compose', 'manifest', 'openapi', 'spring']);
    expect(snapshot.units.filter((unit) => unit.path.includes('/db/migration/'))).toEqual([]);
    expect(outline(snapshot)).toEqual(outline(await run(memoryReader(fixture('shop')), [springProvider])));
    const text = readFileSync(output, 'utf8');
    expect(text).not.toMatch(/hunter2|orders_app|sk_live|bank-token|jdbc:|create table/);
    expect(text).not.toContain(repo);
  });

  it('compares two reads of it, in words and as JSON', async () => {
    const changed = join(dir, 'shop-next');
    cpSync(repo, changed, { recursive: true });
    const controller = join(changed, 'orders-api/src/main/java/com/shop/orders/web/OrdersController.java');
    writeFileSync(controller, readFileSync(controller, 'utf8').replace('    @PostMapping\n', '    @GetMapping("/{id}/history")\n    public String history(@PathVariable Long id) {\n        return "";\n    }\n\n    @PostMapping\n'));
    rmSync(join(changed, 'orders-api/src/main/java/com/shop/orders/service/LoyaltyPoints.java'));
    const first = join(dir, 'first.json');
    const second = join(dir, 'second.json');
    expect((await main(['discover', '--repo', repo, '--name', 'shop', '--output', first])).code).toBe(0);
    const again = await main(['discover', '--repo', changed, '--name', 'shop', '--previous', first, '--output', second]);
    expect(again.stdout).toBe('shop: 86 facts, 50 links from 46 files read, of 48 listed.\n1 file read last time is no longer there.\n');

    const words = await main(['discover', '--compare', first, second]);
    expect(words.code).toBe(0);
    expect(words.stdout.split('\n').slice(1).filter((line) => line !== '')).toEqual([
      'Facts: 1 new, 3 no longer found, 1 changed, 84 the same, 0 not read this time.',
      'Links: 0 new, 1 no longer found, 0 changed, 50 the same, 0 not read this time.',
      'new               entry-point "GET /api/v1/orders/{id}/history"  orders-api/src/main/java/com/shop/orders/web/OrdersController.java:38',
      'no longer found   component "LoyaltyPoints"  orders-api/src/main/java/com/shop/orders/service/LoyaltyPoints.java:8',
      'no longer found   consumer "LoyaltyPoints.on"  orders-api/src/main/java/com/shop/orders/service/LoyaltyPoints.java:11',
      'no longer found   "LoyaltyPoints.on" consumes "OrderService.place"  orders-api/src/main/java/com/shop/orders/service/LoyaltyPoints.java:11',
      'no longer found   schedule "LoyaltyPoints.expire"  orders-api/src/main/java/com/shop/orders/service/LoyaltyPoints.java:16',
      // A package read as a module cites one file in it: that file is the one that is gone.
      'changed           module "service"  orders-api/src/main/java/com/shop/orders/service/OrderService.java:1',
    ]);
    expect(words.stdout).not.toMatch(/removed|violation|regression|broken/i);

    const json = await main(['discover', '--compare', first, second, '--json']);
    const comparison = JSON.parse(json.stdout);
    expect(comparison).toMatchObject({ schema: 'draftcanvas.discovery-compare/1', source: 'same', providers: 'same', reader: 'same', conclusive: true });
    expect(comparison.counts.facts).toMatchObject({ new: 1, gone: 3, inconclusive: 0 });
    expect(comparison.counts.links).toMatchObject({ new: 0, gone: 1, inconclusive: 0 });
  });
});
