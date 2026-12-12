import { beforeAll, describe, expect, it } from 'vitest';
import { discover, memoryReader, PROVIDERS, type Snapshot } from '../../src/discovery';
import { outlineOf, PARTS, type Outline } from '../../src/living/outline';
import { read, READ_TIMEOUT, SHOP, SOURCE, tokensOf } from './support';

/**
 * A source read twice with no diagram between the readings: what reads differently among the parts
 * of the system and between them, and nothing about how a part is organised inside.
 */

const ORDER_EMAILS = 'notifications/src/main/java/com/shop/notifications/email/OrderEmails.java';
const ORDERS_APP = 'orders-api/src/main/java/com/shop/orders/OrdersApplication.java';
const ORDERS_SETTINGS = 'orders-api/src/main/resources/application.yml';
const PAYMENTS_BUILD = 'payments-service/build.gradle.kts';
const PAYMENTS_SETTINGS = 'payments-service/src/main/resources/application.properties';

let files: Record<string, string>;
let baseline: Snapshot;

beforeAll(async () => {
  files = SHOP();
  baseline = await read(files);
}, READ_TIMEOUT);

async function against(changed: Record<string, string>): Promise<Outline> {
  const current = await read(changed, baseline);
  return outlineOf({ baseline, current, files: { before: tokensOf(files), now: tokensOf(changed) } });
}

const said = (outline: Outline): string[] => outline.lines.map((line) => line.says);

/** A new topic the notifications application listens to. */
const withFraudTopic = (from: Record<string, string>): Record<string, string> => ({
  ...from,
  [ORDER_EMAILS]: from[ORDER_EMAILS]!.replace(
    '    @KafkaListener(topics = "payments.settled"',
    '    @KafkaListener(topics = "fraud.flagged.v1", groupId = "notifications")\n    public void flagged(String orderId) {\n    }\n\n    @KafkaListener(topics = "payments.settled"',
  ),
});

describe('a source read twice, with no diagram', () => {
  it('says nothing for the same reading, and says how many parts it read', async () => {
    const outline = await against(files);
    expect(outline.lines).toEqual([]);
    expect(outline.uncompared).toEqual([]);
    expect(outline.more).toBe(0);
    expect(outline.parts.before).toBe(baseline.facts.filter((fact) => PARTS.includes(fact.kind)).length);
    expect(outline.parts.before).toBeGreaterThan(10);
    expect(outline.parts.now).toBe(outline.parts.before);
  });

  it('says nothing for formatting, comments, and what changes inside a class', async () => {
    const changed = { ...files };
    for (const path of Object.keys(files).filter((name) => name.endsWith('.java'))) changed[path] = `// Reformatted.\n\n${files[path]!.replace(/\n/g, '\n\n').replace(/ {4}/g, '\t')}\n/* end */\n`;
    changed[ORDER_EMAILS] = changed[ORDER_EMAILS]!.replace('// an email is put together here', 'String body = render(orderId);\n        send(body);');
    expect(said(await against(changed))).toEqual([]);
  });

  it('says a new relationship in one line, and not the part it names a second time', async () => {
    const outline = await against(withFraudTopic(files));
    expect(outline.lines.map((line) => [line.kind, line.certainty, line.says])).toEqual([['link-new', 'confirmed', '“notifications” consumes from “fraud.flagged.v1” is new in shop.']]);
    expect(outline.lines[0]!.refs[0]).toMatchObject({ path: ORDER_EMAILS });
  });

  it('says a relationship is no longer found only when nothing declares it any more', async () => {
    // One of the two listeners goes: the application no longer consumes from that topic.
    const one = { ...files, [ORDER_EMAILS]: files[ORDER_EMAILS]!.replace(/    @KafkaListener\(topics = "payments\.settled"[\s\S]*?\n    }\n/, '') };
    expect(said(await against(one))).toEqual(['“notifications” consumes from “payments.settled” is no longer found in shop.']);
  });

  it('says a store that nothing joins on its own, and is silent while a setting still names it', async () => {
    const starterOnly = { ...files, [PAYMENTS_BUILD]: files[PAYMENTS_BUILD]!.replace('    implementation("org.springframework.boot:spring-boot-starter-data-mongodb")\n', '') };
    expect(said(await against(starterOnly))).toEqual([]);
    const without = { ...starterOnly, [PAYMENTS_SETTINGS]: files[PAYMENTS_SETTINGS]!.replace('spring.data.mongodb.uri=mongodb://payments-mongo.internal:27017/payments\n', '') };
    const outline = await against(without);
    // The application depended on it, so the one line is the relationship: the store is named there.
    expect(said(outline)).toEqual(['“payments-service” depends on “payments-mongo.internal” is no longer found in shop.']);
  });

  it('says a part that reads under another name once, and none of its relationships as gone or new', async () => {
    const renamed = { ...files, [ORDERS_SETTINGS]: files[ORDERS_SETTINGS]!.replace('    name: orders-api', '    name: orders') };
    const outline = await against(renamed);
    expect(outline.lines.map((line) => [line.kind, line.says])).toEqual([['part-renamed', '“orders-api” reads as “orders” in shop.']]);
  });

  it('says nothing for a file that moves with its bytes', async () => {
    const to = 'orders-api/src/main/java/com/shop/orders/boot/OrdersApplication.java';
    const moved: Record<string, string> = { ...files, [to]: files[ORDERS_APP]! };
    delete moved[ORDERS_APP];
    expect(said(await against(moved))).toEqual([]);
  });

  it('never says how an application is organised inside: a new controller, component or package', async () => {
    const changed = {
      ...files,
      'orders-api/src/main/java/com/shop/orders/returns/ReturnsController.java': [
        'package com.shop.orders.returns;',
        '',
        'import org.springframework.web.bind.annotation.GetMapping;',
        'import org.springframework.web.bind.annotation.RestController;',
        '',
        '@RestController',
        'public class ReturnsController {',
        '    private final ReturnsService service;',
        '    public ReturnsController(ReturnsService service) { this.service = service; }',
        '    @GetMapping("/returns")',
        '    public String all() { return service.all(); }',
        '}',
        '',
      ].join('\n'),
      'orders-api/src/main/java/com/shop/orders/returns/ReturnsService.java': ['package com.shop.orders.returns;', '', 'import org.springframework.stereotype.Service;', '', '@Service', 'public class ReturnsService {', '    public String all() { return ""; }', '}', ''].join('\n'),
    };
    const current = await read(changed, baseline);
    // The reading has more in it: none of it is a part of the system.
    expect(current.facts.length).toBeGreaterThan(baseline.facts.length);
    expect(said(outlineOf({ baseline, current }))).toEqual([]);
  });

  it('never says anything is gone from a reading that stopped short, and says what it could not compare', async () => {
    const without = {
      ...files,
      [PAYMENTS_BUILD]: files[PAYMENTS_BUILD]!.replace('    implementation("org.springframework.boot:spring-boot-starter-data-mongodb")\n', ''),
      [PAYMENTS_SETTINGS]: files[PAYMENTS_SETTINGS]!.replace('spring.data.mongodb.uri=mongodb://payments-mongo.internal:27017/payments\n', ''),
    };
    const current = await read(without, baseline, { budget: 40 });
    const outline = outlineOf({ baseline, current });
    expect(outline.lines.filter((line) => line.kind === 'part-gone' || line.kind === 'link-gone')).toEqual([]);
    expect(outline.uncompared.length).toBeGreaterThan(0);
    // Each with the files it was read from, so whoever holds them can tell what a change touched.
    expect(outline.uncompared.every((paths) => paths.length > 0)).toBe(true);
  });

  it('gives the same lines in the same order for the same readings', async () => {
    const changed = withFraudTopic({ ...files, [ORDERS_SETTINGS]: files[ORDERS_SETTINGS]!.replace('    name: orders-api', '    name: orders') });
    const one = await against(changed);
    const two = await against(changed);
    expect(JSON.stringify(one)).toBe(JSON.stringify(two));
    expect(one.lines.map((line) => line.kind)).toEqual(['link-new', 'part-renamed']);
  });
});

