// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { compareSnapshots, memoryReader, parseSnapshot, snapshotText, springProvider, type Provider, type Snapshot } from '../../src/discovery';
import { readPom } from '../../src/discovery/providers/spring/build';
import { readJava } from '../../src/discovery/providers/spring/javaDeclarations';
import { APPLICATION, lines, springFacts } from './spring-support';
import { run, runTwice, stateOf } from './support';

/**
 * What a review of the Spring Boot reader found, each held as a case: places where it said
 * `resolved` and could not know, files it read that it must not and files it left that it must
 * read, and work that grew with the square of what it was given. The rule every case holds to:
 * where the reader cannot be sure, it says less.
 */

// Read twice more through one frozen parse cache, once with tokens: each case must give the same snapshot.
const read = (files: Record<string, string>, extra: Parameters<typeof run>[2] = {}): Promise<Snapshot> => runTwice(memoryReader(files), [springProvider], extra);
const APP = { 'src/main/java/com/shop/App.java': APPLICATION() };
const channels = (snapshot: Snapshot): string[] => lines(snapshot, (line) => line.startsWith('F channel'));
const depends = (snapshot: Snapshot): string[] => lines(snapshot, (line) => line.includes('-depends->'));
const LISTENER_IMPORTS = 'import org.springframework.kafka.annotation.KafkaListener;\nimport org.springframework.stereotype.Component;\n';
/** A listener for `${<key>}`, one method a key: what each key resolves to is what its channel is called. */
const listening = (...keys: string[]): Record<string, string> => ({
  ...APP,
  'src/main/java/com/shop/events/L.java': `package com.shop.events;\n${LISTENER_IMPORTS}@Component\npublic class L {\n${keys.map((key, index) => `  @KafkaListener(topics = "\${${key}}") void on${index}(String m) {}\n`).join('')}}\n`,
});
const KAFKA = 'import org.springframework.kafka.core.KafkaTemplate;\nimport org.springframework.stereotype.Service;\nimport org.springframework.beans.factory.annotation.Value;\n';
const DEPENDS = 'whose value depends on how the application is started.';