describe('a Compose file read twice, with no diagram', () => {
  const compose = (services: string): Record<string, string> => ({ 'compose.yaml': `services:\n${services}` });
  const WEB = '  web:\n    image: nginx:1.27\n    depends_on:\n      - api\n';
  const API = '  api:\n    build: ./api\n';
  const reading = (from: Record<string, string>, previous?: Snapshot) => discover(memoryReader(from), { source: SOURCE, providers: PROVIDERS, now: () => 0, ...(previous ? { previous } : {}) });
  const between = async (before: Record<string, string>, now: Record<string, string>): Promise<Outline> => {
    const earlier = await reading(before);
    return outlineOf({ baseline: earlier, current: await reading(now, earlier) });
  };

  it('says a new service on its own when nothing joins it, and by its relationship when something does', async () => {
    const alone = await between(compose(WEB + API), compose(`${WEB}${API}  cache:\n    image: redis:7\n`));
    expect(alone.lines.map((line) => [line.kind, line.says])).toEqual([['part-new', '“cache” is new in shop.']]);
    const joined = await between(compose(WEB + API), compose(`${WEB}  api:\n    build: ./api\n    depends_on:\n      - cache\n  cache:\n    image: redis:7\n`));
    expect(said(joined)).toEqual(['“api” depends on “cache” is new in shop.']);
  });

  it('says a service two readers each found once, where a relationship already names it', async () => {
    const APP = ['package com.shop.cache;', '', 'import org.springframework.boot.autoconfigure.SpringBootApplication;', '', '@SpringBootApplication', 'public class CacheApplication {', '    public static void main(String[] args) {}', '}', ''].join('\n');
    const POM = '<project><modelVersion>4.0.0</modelVersion><artifactId>cache</artifactId><dependencies><dependency><groupId>org.springframework.boot</groupId><artifactId>spring-boot-starter</artifactId></dependency></dependencies></project>\n';
    const before = compose(WEB + API);
    const now = { ...compose(`${WEB}${API}  cache:\n    build: ./cache\n    depends_on:\n      - api\n`), 'cache/pom.xml': POM, 'cache/src/main/java/com/shop/cache/CacheApplication.java': APP };
    const outline = await between(before, now);
    expect((await reading(now)).facts.filter((fact) => fact.kind === 'application' && fact.name === 'cache').map((fact) => fact.by).sort()).toEqual(['compose', 'spring']);
    // Compose and the Spring reader each read an application called cache: one line names it.
    expect(said(outline)).toEqual(['“cache” depends on “api” is new in shop.']);
  });

  it('says a service that is no longer in the file', async () => {
    const outline = await between(compose(`${WEB}${API}  cache:\n    image: redis:7\n`), compose(WEB + API));
    expect(said(outline)).toEqual(['“cache” is no longer found in shop.']);
  });

  it('says there was nothing of the kind to compare where no reader finds a part', async () => {
    const outline = await between({ 'README.md': 'Notes.\n' }, { 'README.md': 'Notes, longer.\n' });
    expect(outline.parts).toEqual({ before: 0, now: 0 });
    expect(outline.lines).toEqual([]);
  });
});