describe('configuration: a value is resolved only when nothing in the files read could change it', () => {
  it('reads the files in the order Spring does, where that order is plain', async () => {
    const snapshot = await read({
      ...listening('a.topic', 'b.topic', 'c.topic', 'i.topic'),
      // a: the same key twice in one file: the last stands.
      // b: `config/` beside the classpath root overrides the root.
      // i: at one location, `.properties` overrides `.yml`.
      'src/main/resources/application.properties': 'a.topic=first\na.topic=second\nb.topic=root-props\ni.topic=from-properties\n',
      'src/main/resources/config/application.yml': 'b:\n  topic: config-yml\n',
      // c: a later document of one file overrides an earlier one.
      'src/main/resources/application.yml': 'c:\n  topic: doc-one\ni:\n  topic: from-yml\n---\nc:\n  topic: doc-two\n',
    });
    expect(channels(snapshot)).toEqual([
      'F channel "config-yml" found/resolved in=App {"via":"kafka"} why="Named by b.topic in the default configuration."',
      'F channel "doc-two" found/resolved in=App {"via":"kafka"} why="Named by c.topic in the default configuration."',
      'F channel "from-properties" found/resolved in=App {"via":"kafka"} why="Named by i.topic in the default configuration."',
      'F channel "second" found/resolved in=App {"via":"kafka"} why="Named by a.topic in the default configuration."',
    ]);
    expect(snapshotText(snapshot)).not.toMatch(/"first"|root-props|doc-one|from-yml/);
  });

  it.each([
    ['a profile is made active in the default file, and its file sets the key', { 'src/main/resources/application.properties': 'spring.profiles.active=prod\nd.topic=default-d\n', 'src/main/resources/application-prod.properties': 'd.topic=prod-d\n' }],
    ['a profile file sets the key, whether or not anything activates it', { 'src/main/resources/application.yml': 'd:\n  topic: default-d\n', 'src/main/resources/application-prod.yml': 'd:\n  topic: prod-d\n' }],
    ['only a profile file sets the key', { 'src/main/resources/application.properties': 'other=x\n', 'src/main/resources/config/application-prod.properties': 'd.topic=prod-d\n' }],
    ['a document for one profile sets the key', { 'src/main/resources/application.yml': 'd:\n  topic: default-d\n---\nspring:\n  config:\n    activate:\n      on-profile: prod\nd:\n  topic: prod-d\n' }],
    ['a document for a cloud platform sets the key', { 'src/main/resources/application.yml': 'spring:\n  config:\n    activate:\n      on-cloud-platform: kubernetes\nd:\n  topic: prod-d\n' }],
    ['a document under the old `spring.profiles` sets the key', { 'src/main/resources/application.yml': 'd:\n  topic: default-d\n---\nspring:\n  profiles: prod\nd:\n  topic: prod-d\n' }],
    ['more configuration is imported', { 'src/main/resources/application.properties': 'd.topic=default-d\nspring.config.import=optional:configserver:\n' }],
    ['more configuration is imported, as a list', { 'src/main/resources/application.yml': 'd:\n  topic: default-d\nspring:\n  config:\n    import:\n      - optional:file:./local.yml\n' }],
    ['`.yml` and `.yaml` at one location both set it, differently', { 'src/main/resources/application.yml': 'd:\n  topic: default-d\n', 'src/main/resources/application.yaml': 'd:\n  topic: prod-d\n' }],
    ['one file sets it under two spellings of the key', { 'src/main/resources/application.properties': 'd.topic=default-d\nD.TOPIC=prod-d\n' }],
  ])('says the value depends on how the application is started when %s', async (_name, config) => {
    const snapshot = await read({ ...listening('d.topic'), ...config });
    expect(channels(snapshot)).toEqual([`F channel "d.topic" found/unresolved in=App {"via":"kafka"} why="Named by d.topic, ${DEPENDS}"`]);
    expect(snapshotText(snapshot)).not.toMatch(/default-d|prod-d/);
  });

  it('leaves a key that no profile, document or import touches resolved beside one that they do', async () => {
    const snapshot = await read({
      ...listening('d.topic', 'e.topic'),
      'src/main/resources/application.properties': 'spring.profiles.active=prod\nd.topic=default-d\ne.topic=only-default\n',
      'src/main/resources/application-prod.properties': 'd.topic=prod-d\n',
    });
    expect(channels(snapshot)).toEqual([
      `F channel "d.topic" found/unresolved in=App {"via":"kafka"} why="Named by d.topic, ${DEPENDS}"`,
      'F channel "only-default" found/resolved in=App {"via":"kafka"} why="Named by e.topic in the default configuration."',
    ]);
  });

  it('reads a key however it is spelled, and never takes a key for "not set" because the files do not set it', async () => {
    const snapshot = await read({
      ...listening('orders.topic-name', 'orders.retryTopic', 'orders.dead_letter', 'orders.missing'),
      'src/main/resources/application.properties': 'orders.topicName=orders\norders.retry-topic=orders.retry\nORDERS.DEADLETTER=orders.dlq\n',
    });
    expect(channels(snapshot)).toEqual([
      'F channel "orders" found/resolved in=App {"via":"kafka"} why="Named by orders.topic-name in the default configuration."',
      'F channel "orders.dlq" found/resolved in=App {"via":"kafka"} why="Named by orders.dead_letter in the default configuration."',
      // It may be set where the application is started: all that is said is that the files do not set it.
      'F channel "orders.missing" found/unresolved in=App {"via":"kafka"} why="Named by orders.missing, which is not set in the files read."',
      'F channel "orders.retry" found/resolved in=App {"via":"kafka"} why="Named by orders.retryTopic in the default configuration."',
    ]);
  });

  it('never takes a default written in the source for the value', async () => {
    const snapshot = await read({
      ...APP,
      'src/main/java/com/shop/events/L.java': `package com.shop.events;\n${LISTENER_IMPORTS}@Component\npublic class L {\n  @KafkaListener(topics = "\${x.topic:fallback-topic}") void a(String m) {}\n  @KafkaListener(topics = "\${y.topic:sk_${'live'}_4eC39HqLyjWDarjtT1zdp7dc}") void b(String m) {}\n  @KafkaListener(topics = "\${z.topic:ignored}") void c(String m) {}\n}\n`,
      'src/main/resources/application.properties': 'z.topic=set-topic\n',
    });
    expect(channels(snapshot)).toEqual([
      'F channel "set-topic" found/resolved in=App {"via":"kafka"} why="Named by z.topic in the default configuration."',
      // The default is kept beside it only as what it is, and only when it is a name that may be kept.
      'F channel "x.topic" found/unresolved in=App {"default":"fallback-topic","via":"kafka"} why="Named by x.topic, which is not set in the files read; a default is written in the source."',
      'F channel "y.topic" found/unresolved in=App {"via":"kafka"} why="Named by y.topic, which is not set in the files read; a default is written in the source."',
    ]);
    expect(snapshotText(snapshot)).not.toMatch(/sk_live|"ignored"/);
  });

  it('says a setting is set and its value not kept, never that it is worked out when it runs', async () => {
    const snapshot = await read({
      ...listening('events.topic', 'stripe.topic-token', 'long.topic', 'folded.topic', 'chained.topic', 'loop.topic'),
      'src/main/resources/application.yml': ['events:', '  topic: orders-7f3a9b2c1d4e5f60', 'stripe:', '  topic-token: orders', 'long:', `  topic: ${'x'.repeat(500)}`, 'folded:', '  topic: orders', '    .v2', 'chained:', '  topic: ${real.topic}', 'real:', '  topic: orders.real', 'loop:', '  topic: ${loop.topic}', ''].join('\n'),
    });
    const unkept = (key: string): string => `F channel "${key}" found/unresolved in=App {"via":"kafka"} why="Named by ${key}, which is set, but its value is not kept."`;
    expect(channels(snapshot)).toEqual([
      unkept('events.topic'),
      // A plain value carried on to a deeper line is one value over two lines: not read as its first line.
      unkept('folded.topic'),
      unkept('long.topic'),
      unkept('loop.topic'),
      // A setting set to another setting is followed to it.
      'F channel "orders.real" found/resolved in=App {"via":"kafka"} why="Named by chained.topic in the default configuration."',
      // A key that says it holds a credential is never read past its key.
      unkept('stripe.topic-token'),
    ]);
    expect(lines(snapshot, (line) => line.startsWith('F consumer')).every((line) => !line.includes('worked out when it runs'))).toBe(true);
    expect(snapshotText(snapshot)).not.toMatch(/7f3a9b2c|xxxxxxxx|\.v2/);
  });

  it('names an application by a setting only when the setting is settled', async () => {
    const pom = { 'pom.xml': '<project><artifactId>shop</artifactId><modules><module>shop-orders</module></modules></project>', 'shop-orders/pom.xml': '<project><artifactId>shop-orders</artifactId></project>', 'shop-orders/src/main/java/com/shop/App.java': APPLICATION() };
    const named = async (config: string): Promise<string[]> => lines(await read({ ...pom, 'shop-orders/src/main/resources/application.properties': config }), (line) => line.startsWith('F application'));
    // Set to a setting the files do not set: named by that key, never by the module as if nothing were set.
    expect(await named('spring.application.name=${APP_NAME:orders-service}\n')).toEqual(['F application "APP_NAME" found/unresolved {"basePackage":"com.shop","default":"orders-service"} why="Named by APP_NAME, which is not set in the files read; a default is written in the source."']);
    expect(await named('spring.application.name=${app.name}\napp.name=orders\n')).toEqual(['F application "orders" found/resolved {"basePackage":"com.shop"} why="Named by spring.application.name in its default configuration."']);
    // Imported configuration could set any key another way. The name the application writes for itself is still its name, and the sentence says what could change it.
    expect(await named('spring.application.name=orders\nspring.config.import=configserver:\n')).toEqual(['F application "orders" found/resolved {"basePackage":"com.shop"} why="Named by spring.application.name in its default configuration; configuration it imports could set another."']);
    // A profile that sets it another way is a different matter: which name it has depends on how it is started.
    expect(await named('spring.application.name=orders\nspring.config.import=configserver:\n#---\nspring.config.activate.on-profile=blue\nspring.application.name=orders-blue\n')).toEqual([`F application "spring.application.name" found/unresolved {"basePackage":"com.shop"} why="Named by spring.application.name, ${DEPENDS}"`]);
    expect(await named('other=x\n')).toEqual(['F application "shop-orders" found/resolved {"basePackage":"com.shop"} why="Named for its build module; its default configuration sets no spring.application.name."']);
    // Named for its class, the application is found like any other: only where its name comes from differs.
    expect(lines(await read(APP), (line) => line.startsWith('F application'))).toEqual(['F application "App" found/resolved {"basePackage":"com.shop"} why="Named for its application class; no spring.application.name or build module names it."']);
  });

  it('keeps nothing of how to sign in, whatever the address is written as', async () => {
    const snapshot = await read({
      ...APP,
      'src/main/resources/application.properties': [
        'spring.application.name=shop',
        'spring.datasource.url=jdbc:sqlserver://db.internal:1433;user=sa;password=Hunter2xx;databaseName=shop',
        'spring.data.mongodb.uri=mongodb+srv://u:p4ssw0rdvalue@cluster0.mongodb.net/shop',
        'spring.data.redis.url=rediss://:redispassvalue@cache.internal:6380',
        'spring.elasticsearch.uris=https://elastic:changemevalue@search.internal:9200',
        'spring.cassandra.contact-points=admin:secretpwvalue@cass.internal:9042',
        'spring.neo4j.uri=bolt://neo4j:neo4jpassvalue@graph.internal:7687',
        'partner.url=https://api.partner.example/v1?api_key=AbCdEf123456',
        'hook.path=/hooks/T0A1B2C3/B9Z8Y7X6',
        'stripe.sk=sk_live_51HxYzAbCdEfGh',
        'webhook.channel=whsec_Ab12Cd34Ef56Gh78',
        '',
      ].join('\n'),
      'src/main/java/com/shop/web/C.java': 'package com.shop.web;\nimport org.springframework.web.bind.annotation.*;\n@RestController\npublic class C {\n  @PostMapping("${hook.path}") void hook() {}\n  @PostMapping("/stripe/whsec_Ab12Cd34Ef56Gh78") void stripe() {}\n}\n',
      'src/main/java/com/shop/web/K.java': `package com.shop.web;\n${KAFKA}import org.springframework.kafka.annotation.KafkaListener;\n@Service\npublic class K {\n  private KafkaTemplate<String, String> k;\n  @Value("\${stripe.sk}") private String sk;\n  @KafkaListener(topics = "\${webhook.channel}") void b(String m) {}\n  void go() { k.send(sk, "x"); }\n}\n`,
      'src/main/java/com/shop/web/P.java': 'package com.shop.web;\nimport org.springframework.cloud.openfeign.FeignClient;\n@FeignClient(name = "partner", url = "${partner.url}")\npublic interface P {}\n',
    });
    const text = snapshotText(snapshot);
    expect(text).not.toMatch(/Hunter2xx|p4ssw0rd|redispass|changeme|secretpw|neo4jpass|AbCdEf123456|api_key|sk_live|whsec|T0A1B2C3|B9Z8Y7X6|databaseName|user=sa/);
    expect(lines(snapshot, (line) => line.startsWith('F client'))).toEqual(['F client "partner" found/resolved in=web {"host":"api.partner.example","port":443,"via":"feign"} why="Its address is set by partner.url in the default configuration."']);
    expect(lines(snapshot, (line) => line.startsWith('F channel') || line.startsWith('F producer') || (line.startsWith('F entry-point') && line.includes('unresolved')))).toEqual([
      'F channel "stripe.sk" found/unresolved in=shop {"via":"kafka"} why="Named by stripe.sk, which is set, but its value is not kept."',
      'F channel "webhook.channel" found/unresolved in=shop {"via":"kafka"} why="Named by webhook.channel, which is set, but its value is not kept."',
      'F entry-point "hook.path" found/unresolved in=C why="Its path is set by hook.path, which is set, but its value is not kept."',
      'F producer "K.go" found/resolved in=web {"via":"kafka"}',
    ]);
    expect(parseSnapshot(JSON.parse(text)).ok).toBe(true);
  });
});

describe('credential keys: a value set under one never reaches a snapshot', () => {
  it('keeps no value set under a key made of a credential\u2019s words, and names its channel by the key', async () => {
    const keys = ['spring.datasource.password', 'app.api-key', 'app.secret-name', 'my.pass.value', 'app.passphrase', 'app.pwd', 'app.client-secret', 'app.token', 'app.access-token', 'app.apikey', 'app.credential', 'app.auth', 'app.signing-key', 'app.private', 'app.webhook', 'app.dsn', 'app.license', 'app.sas', 'app.cookie', 'app.salt', 'app.otp', 'app.pin', 'app.seed', 'app.hmac', 'app.connection-string', 'app.jwt', 'app.bearer', 'app.mot-de-passe', 'app.kennwort', 'app.passwort', 'app.contrasena', 'app.encryption', 'app.cipher', 'app.session', 'app.ssn'];
    const snapshot = await read({
      ...listening(...keys, 'app.topic'),
      'src/main/resources/application.properties': ['spring.application.name=shop', 'spring.kafka.bootstrap-servers=kafka.example.com:9092', ...keys.map((key, index) => `${key}=valuezq${index}x`), 'app.topic=orders-placed', ''].join('\n'),
    });
    const text = snapshotText(snapshot);
    for (const [index, key] of keys.entries()) expect(text.includes(`valuezq${index}x`), key).toBe(false);
    // An ordinary key beside them is read as it always was.
    expect(channels(snapshot).some((line) => line.startsWith('F channel "orders-placed" found/resolved'))).toBe(true);
    expect(channels(snapshot).filter((line) => line.includes('but its value is not kept'))).toHaveLength(keys.length);
  });
});

describe('paths: which files are a project\u2019s own main sources', () => {
  it('reads nothing of a project kept under a test folder, and gives it no unit', async () => {
    const snapshot = await read({
      ...APP,
      'src/test/resources/projects/demo/src/main/java/com/demo/DemoApp.java': APPLICATION('com.demo', 'DemoApp'),
      'src/test/resources/projects/demo/src/main/resources/application.properties': 'spring.application.name=demo-fixture\nspring.datasource.url=jdbc:postgresql://fixture-db:5432/x\n',
      'src/test/resources/projects/demo/pom.xml': '<project><artifactId>demo</artifactId><modules><module>inner</module></modules></project>',
      'src/test/resources/projects/demo/build.gradle': "dependencies { implementation 'org.springframework.boot:spring-boot-starter-data-jpa' }\n",
      'orders/src/integrationTest/java/com/shop/src/main/java/com/shop/It.java': APPLICATION('com.shop.it', 'It'),
      'samples/src/it/project/src/main/java/com/shop/Sample.java': APPLICATION('com.shop.sample', 'Sample'),
    });
    expect(lines(snapshot, (line) => line.startsWith('U'))).toEqual(['U src/main/java/com/shop/App.java scanned']);
    expect(lines(snapshot, (line) => line.startsWith('F'))).toEqual(['F application "App" found/resolved {"basePackage":"com.shop"} why="Named for its application class; no spring.application.name or build module names it."']);
    expect(snapshotText(snapshot)).not.toMatch(/demo|fixture|Sample|integrationTest/);
  });

  it('reads every Java file under a main source folder, whatever its packages are called', async () => {
    const service = (pkg: string, name: string): string => `package ${pkg};\nimport org.springframework.stereotype.Service;\n@Service\npublic class ${name} {}\n`;
    const files = {
      ...APP,
      // A hexagonal layout: `adapter.out` is a package, not a build's output.
      'src/main/java/com/shop/orders/adapter/out/OrdersPublisher.java': service('com.shop.orders.adapter.out', 'OrdersPublisher'),
      'src/main/java/com/shop/build/Builder.java': service('com.shop.build', 'Builder'),
      'src/main/java/com/shop/target/Targets.java': service('com.shop.target', 'Targets'),
      'src/main/java/com/shop/generated/Stubs.java': service('com.shop.generated', 'Stubs'),
      'src/main/java/com/shop/dist/Distribution.java': service('com.shop.dist', 'Distribution'),
      'src/main/java/module-info.java': 'open module com.shop {\n  requires spring.boot;\n  exports com.shop;\n}\n',
      // Under a folder a build makes, before the source folder: not the project's own.
      'build/generated/src/main/java/com/shop/gen/Generated.java': service('com.shop.gen', 'Generated'),
      'target/generated-sources/src/main/java/com/shop/gen/Mapped.java': service('com.shop.gen', 'Mapped'),
      'buildSrc/src/main/java/Convention.java': 'public class Convention {}\n',
    };
    const snapshot = await read(files);
    const mains = Object.keys(files).filter((path) => path.startsWith('src/main/java/')).sort();
    expect(lines(snapshot, (line) => line.startsWith('U'))).toEqual(mains.map((path) => `U ${path} scanned`));
    expect(springFacts(snapshot).filter((fact) => fact.kind === 'component').map((fact) => fact.name).sort()).toEqual(['Builder', 'Distribution', 'OrdersPublisher', 'Stubs', 'Targets']);
    // And what is chosen is every one of them: none is left without a unit.
    expect(springProvider.select(Object.keys(files)).sort()).toEqual(mains);
  });
});

describe('names inside a method: what a name is, is decided where it is used', () => {
  const publisher = (body: string, fields = ''): Record<string, string> => ({
    ...APP,
    'src/main/resources/application.properties': 'orders.topic=orders\n',
    'src/main/java/com/shop/events/Topics.java': 'package com.shop.events;\npublic final class Topics { public static final String ORDERS = "orders.constant"; }\n',
    'src/main/java/com/shop/events/P.java': `package com.shop.events;\nimport static com.shop.events.Topics.ORDERS;\n${KAFKA}@Service\npublic class P {\n  private static final String AUDIT = "audit";\n  private KafkaTemplate<String, Object> kafka;\n${fields}${body}}\n`,
  });
  const sent = async (body: string, fields = ''): Promise<string[]> => lines(await read(publisher(body, fields)), (line) => line.startsWith('F channel') || line.startsWith('F producer'));
  const COMPUTED = 'why="Its destination is worked out when it runs; it is not in the source as a name."';
  const VALUE = '  @Value("${orders.topic}") private String topic;\n';

  it.each([
    ['a parameter of the same name as a `@Value` field', '  void go(String topic, Object o) { kafka.send(topic, o); }\n', VALUE],
    ['a parameter of the same name as a constant', '  void go(String AUDIT, Object o) { kafka.send(AUDIT, o); }\n', ''],
    ['a parameter of the same name as a static import', '  void go(String ORDERS, Object o) { kafka.send(ORDERS, o); }\n', ''],
    ['a local of the same name as a `@Value` field', '  void go(Object o) { String topic = o.toString(); kafka.send(topic, o); }\n', VALUE],
    ['a `var` of the same name as a constant', '  void go(Object o) { var AUDIT = o.toString(); kafka.send(AUDIT, o); }\n', ''],
    ['a loop variable of the same name as a constant', '  void go(java.util.List<String> all) { for (String AUDIT : all) kafka.send(AUDIT, "x"); }\n', ''],
    ['a lambda parameter of the same name as a constant', '  void go(java.util.List<String> all) { all.forEach(AUDIT -> kafka.send(AUDIT, "x")); }\n', ''],
    ['a field that is not a constant, with a static import of the same name', '  void go(Object o) { kafka.send(ORDERS, o); }\n', '  private final String ORDERS = System.getenv("T");\n'],
    ['a field set in the constructor to something else than its parameter', '  P(@Value("${orders.topic}") String topic) { this.topic = topic.trim(); }\n  void go(Object o) { kafka.send(topic, o); }\n', '  private final String topic;\n'],
  ])('does not resolve %s', async (_name, body, fields) => {
    const out = await sent(body, fields);
    expect(out.filter((line) => line.startsWith('F channel'))).toEqual([]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatch(/^F producer "P\.go" found\/unresolved in=events \{"via":"kafka"\} why="Its destination is worked out /);
  });

  it('says a destination made in code from a setting is made in code, and names the setting', async () => {
    expect(await sent('  P(@Value("${orders.topic}") String topic) { this.topic = topic + ".dlq"; }\n  void go(Object o) { kafka.send(topic, o); }\n', '  private final String topic;\n')).toEqual(['F producer "P.go" found/unresolved in=events {"via":"kafka"} why="Its destination is worked out in code from the setting orders.topic."']);
  });

  it('resolves what the source does say: a field\u2019s own `@Value`, a constructor that assigns its parameter unchanged, a constant, a static import', async () => {
    const resolved = (name: string, why = ''): string => `F channel "${name}" found/resolved in=App {"via":"kafka"}${why}`;
    const BY_SETTING = ' why="Named by orders.topic in the default configuration."';
    expect(await sent('  void go(Object o) { kafka.send(topic, o); }\n', VALUE)).toContain(resolved('orders', BY_SETTING));
    expect(await sent('  P(@Value("${orders.topic}") String topic) { this.topic = topic; }\n  void go(Object o) { kafka.send(topic, o); }\n', '  private final String topic;\n')).toContain(resolved('orders', BY_SETTING));
    expect(await sent('  P(@Value("${orders.topic}") String name) { this.topic = name; }\n  void go(Object o) { kafka.send(this.topic, o); }\n', '  private final String topic;\n')).toContain(resolved('orders', BY_SETTING));
    expect(await sent('  void go(Object o) { kafka.send(AUDIT, o); }\n')).toContain(resolved('audit'));
    expect(await sent('  void go(Object o) { kafka.send(ORDERS, o); }\n')).toContain(resolved('orders.constant'));
    expect(await sent('  void go(@Value("${orders.topic}") String topic, Object o) { kafka.send(topic, o); }\n')).toContain(resolved('orders', BY_SETTING));
    expect((await sent('  void go(Object o) { kafka.send(missing, o); }\n'))[0]).toContain(COMPUTED);
  });

  it('reports no call inside a block whose condition is the literal false', async () => {
    expect(await sent('  void go(Object o) { if (false) { kafka.send("legacy.orders", o); } if (false) kafka.send("legacy.two", o); kafka.send("live.orders", o); }\n')).toEqual(['F channel "live.orders" found/resolved in=App {"via":"kafka"}', 'F producer "P.go" found/resolved in=events {"via":"kafka"}']);
  });
});

describe('injection: a dependency is resolved only when everything that could be it was read', () => {
  const component = (pkg: string, declaration: string, imports = ''): string => `package ${pkg};\nimport org.springframework.stereotype.Component;\nimport org.springframework.stereotype.Service;\n${imports}${declaration}\n`;
  const gateways = {
    ...APP,
    'src/main/resources/application.properties': 'x=y\n',
    'src/main/java/com/shop/pay/Gateway.java': 'package com.shop.pay;\npublic interface Gateway {}\n',
    'src/main/java/com/shop/pay/CashGateway.java': component('com.shop.pay', '@Component\npublic class CashGateway implements Gateway {}'),
    'src/main/java/com/shop/pay/Checkout.java': component('com.shop.pay', '@Service\npublic class Checkout { Checkout(Gateway gateway, CashGateway cash) {} }'),
  };
  const NOT_ALL = 'found/unresolved why="Not every file it could come from was read."';

  it('resolves it when every file in reach was read', async () => {
    // Asked for twice, as the interface and as the class: one dependency on one thing, said once.
    expect(depends(await read(gateways))).toEqual(['L Checkout -depends-> CashGateway inferred/resolved why="The only declared candidate in the files read for the type that is injected."']);
  });

  it.each([
    ['a file in reach is longer than is read', { 'src/main/java/com/shop/pay/CardGateway.java': `${component('com.shop.pay', '@Component\npublic class CardGateway implements Gateway {}')}${'// filler\n'.repeat(60_000)}` }],
    ['a file in reach is larger than a reader hands over', { 'src/main/java/com/shop/pay/CardGateway.java': `${component('com.shop.pay', '@Component\npublic class CardGateway implements Gateway {}')}${'// filler\n'.repeat(250_000)}` }],
    ['a file in reach stops making sense before its end', { 'src/main/java/com/shop/pay/CardGateway.java': component('com.shop.pay', 'class Before { void f() { g(; } }\n@Component\npublic class CardGateway implements Gateway {}') }],
    ['a Kotlin file sits in the same module', { 'src/main/kotlin/com/shop/pay/PayPalGateway.kt': '@Component class PayPalGateway : Gateway\n' }],
    ['a Groovy file sits in the same module', { 'src/main/groovy/com/shop/pay/Wire.groovy': '@Component class Wire implements Gateway {}\n' }],
  ])('withholds every resolution when %s', async (_name, more) => {
    const snapshot = await read({ ...gateways, ...more });
    expect(depends(snapshot)).toEqual([`L Checkout -depends-> ?CashGateway ${NOT_ALL}`, `L Checkout -depends-> ?Gateway ${NOT_ALL}`]);
  });

  it('is not held back by a file outside the application\u2019s reach', async () => {
    const snapshot = await read({ ...gateways, 'src/main/java/org/elsewhere/Broken.java': 'package org.elsewhere;\nclass Broken { void f() { g(; } }\n' });
    expect(depends(snapshot)).toEqual(['L Checkout -depends-> CashGateway inferred/resolved why="The only declared candidate in the files read for the type that is injected."']);
  });

  it('does not take a candidate whose type arguments are other than what is asked for', async () => {
    const handlers = {
      ...APP,
      'src/main/java/com/shop/h/Handler.java': 'package com.shop.h;\npublic interface Handler<T> { void handle(T t); }\n',
      'src/main/java/com/shop/h/CustomerHandler.java': component('com.shop.h', '@Component\npublic class CustomerHandler implements Handler<Customer> { public void handle(Customer c) {} }', 'import com.shop.Customer;\n'),
      'src/main/java/com/shop/h/OrderService.java': component('com.shop.h', '@Service\npublic class OrderService { OrderService(Handler<Order> handler) {} }', 'import com.shop.Order;\n'),
    };
    // The only handler declared is a handler of something else: it is not what is asked for.
    expect(depends(await read(handlers))).toEqual(['L OrderService -depends-> ?Handler found/unresolved why="Declared as injected; no declaration of it was recognised in the files read."']);
    const matching = { ...handlers, 'src/main/java/com/shop/h/OrderHandler.java': component('com.shop.h', '@Component\npublic class OrderHandler implements Handler<Order> { public void handle(Order o) {} }', 'import com.shop.Order;\n') };
    expect(depends(await read(matching))).toEqual(['L OrderService -depends-> OrderHandler inferred/resolved why="The only declared candidate in the files read for the type that is injected."']);
    // Through a type of its own in between, or with arguments that have arguments, they cannot be compared: nothing is resolved.
    const indirect = { ...handlers, 'src/main/java/com/shop/h/Base.java': 'package com.shop.h;\npublic abstract class Base<E> implements Handler<E> {}\n', 'src/main/java/com/shop/h/LateHandler.java': component('com.shop.h', '@Component\npublic class LateHandler extends Base<Order> { public void handle(Order o) {} }', 'import com.shop.Order;\n') };
    expect(depends(await read(indirect))).toEqual(['L OrderService -depends-> ?Handler found/unresolved why="Its type arguments could not be compared with what is declared."']);
    // Asked for with no arguments, every handler is a candidate, as before.
    const raw = { ...handlers, 'src/main/java/com/shop/h/OrderService.java': component('com.shop.h', '@Service\npublic class OrderService { OrderService(Handler handler) {} }') };
    expect(depends(await read(raw))).toEqual(['L OrderService -depends-> CustomerHandler inferred/resolved why="The only declared candidate in the files read for the type that is injected."']);
  });

  it('knows a repository through the interfaces between it and Spring Data, and never names a type variable as what it holds', async () => {
    const snapshot = await read({
      ...APP,
      'src/main/java/com/shop/data/BaseRepository.java': 'package com.shop.data;\nimport org.springframework.data.jpa.repository.JpaRepository;\nimport org.springframework.data.repository.NoRepositoryBean;\n@NoRepositoryBean\npublic interface BaseRepository<T> extends JpaRepository<T, Long> {}\n',
      'src/main/java/com/shop/data/OrderRepository.java': 'package com.shop.data;\npublic interface OrderRepository extends BaseRepository<Order> {}\n',
      'src/main/java/com/shop/data/GenericRepository.java': 'package com.shop.data;\nimport org.springframework.data.repository.CrudRepository;\npublic interface GenericRepository<E, K> extends CrudRepository<E, K> {}\n',
      'src/main/java/com/shop/data/OrderService.java': component('com.shop.data', '@Service\npublic class OrderService { OrderService(OrderRepository orders) {} }'),
    });
    expect(lines(snapshot, (line) => line.startsWith('F component') || line.includes('-depends->'))).toEqual([
      'F component "GenericRepository" found/resolved in=data {"stereotype":"repository"}',
      'F component "OrderRepository" found/resolved in=data {"stereotype":"repository"}',
      'F component "OrderService" found/resolved in=data {"stereotype":"service"}',
      'L OrderService -depends-> OrderRepository found/resolved',
    ]);
  });

  it('does not say nothing declares a type when it only did not recognise a declaration', async () => {
    const snapshot = await read({
      'src/main/java/com/shop/App.java': 'package com.shop;\nimport org.springframework.boot.autoconfigure.SpringBootApplication;\nimport org.springframework.boot.context.properties.EnableConfigurationProperties;\nimport org.springframework.context.annotation.Import;\n@SpringBootApplication\n@EnableConfigurationProperties(ShopProperties.class)\n@Import(Clock.class)\npublic class App {}\n',
      'src/main/java/com/shop/ShopProperties.java': 'package com.shop;\nimport org.springframework.boot.context.properties.ConfigurationProperties;\n@ConfigurationProperties("shop")\npublic record ShopProperties(String currency) {}\n',
      'src/main/java/com/shop/Clock.java': 'package com.shop;\npublic class Clock {}\n',
      'src/main/java/com/shop/pricing/Pricing.java': component('com.shop.pricing', '@Service\npublic class Pricing { Pricing(ShopProperties props, Clock clock) {} }', 'import com.shop.ShopProperties;\nimport com.shop.Clock;\n'),
    });
    const WHY = 'found/unresolved why="Declared as injected; no declaration of it was recognised in the files read."';
    expect(depends(snapshot)).toEqual([`L Pricing -depends-> ?Clock ${WHY}`, `L Pricing -depends-> ?ShopProperties ${WHY}`]);
  });

  it('says more than one fits when two are primary, and never takes an abstract class for a candidate', async () => {
    const snapshot = await read({
      ...APP,
      'src/main/java/com/shop/p/Gateway.java': 'package com.shop.p;\npublic interface Gateway {}\n',
      'src/main/java/com/shop/p/Card.java': component('com.shop.p', '@Primary @Component\npublic class Card implements Gateway {}', 'import org.springframework.context.annotation.Primary;\n'),
      'src/main/java/com/shop/p/Cash.java': component('com.shop.p', '@Primary @Component("gateway")\npublic class Cash implements Gateway {}', 'import org.springframework.context.annotation.Primary;\n'),
      'src/main/java/com/shop/p/Checkout.java': component('com.shop.p', '@Service\npublic class Checkout { Checkout(Gateway gateway) {} }'),
      'src/main/java/com/shop/q/Notifier.java': 'package com.shop.q;\npublic interface Notifier {}\n',
      'src/main/java/com/shop/q/BaseNotifier.java': component('com.shop.q', '@Component\npublic abstract class BaseNotifier implements Notifier {}'),
      'src/main/java/com/shop/q/Shipping.java': component('com.shop.q', '@Service\npublic class Shipping { Shipping(Notifier notifier) {} }'),
    });
    const AMBIGUOUS = 'inferred/ambiguous why="One of 2 declared candidates for the type that is injected; nothing read decides between them."';
    expect(depends(snapshot)).toEqual([
      `L Checkout -depends-> Card ${AMBIGUOUS}`,
      `L Checkout -depends-> Cash ${AMBIGUOUS}`,
      'L Shipping -depends-> ?Notifier found/unresolved why="Declared as injected; no declaration of it was recognised in the files read."',
    ]);
    expect(springFacts(snapshot).some((fact) => fact.name === 'BaseNotifier')).toBe(false);
  });
});

describe('brokers: a channel is one thing only where the source says it is', () => {
  it('does not take an exchange for a queue of the same name', async () => {
    const snapshot = await read({
      ...APP,
      'src/main/java/com/shop/events/P.java': 'package com.shop.events;\nimport org.springframework.amqp.rabbit.core.RabbitTemplate;\nimport org.springframework.amqp.rabbit.annotation.*;\nimport org.springframework.stereotype.Service;\n@Service\npublic class P {\n  private final RabbitTemplate rabbit;\n  P(RabbitTemplate rabbit) { this.rabbit = rabbit; }\n  void placed(Object e) { rabbit.convertAndSend("orders", "orders.placed", e); }\n  void direct(Object e) { rabbit.convertAndSend("orders", e); }\n  @RabbitListener(queues = "orders") void on(Object e) {}\n  @RabbitListener(bindings = @QueueBinding(value = @Queue("orders.audit"), exchange = @Exchange("orders"))) void audit(Object e) {}\n}\n',
    });
    expect(lines(snapshot, (line) => line.startsWith('F channel') || line.startsWith('F consumer') || (line.startsWith('L P.') && !line.includes('depends')))).toEqual([
      // Two things called `orders`: an exchange that is published to, and a queue that is consumed from and sent to.
      'F channel "orders" found/resolved in=App {"exchange":true,"via":"rabbit"}',
      'F channel "orders" found/resolved in=App {"via":"rabbit"}',
      // A binding is not read: the listener is said to be declared in a way this reader does not read.
      'F consumer "P.audit" found/unresolved in=events {"via":"rabbit"} why="Its destination is declared in a way this reader does not read."',
      'F consumer "P.on" found/resolved in=events {"via":"rabbit"}',
      'L P.direct -publishes-> orders found/resolved',
      'L P.on -consumes-> orders found/resolved',
      'L P.placed -publishes-> orders found/resolved',
    ]);
    const queue = springFacts(snapshot).find((fact) => fact.kind === 'channel' && fact.attrs?.exchange === undefined)!;
    const exchange = springFacts(snapshot).find((fact) => fact.kind === 'channel' && fact.attrs?.exchange === true)!;
    const to = (from: string): string => String(snapshot.links.find((link) => link.from === springFacts(snapshot).find((fact) => fact.name === from)!.id)!.to);
    expect([to('P.placed'), to('P.direct'), to('P.on')]).toEqual([exchange.id, queue.id, queue.id]);
  });

  const two = (orders: string, billing: string): Record<string, string> => ({
    'settings.gradle': "include 'orders', 'billing'\n",
    'orders/build.gradle': '',
    'billing/build.gradle': '',
    'orders/src/main/java/com/shop/orders/OrdersApp.java': APPLICATION('com.shop.orders', 'OrdersApp'),
    'orders/src/main/resources/application.yml': orders,
    'orders/src/main/java/com/shop/orders/outbound/Out.java': 'package com.shop.orders.outbound;\nimport org.springframework.kafka.core.KafkaTemplate;\nimport org.springframework.stereotype.Service;\n@Service\npublic class Out { private KafkaTemplate<String, String> k; void go() { k.send("events", "x"); } }\n',
    'billing/src/main/java/com/shop/billing/BillingApp.java': APPLICATION('com.shop.billing', 'BillingApp'),
    'billing/src/main/resources/application.yml': billing,
    'billing/src/main/java/com/shop/billing/in/In.java': `package com.shop.billing.in;\n${LISTENER_IMPORTS}@Component\npublic class In { @KafkaListener(topics = "events") void on(String m) {} }\n`,
  });
  const kafka = (servers: string): string => `spring:\n  kafka:\n    bootstrap-servers: ${servers}\n`;

  it('joins a topic across two applications only when both are set against the same brokers', async () => {
    const same = await read(two(kafka('kafka-1.internal:9092,kafka-2.internal:9092'), kafka('kafka-2.internal:9092, kafka-1.internal:9092')));
    expect(channels(same)).toEqual(['F channel "events" found/resolved {"broker":"kafka-1.internal","via":"kafka"}']);
    expect(lines(same, (line) => line.startsWith('L') && line.includes('events'))).toHaveLength(4);
  });

  it.each([
    ['they are set against different brokers', kafka('kafka-eu.internal:9092'), kafka('kafka-us.internal:9092')],
    ['one of them does not say', kafka('kafka-eu.internal:9092'), 'other: x\n'],
    ['neither says', 'other: x\n', 'other: x\n'],
    ['one says only for a profile', kafka('kafka-eu.internal:9092'), `${kafka('kafka-eu.internal:9092')}---\nspring:\n  config:\n    activate:\n      on-profile: prod\n  kafka:\n    bootstrap-servers: kafka-prod.internal:9092\n`],
    ['one names a setting the files do not set', kafka('kafka-eu.internal:9092'), kafka('${KAFKA_BROKERS}')],
  ])('keeps two channels, each within its application, when %s', async (_name, orders, billing) => {
    const snapshot = await read(two(orders, billing));
    const found = channels(snapshot);
    expect(found).toHaveLength(2);
    expect(found.map((line) => line.match(/in=(\w+)/)?.[1]).sort()).toEqual(['billing', 'orders']);
    // Each application's own producer or consumer, and nothing of the other's.
    const byId = new Map(snapshot.facts.map((fact) => [fact.id, fact]));
    for (const link of snapshot.links.filter((entry) => typeof entry.to === 'string' && byId.get(entry.to as string)?.kind === 'channel')) {
      const channel = byId.get(link.to as string)!;
      const from = byId.get(link.from)!;
      const application = from.kind === 'application' ? from.id : byId.get(byId.get(from.within!)!.within!)!.id;
      expect(channel.within).toBe(application);
    }
  });
});

describe('build files: only what the application itself is built with', () => {
  it('takes a Gradle dependency only from a main configuration', async () => {
    const snapshot = await read({
      'settings.gradle': "rootProject.name = 'shop'\ninclude 'orders', 'testing', 'domain', 'fixtures'\n",
      'orders/build.gradle': [
        'dependencies {',
        "  implementation 'org.springframework.boot:spring-boot-starter-web'",
        "  implementation project(':domain')",
        "  testImplementation 'org.springframework.boot:spring-boot-starter-data-redis'",
        "  testImplementation project(':testing')",
        "  testFixturesApi project(':fixtures')",
        "  integrationTestImplementation('org.springframework.boot:spring-boot-starter-data-mongodb')",
        '  runtimeOnly(',
        "    'org.springframework.boot:spring-boot-starter-data-cassandra'",
        '  )',
        '}',
        "configurations.all { exclude group: 'org.springframework.boot', module: 'spring-boot-starter-jdbc' }",
        '',
      ].join('\n'),
      'testing/build.gradle': '',
      'domain/build.gradle': '',
      'fixtures/build.gradle': '',
      'orders/src/main/java/com/shop/App.java': APPLICATION(),
      'domain/src/main/java/com/shop/domain/Pricing.java': 'package com.shop.domain;\nimport org.springframework.stereotype.Component;\n@Component\npublic class Pricing {}\n',
      'testing/src/main/java/com/shop/fakes/FakePayments.java': 'package com.shop.fakes;\nimport org.springframework.stereotype.Component;\n@Component\npublic class FakePayments {}\n',
      'fixtures/src/main/java/com/shop/fixtures/Samples.java': 'package com.shop.fixtures;\nimport org.springframework.stereotype.Component;\n@Component\npublic class Samples {}\n',
    });
    expect(lines(snapshot, (line) => line.startsWith('F store') || line.startsWith('F component'))).toEqual([
      'F component "Pricing" found/resolved in=domain {"stereotype":"component"}',
      'F store "spring.cassandra.contact-points" inferred/unresolved {"technology":"Cassandra"} why="Declared by the dependency spring-boot-starter-data-cassandra of its build; its default configuration sets no address."',
    ]);
  });

  it('takes a Maven dependency only when it is there when the application runs', async () => {
    const dependency = (artifact: string, more = ''): string => `<dependency><groupId>g</groupId><artifactId>${artifact}</artifactId>${more}</dependency>`;
    const snapshot = await read({
      'pom.xml': `<project><artifactId>shop</artifactId><dependencies>${[
        dependency('spring-boot-starter-data-jpa'),
        dependency('spring-boot-starter-data-redis', '<scope>test</scope>'),
        dependency('spring-boot-starter-data-mongodb', '<scope>provided</scope>'),
        dependency('spring-boot-starter-data-cassandra', '<optional>true</optional>'),
        dependency('spring-boot-starter-data-elasticsearch', '<scope>${scope}</scope>'),
        dependency('spring-boot-starter-data-neo4j', '<scope>runtime</scope><optional>false</optional>'),
      ].join('')}</dependencies></project>`,
      ...APP,
    });
    expect(lines(snapshot, (line) => line.startsWith('F store')).map((line) => line.match(/"technology":"(\w+)"/)?.[1] ?? line.match(/^F store "([^"]+)"/)![1])).toEqual(['spring.datasource.url', 'Neo4j']);
  });
});

describe('limits inside one file', () => {
  it('finds a send that follows two hundred calls of other things', async () => {
    const puts = '    handlers.put("a", null);\n    handlers.delete("a");\n'.repeat(200);
    const snapshot = await read({
      ...APP,
      'src/main/java/com/shop/o/Registry.java': `package com.shop.o;\nimport java.util.Map;\nimport org.springframework.kafka.core.KafkaTemplate;\nimport org.springframework.stereotype.Component;\n@Component\npublic class Registry {\n  private KafkaTemplate<String, String> kafka;\n  private Map<String, Object> handlers;\n  void init() {\n${puts}    kafka.send("orders.registered", "x");\n  }\n}\n`,
    });
    expect(lines(snapshot, (line) => line.startsWith('F channel') || line.startsWith('U'))).toEqual(['F channel "orders.registered" found/resolved in=App {"via":"kafka"}', 'U src/main/java/com/shop/App.java scanned', 'U src/main/java/com/shop/o/Registry.java scanned']);
  });

  it('says a file reached a limit of the reader, and does not say it was read to its end', async () => {
    const sends = '    kafka.send("orders.registered", "x");\n'.repeat(12_000);
    const many = await read({ ...APP, 'src/main/java/com/shop/o/Many.java': `package com.shop.o;\nimport org.springframework.kafka.core.KafkaTemplate;\nimport org.springframework.stereotype.Component;\n@Component\npublic class Many {\n  private KafkaTemplate<String, String> kafka;\n  void init() {\n${sends}  }\n}\n` });
    expect(lines(many, (line) => line.startsWith('U') && line.includes('Many'))).toEqual(['U src/main/java/com/shop/o/Many.java unresolved "A limit of this reader was reached at line 10008; not all of it was read."']);
    const mappings = Array.from({ length: 70 }, (_unused, index) => `"/p${index}"`).join(', ');
    const wide = await read({ ...APP, 'src/main/java/com/shop/o/Wide.java': `package com.shop.o;\nimport org.springframework.web.bind.annotation.*;\n@RestController\npublic class Wide {\n  @GetMapping({${mappings}})\n  void all() {}\n}\n` });
    expect(lines(wide, (line) => line.startsWith('U') && line.includes('Wide'))).toEqual(['U src/main/java/com/shop/o/Wide.java unresolved "A limit of this reader was reached at line 5; not all of it was read."']);
  });
});

describe('unicode escapes are translated before anything is read', () => {
  it('reads an escaped comment as a comment, and an escaped annotation as an annotation', async () => {
    // `\u002f\u002a` is `/*`: everything to `\u002a\u002f` is a comment, as a compiler reads it.
    const hidden = await read({
      'src/main/java/com/shop/fake/Fake.java': 'package com.shop.fake;\nimport org.springframework.boot.autoconfigure.SpringBootApplication;\nimport org.springframework.web.bind.annotation.*;\n\\u002f\\u002a old code ;\n@SpringBootApplication\nclass Fake {}\n@RestController\nclass Admin { @DeleteMapping("/admin/everything") void wipe() {} }\n\\u002a\\u002f\nclass Real {}\n',
    });
    expect(lines(hidden, (line) => line.startsWith('F'))).toEqual([]);
    expect(lines(hidden, (line) => line.startsWith('U'))).toEqual(['U src/main/java/com/shop/fake/Fake.java scanned']);
    // And the other way round: an application declared through escapes is one, on the line it is written on.
    const shown = await read({ 'src/main/java/com/shop/App.java': 'package com.shop;\nimport org.springframework.boot.autoconfigure.SpringBootApplication;\n// a comment that ends here \\u000a @SpringBootApplication\npublic class \\u0041pp {}\n' });
    expect(lines(shown, (line) => line.startsWith('F'))).toEqual(['F application "App" found/resolved {"basePackage":"com.shop"} why="Named for its application class; no spring.application.name or build module names it."']);
    expect(springFacts(shown)[0]!.refs).toEqual([{ path: 'src/main/java/com/shop/App.java', line: 4, symbol: 'App' }]);
  });

  it('holds to the rule for backslashes before an escape, and to work in proportion to the text', () => {
    // An even number of backslashes before it: the escape is one. An odd number: it is a backslash and a `u`.
    const file = readJava('class T {\n  String a = "\\u0041";\n  String b = "\\\\u0041";\n  String c = "\\\\\\u0041";\n  String d = "\\uuuu0041";\n  String e = "x\\u0022 + "y";\n}\n');
    expect(file.types[0]!.fields.map((field) => (field.value?.is === 'string' ? field.value.value : field.value?.is))).toEqual(['A', '\\u0041', '\\A', 'A', 'concat']);
    expect(file.types[0]!.fields.map((field) => field.line)).toEqual([2, 3, 4, 5, 6]);
    for (const make of [(n: number) => `class T { String s = "${'\\u0041'.repeat(n / 6)}"; }`, (n: number) => `class T { ${'\\u002f\\u002a x \\u002a\\u002f '.repeat(n / 28)} }`, (n: number) => `class T { String s = "${'\\'.repeat(n)}u0041"; }`, (n: number) => `class T { // ${'\\u000a // '.repeat(n / 10)}\n}`]) {
      const small = make(30_000);
      const large = make(120_000);
      const once = readJava(small).work;
      const four = readJava(large).work;
      expect(once / small.length).toBeLessThan(14);
      expect(four).toBeLessThan(once * 4.6 + 2_000);
    }
  });
});

/**
 * Work across files, counted: what the reader charges the run for is the steps it took. Four times
 * the project is about four times the work, whatever the project is made of, and what it writes is
 * bounded the same way.
 */
describe('work across files in proportion to what is read', () => {
  const measured = async (files: Record<string, string>): Promise<{ charged: number; facts: number; links: number; snapshot: Snapshot }> => {
    let charged = 0;
    const counting: Provider = { ...springProvider, discover: (context) => springProvider.discover({ ...context, charge: (units) => ((charged += units), context.charge(units)) }) };
    const snapshot = await run(memoryReader(files), [counting], { budget: 10_000_000 });
    return { charged, facts: snapshot.facts.length, links: snapshot.links.length, snapshot };
  };
  const BUS = 'import org.springframework.context.ApplicationEventPublisher;\nimport org.springframework.context.event.EventListener;\nimport org.springframework.stereotype.Component;\n';
  const cases: [string, (n: number) => Record<string, string>][] = [
    [
      'many listeners and many publishers of one event',
      (n) => {
        const files: Record<string, string> = { ...APP, 'src/main/java/com/shop/o/Placed.java': 'package com.shop.o;\npublic class Placed {}\n' };
        for (let file = 0; file < n / 50; file += 1) {
          let body = '';
          for (let index = 0; index < 50; index += 1) body += `  @EventListener void on${index}(Placed e) {}\n  void pub${index}() { events.publishEvent(new Placed()); }\n`;
          files[`src/main/java/com/shop/o/Bus${file}.java`] = `package com.shop.o;\n${BUS}@Component\npublic class Bus${file} {\n  private ApplicationEventPublisher events;\n${body}}\n`;
        }
        return files;
      },
    ],
    [
      'many applications in one package',
      (n) => {
        let all = 'package com.shop;\nimport org.springframework.boot.autoconfigure.SpringBootApplication;\nimport org.springframework.stereotype.Service;\n';
        for (let index = 0; index < n; index += 1) all += `@SpringBootApplication class A${index} {}\n@Service class S${index} {}\n`;
        return { 'src/main/java/com/shop/All.java': all };
      },
    ],
    [
      'one name declared in many files',
      (n) => {
        const files: Record<string, string> = { ...APP };
        let block = 'package com.shop.x;\nimport org.springframework.stereotype.Service;\n';
        for (let index = 0; index < 25; index += 1) block += `@Service class A {}\n@Service class B${index} { B${index}(A a) {} }\n`;
        for (let file = 0; file < n / 25; file += 1) files[`src/main/java/com/shop/x/F${file}.java`] = block;
        return files;
      },
    ],
    [
      'many calls in a class of many constructors',
      (n) => {
        let body = '  private KafkaTemplate<String, String> k;\n';
        for (let index = 0; index < n; index += 1) body += `  C(int a${index}, int b, int c, int d) {}\n`;
        for (let method = 0; method < n / 10; method += 1) body += `  void go${method}() { ${'k.send(t, x);'.repeat(10)} }\n`;
        return { ...APP, 'src/main/java/com/shop/o/C.java': `package com.shop.o;\nimport org.springframework.kafka.core.KafkaTemplate;\nimport org.springframework.stereotype.Component;\n@Component\npublic class C {\n${body}}\n` };
      },
    ],
    [
      'many applications that each name the same channels',
      (n) => {
        const files: Record<string, string> = { 'settings.gradle': `include ${Array.from({ length: n / 10 }, (_unused, index) => `'m${index}'`).join(', ')}\n` };
        for (let index = 0; index < n / 10; index += 1) {
          files[`m${index}/build.gradle`] = '';
          files[`m${index}/src/main/java/com/shop/m${index}/App${index}.java`] = APPLICATION(`com.shop.m${index}`, `App${index}`);
          files[`m${index}/src/main/java/com/shop/m${index}/in/L.java`] = `package com.shop.m${index}.in;\n${LISTENER_IMPORTS}@Component\npublic class L {\n${Array.from({ length: 10 }, (_unused, topic) => `  @KafkaListener(topics = "topic.${topic}") void on${topic}(String m) {}\n`).join('')}}\n`;
        }
        return files;
      },
    ],
  ];

  it.each(cases)('%s', async (_name, make) => {
    const once = await measured(make(250));
    const four = await measured(make(1000));
    expect(once.charged).toBeGreaterThan(0);
    expect(four.charged).toBeLessThan(once.charged * 4.6 + 200);
    expect(four.facts + four.links).toBeLessThan((once.facts + once.links) * 4.6 + 400);
    expect(parseSnapshot(JSON.parse(snapshotText(four.snapshot))).ok).toBe(true);
  }, 120_000);

  it('reads a bounded number of applications, and says so of the rest', async () => {
    let all = 'package com.shop;\nimport org.springframework.boot.autoconfigure.SpringBootApplication;\n';
    for (let index = 0; index < 100; index += 1) all += `@SpringBootApplication class A${String(index).padStart(3, '0')} {}\n`;
    const snapshot = await read({ 'src/main/java/com/shop/All.java': all });
    expect(springFacts(snapshot).filter((fact) => fact.kind === 'application')).toHaveLength(64);
    expect(lines(snapshot, (line) => line.startsWith('U'))).toEqual(['U src/main/java/com/shop/All.java unresolved "Only the first 64 applications were read."']);
  });

  it('links one listener to a bounded number of publishers', async () => {
    const snapshot = (await measured(cases[0]![1](500))).snapshot;
    const perListener = new Map<string, number>();
    for (const link of snapshot.links) if (link.kind === 'consumes') perListener.set(link.from, (perListener.get(link.from) ?? 0) + 1);
    expect(Math.max(...perListener.values())).toBeLessThanOrEqual(16);
  });

  it('stops at the budget in the middle of working things out, and says what it read was not the whole', async () => {
    const files = cases[0]![1](500);
    const whole = await read(files);
    const reads = Object.values(files).reduce((sum, text) => sum + 1 + Math.ceil(text.length / 4096), 0);
    // Enough to read every file, and not enough to work out what they hold.
    const snapshot = await read(files, { budget: reads });
    expect(snapshot.units.every((unit) => unit.state !== 'budget')).toBe(true);
    expect(snapshot.units.filter((unit) => unit.path.endsWith('.java')).every((unit) => unit.state === 'unresolved' && unit.reason === 'Not every Java file was read, so what its parts depend on is not settled.')).toBe(true);
    expect(whole.units.every((unit) => unit.state === 'scanned')).toBe(true);
    expect(springFacts(snapshot).length).toBeLessThan(springFacts(whole).length);
    expect(parseSnapshot(JSON.parse(snapshotText(snapshot))).ok).toBe(true);
    // The same when the run is stopped in the middle of working things out.
    const controller = new AbortController();
    let charges = 0;
    const stopping: Provider = { ...springProvider, discover: (context) => springProvider.discover({ ...context, charge: (units) => ((charges += 1) === 3 && controller.abort(), context.charge(units)) }) };
    const stopped = await run(memoryReader(files), [stopping], { signal: controller.signal });
    expect(springFacts(stopped).length).toBeLessThan(springFacts(whole).length);
    expect(stopped.units.some((unit) => unit.state === 'scanned' && unit.path.endsWith('.java'))).toBe(false);
  });
});

/**
 * What replaying merged pull requests of repositories this project did not write found: each read
 * as a change something that was none, or as nothing something that was there. Kept as the
 * reader's regression cases.
 */
describe('replayed over other people\u2019s repositories', () => {
  const applications = (snapshot: Snapshot): string[] => lines(snapshot, (line) => line.startsWith('F application'));
  const NAMED = 'why="Named by spring.application.name in its default configuration."';

  it('names an application by its bootstrap file when its own configuration sets no name, so moving the name between them reads as nothing', async () => {
    const inBootstrap = await read({ ...APP, 'src/main/resources/bootstrap.yml': 'spring:\n  application:\n    name: customers-service\n  cloud:\n    config:\n      uri: http://localhost:8888\n' });
    expect(applications(inBootstrap)).toEqual([`F application "customers-service" found/resolved {"basePackage":"com.shop"} ${NAMED}`]);
    // Its own configuration is what stands when both name it.
    const both = await read({ ...APP, 'src/main/resources/bootstrap.yml': 'spring.application.name: from-bootstrap\n', 'src/main/resources/application.yml': 'spring.application.name: from-application\n' });
    expect(applications(both)).toEqual([`F application "from-application" found/resolved {"basePackage":"com.shop"} ${NAMED}`]);
    // Nothing else in a bootstrap file is taken for the application's configuration.
    const listening = await read({
      ...APP,
      'src/main/java/com/shop/events/L.java': `package com.shop.events;\n${LISTENER_IMPORTS}@Component\npublic class L {\n  @KafkaListener(topics = "\${orders.topic}") void on(String m) {}\n}\n`,
      'src/main/resources/bootstrap.properties': 'orders.topic=from-bootstrap\n',
    });
    expect(channels(listening)).toEqual(['F channel "orders.topic" found/unresolved in=App {"via":"kafka"} why="Named by orders.topic, which is not set in the files read."']);
    // The name moves from one file to the other, as it does when Spring Cloud's bootstrap is retired: the application reads the same.
    const moved = await read({ ...APP, 'src/main/resources/application.yml': 'spring:\n  application:\n    name: customers-service\n  config:\n    import: optional:configserver:http://localhost:8888/\n' });
    const name = (snapshot: Snapshot): string => snapshot.facts.find((fact) => fact.kind === 'application')!.name;
    expect(name(moved)).toBe(name(inBootstrap));
  });

  it('takes a class that switches auto-configuration on and starts itself for an application, and a shared configuration written the same way for none', async () => {
    const legacy = (name: string, main: boolean): string =>
      `package com.shop;\nimport org.springframework.boot.SpringApplication;\nimport org.springframework.boot.autoconfigure.EnableAutoConfiguration;\nimport org.springframework.context.annotation.ComponentScan;\nimport org.springframework.context.annotation.Configuration;\n@EnableAutoConfiguration\n@Configuration\n@ComponentScan\npublic class ${name} {\n${main ? `  public static void main(String[] args) { SpringApplication.run(${name}.class, args); }\n` : ''}}\n`;
    const snapshot = await read({ 'src/main/java/com/shop/ConfigService.java': legacy('ConfigService', true), 'src/main/java/com/shop/SharedConfig.java': legacy('SharedConfig', false) });
    expect(applications(snapshot)).toEqual(['F application "ConfigService" found/resolved {"basePackage":"com.shop"} why="Named for its application class; no spring.application.name or build module names it."']);
  });

  it('reads a Feign client declared under the name it had before Spring Cloud OpenFeign, so an upgrade across it is not a new client', async () => {
    const client = (pkg: string): Record<string, string> => ({
      ...APP,
      'src/main/java/com/shop/client/RatesClient.java': `package com.shop.client;\nimport ${pkg}.FeignClient;\n@FeignClient(name = "rates-service")\npublic interface RatesClient {}\n`,
    });
    const before = await read(client('org.springframework.cloud.netflix.feign'));
    const after = await read(client('org.springframework.cloud.openfeign'));
    const clients = (snapshot: Snapshot): string[] => lines(snapshot, (line) => line.startsWith('F client'));
    expect(clients(before)).toHaveLength(1);
    expect(clients(before)).toEqual(clients(after));
    const comparison = compareSnapshots(before, after);
    expect([comparison.counts.facts.new, comparison.counts.facts.gone]).toEqual([0, 0]);
  });

  it('reads a POM no further than where its tags stop balancing, and never says what it declares after that is gone', async () => {
    const pom = (version: string): string =>
      `<project>\n<parent>\n<artifactId>parent</artifactId>\n${version}\n</parent>\n<artifactId>vets</artifactId>\n<dependencies><dependency><artifactId>spring-boot-starter-data-jpa</artifactId></dependency></dependencies>\n</project>\n`;
    const whole = readPom(pom('<version>2.3.1</version>'))!;
    expect(whole.broken).toBeUndefined();
    expect(whole.dependencies.map((dependency) => dependency.value)).toEqual(['spring-boot-starter-data-jpa']);
    // A version tag that lost its `<`, as one pull request left it: every tag after it is one deeper than it is.
    const broken = readPom(pom('<version>2.3.2/version>'))!;
    expect(broken.broken).toBe(5);
    expect(broken.dependencies).toEqual([]);
    // A tag that closes nothing, a file that ends with one open, and tags that only look unbalanced.
    expect(readPom('<project></modules></project>')!.broken).toBe(1);
    expect(readPom('<project>\n<modules>\n')!.broken).toBe(3);
    expect(readPom('<?xml version="1.0"?>\n<m:project xmlns:m="x"><!-- </x> --><a/><b><![CDATA[</c>]]></b></m:project>')!.broken).toBeUndefined();

    const files = (version: string): Record<string, string> => ({ 'pom.xml': pom(version), ...APP });
    const before = await read(files('<version>2.3.1</version>'));
    const after = await run(memoryReader(files('<version>2.3.2/version>')), [springProvider], { previous: before });
    expect(stateOf(before, 'pom.xml', 'spring')).toBe('scanned');
    expect(stateOf(after, 'pom.xml', 'spring')).toBe('unresolved');
    expect(lines(before, (line) => line.startsWith('F store'))).toHaveLength(1);
    const comparison = compareSnapshots(before, after);
    // The store its build declared is not compared: nothing is said to be no longer found.
    expect(comparison.counts.facts.gone + comparison.counts.links.gone).toBe(0);
    expect(comparison.facts.find((item) => item.before?.kind === 'store')?.standing).toBe('inconclusive');
    // The application was named for the module that file declares. It is the same application, and what it is called now is not compared: never "renamed".
    const application = comparison.facts.find((item) => item.before?.kind === 'application')!;
    expect(application.before!.refs.map((ref) => ref.path)).toContain('pom.xml');
    expect(application.after).toBeDefined();
    expect(application.standing).toBe('inconclusive');
    expect(comparison.counts.facts.changed + comparison.counts.links.changed).toBe(0);
  });
});
