import { describe, expect, it } from 'vitest';
import { readGradleBuild, readGradleSettings, readPom, starterFamily } from '../../src/discovery/providers/spring/build';
import { configTable, isDefaultDocument, normalKey, readProperties, readYaml, resolvePlaceholders, secretKey, type ConfigSource } from '../../src/discovery/providers/spring/config';
import { readJava, type JavaFile, type JavaType, type Value } from '../../src/discovery/providers/spring/javaDeclarations';
import { IDENT, literal, STRING, tokenize, word } from '../../src/discovery/providers/spring/javaTokens';

const idents = (text: string): string[] => {
  const tokens = tokenize(text);
  return Array.from({ length: tokens.count }, (_unused, index) => index).filter((index) => tokens.kind[index] === IDENT).map((index) => word(tokens, index));
};
const typeOf = (file: JavaFile, name: string): JavaType => file.types.find((type) => type.name === name)!;
type Held = { documents: { settings: Map<string, { value?: string; line: number }> }[] };
/** The settings of one document whose value is kept, and the keys of those that are set and whose value is not. */
const settings = (file: Held, document = 0): Record<string, string> => Object.fromEntries([...file.documents[document]!.settings].flatMap(([key, setting]) => (setting.value === undefined ? [] : [[key, setting.value]])));
const unkept = (file: Held, document = 0): string[] => [...file.documents[document]!.settings].filter(([, setting]) => setting.value === undefined).map(([key]) => key).sort();

describe('Java as tokens', () => {
  it('takes nothing inside a comment, a string, a text block or a character for code', () => {
    const text = ['/* @Hidden class A {} */', '// @Hidden class B {}', 'String s = "@Hidden class C {}";', 'String t = """', '  @Hidden class D { " }', '  """;', "char c = '{'; char q = '\\'';", '@Seen class E {}'].join('\n');
    expect(idents(text)).toEqual(['String', 's', 'String', 't', 'char', 'c', 'char', 'q', 'Seen', 'class', 'E']);
    const tokens = tokenize(text);
    expect(tokens.broken).toBe(-1);
    expect(tokens.unterminated).toBe(false);
  });

  it('pairs brackets once, and says where they stop pairing', () => {
    const fine = tokenize('class A { void f(int[] a) { g(a[0]); } }');
    expect(fine.broken).toBe(-1);
    const open = fine.code.indexOf('{'.charCodeAt(0));
    expect(fine.pair[open]).toBe(fine.count - 1);
    expect(fine.pair[fine.count - 1]).toBe(open);
    // A closer that closes the wrong thing: nothing at or after it is paired.
    const wrong = tokenize('class A { void f() { g(; } }');
    expect(word(wrong, wrong.broken)).toBe('}');
    expect(wrong.pair[wrong.code.indexOf('{'.charCodeAt(0))]).toBe(-1);
    // Still open at the end: everything was paired that could be.
    const cut = tokenize('class A { void f() { }');
    expect(cut.broken).toBe(cut.count);
    expect(tokenize('class A { /* never ends').unterminated).toBe(true);
    expect(tokenize('class A { String s = """ never ends').unterminated).toBe(true);
  });

  it('counts lines through comments and text blocks, and reads a literal only when it is whole', () => {
    const tokens = tokenize('/*\n\n*/\nclass A {\n  String s = """\n    x\n    """;\n  String t = "a\\tb\\u0041";\n  String u = "never closed\n}');
    const at = (text: string): number => Array.from({ length: tokens.count }, (_unused, index) => index).find((index) => word(tokens, index) === text)!;
    expect(tokens.line[at('class')]).toBe(4);
    expect(tokens.line[at('t')]).toBe(8);
    const strings = Array.from({ length: tokens.count }, (_unused, index) => index).filter((index) => tokens.kind[index] === STRING);
    // A text block is not read as a value, a closed string is, and one that never closes is not.
    expect(strings.map((index) => literal(tokens, index))).toEqual([null, 'a\tbA', null]);
    expect(literal(tokenize(`"${'x'.repeat(500)}"`), 0)).toBeNull();
  });
});

describe('what a Java file declares', () => {
  const SOURCE = `
    package com.shop.orders;

    import java.util.List;
    import static com.shop.orders.Topics.CREATED;
    import com.shop.common.*;

    @Service("orders")
    @Tags({@Tag("a"), @Tag(value = "b", weight = 2)})
    public final class OrderService<T extends Comparable<T>> extends Base<T> implements Placing, java.io.Serializable {

        public static final String TOPIC = Topics.PREFIX + "created";
        private static final int LIMIT = 10 * 5;
        private final Map<String, List<Order>> byCustomer = new HashMap<>(), other;
        @Autowired @Qualifier("fast") private Clock clock;
        private final RestClient http = RestClient.builder().baseUrl("https://stock.internal").build();

        public OrderService(@Value("\${orders.topic}") String topic, final List<? extends Rule> rules, String... rest) {
        }

        @GetMapping(path = {"/a", Paths.B}, produces = MediaType.JSON, params = "x=1")
        public <R> List<R> list(@PathVariable("id") Long id) throws IOException, IllegalStateException {
            this.kafka.send(TOPIC, key, new OrderPlaced(id));
            events.publishEvent(new com.shop.OrderPlaced(id) { });
            return other.stream().map(x -> x.send("not a field call", 1)).toList();
        }

        abstract void nothing();

        static { System.out.println("an initializer"); }

        enum State { OPEN, CLOSED("c") { void f() {} }; private final String code = ""; State() {} State(String c) {} }

        record Line(String sku, @Min(1) int quantity) implements Priced { Line { } }

        @interface Marker { String[] value() default {}; Class<?> type() default Object.class; }

        interface Inner { String KEY = "inner.key"; default void f() {} }
    }
  `;
  const file = readJava(SOURCE);
  const service = typeOf(file, 'OrderService');

  it('reads the package, the imports and every type with what it extends', () => {
    expect(file.package).toBe('com.shop.orders');
    expect(file.imports).toEqual([
      { name: 'java.util.List', isStatic: false, wildcard: false },
      { name: 'com.shop.orders.Topics.CREATED', isStatic: true, wildcard: false },
      { name: 'com.shop.common', isStatic: false, wildcard: true },
    ]);
    expect(file.types.map((type) => [type.kind, type.qualified])).toEqual([
      ['class', 'OrderService'],
      ['enum', 'OrderService.State'],
      ['record', 'OrderService.Line'],
      ['annotation', 'OrderService.Marker'],
      ['interface', 'OrderService.Inner'],
    ]);
    expect(service.modifiers).toEqual(['public', 'final']);
    expect(service.supers).toEqual([{ name: 'Base', args: ['T'] }, { name: 'Placing', args: [] }, { name: 'java.io.Serializable', args: [] }]);
    expect(file.stoppedAt).toBeUndefined();
    expect(file.skipped).toEqual([]);
  });

  it('reads annotations and their arguments as far as they are strings, constants, classes and arrays', () => {
    const [named, tags] = service.annotations;
    expect(named).toMatchObject({ name: 'Service', line: 8 });
    expect(named!.args.get('value')).toEqual({ is: 'string', value: 'orders' });
    const items = (tags!.args.get('value') as Extract<Value, { is: 'array' }>).items;
    expect(items.map((item) => (item.is === 'annotation' ? [item.annotation.name, [...item.annotation.args.keys()]] : item.is))).toEqual([['Tag', ['value']], ['Tag', ['value', 'weight']]]);
    const mapping = service.methods.find((method) => method.name === 'list')!.annotations[0]!;
    expect(mapping.args.get('path')).toEqual({ is: 'array', items: [{ is: 'string', value: '/a' }, { is: 'name', name: 'Paths.B' }] });
    expect(mapping.args.get('produces')).toEqual({ is: 'name', name: 'MediaType.JSON' });
    expect(typeOf(file, 'Marker').methods.map((method) => method.name)).toEqual(['value', 'type']);
  });

  it('reads fields, and a constant only when it is text', () => {
    expect(service.fields.map((field) => [field.name, field.type.name, field.type.args, field.initialized])).toEqual([
      ['TOPIC', 'String', [], true],
      ['LIMIT', 'int', [], true],
      // A second name after an initializer is not read: the first is, and nothing is made up for the rest.
      ['byCustomer', 'Map', ['String', 'List'], true],
      ['clock', 'Clock', [], false],
      ['http', 'RestClient', [], true],
    ]);
    expect(service.fields[0]!.value).toEqual({ is: 'concat', parts: [{ is: 'name', name: 'Topics.PREFIX' }, { is: 'string', value: 'created' }] });
    // Arithmetic is not a value this reader reads.
    expect(service.fields[1]!.value).toEqual({ is: 'other' });
    expect(service.fields[3]!.annotations.map((annotation) => annotation.name)).toEqual(['Autowired', 'Qualifier']);
    expect(typeOf(file, 'Inner').fields[0]!.value).toEqual({ is: 'string', value: 'inner.key' });
    // A record's components are its fields; an enum's constants are not.
    expect(typeOf(file, 'Line').fields.map((field) => [field.name, field.type.name, field.annotations.map((annotation) => annotation.name)])).toEqual([['sku', 'String', []], ['quantity', 'int', ['Min']]]);
    expect(typeOf(file, 'State').fields.map((field) => field.name)).toEqual(['code']);
  });

  it('reads the signatures of constructors and methods, with the annotations on their parameters', () => {
    expect(service.methods.map((method) => [method.name, method.returns?.name, method.params.map((param) => `${param.type.name} ${param.name}`)])).toEqual([
      ['OrderService', undefined, ['String topic', 'List rules', 'String rest']],
      ['list', 'List', ['Long id']],
      ['nothing', 'void', []],
    ]);
    const [constructor, list] = service.methods;
    expect(constructor!.params[0]!.annotations[0]!.args.get('value')).toEqual({ is: 'string', value: '${orders.topic}' });
    expect(constructor!.params[1]!.type.args).toEqual(['Rule']);
    expect(list!.params[0]!.annotations[0]!.name).toBe('PathVariable');
    expect(typeOf(file, 'State').methods.map((method) => method.name)).toEqual(['State', 'State']);
  });

  it('finds the listed calls in a body by their shape, with what each is called on', () => {
    const list = service.methods.find((method) => method.name === 'list')!;
    expect(list.calls.map((call) => [call.root, call.chain, call.name, call.args.map((arg) => arg.is)])).toEqual([
      ['kafka', [], 'send', ['name', 'name', 'new']],
      ['events', [], 'publishEvent', ['new']],
      ['x', [], 'send', ['string', 'number']],
    ]);
    expect(list.calls[0]!.args[2]).toEqual({ is: 'new', name: 'OrderPlaced' });
    // And where a field is set as it is declared.
    expect(service.initializers.map((method) => [method.name, method.calls.map((call) => [call.root, call.chain, call.name, call.args])])).toEqual([['http', [['RestClient', ['builder'], 'baseUrl', [{ is: 'string', value: 'https://stock.internal' }]]]]]);
  });

  it('steps over one member it does not understand, says where, and reads the rest', () => {
    const odd = readJava(['package a;', '@Service class T {', '  inline value class V { }', '  @GetMapping("/x") String x() { return ""; }', '  int ??? weird;', '  void last() {}', '}'].join('\n'));
    expect(odd.types.map((type) => type.name)).toEqual(['T']);
    expect(odd.types[0]!.methods.map((method) => method.name)).toEqual(['x', 'last']);
    expect(odd.skipped).toEqual([3, 5]);
    expect(odd.stoppedAt).toBeUndefined();
    // A line of a newer Java at the top is stepped over the same way.
    const newer = readJava('package a;\nimport module java.base;\n@Service class T { }\n');
    expect(newer.types.map((type) => type.name)).toEqual(['T']);
    expect(newer.skipped).toEqual([2]);
  });

  it('stops where brackets stop pairing, and keeps what it read before', () => {
    const broken = readJava(['package a;', 'class T {', '  @GetMapping("/a") void a() { }', '  @GetMapping("/b") void b() { f(; }', '  @GetMapping("/c") void c() { }', '}'].join('\n'));
    expect(broken.types[0]!.methods.map((method) => method.name)).toEqual(['a', 'b']);
    expect(broken.stoppedAt).toBe(4);
    const cut = readJava('package a;\n@Service\nclass T {\n  void a() { }\n  void b() {\n');
    expect(cut.types[0]!.annotations.map((annotation) => annotation.name)).toEqual(['Service']);
    expect(cut.types[0]!.methods.map((method) => method.name)).toEqual(['a', 'b']);
    expect(cut.stoppedAt).toBe(5);
    expect(readJava('package a; class T { /* never ends').stoppedAt).toBe(1);
  });

  it('never throws, whatever it is given', () => {
    // A fixed sequence, so a failure is the same failure every time.
    let seed = 20261129;
    const next = (bound: number): number => (seed = (seed * 1103515245 + 12345) % 2147483648) % bound;
    const pieces = ['class', 'interface', 'enum', 'record', '@interface', '@', 'A', 'b', '(', ')', '{', '}', '[', ']', '<', '>', ',', ';', '=', '.', '"x"', '"""', "'", '/*', '*/', '//', '\n', 'extends', 'implements', 'new', 'send', 'default', 'static', 'final', '...', '+', '?', '\\', '1.5e3', 'package', 'import'];
    for (let round = 0; round < 400; round += 1) {
      const text = Array.from({ length: 5 + next(120) }, () => pieces[next(pieces.length)]!).join(next(3) === 0 ? '' : ' ');
      const read = readJava(text);
      expect(read.work, text).toBeLessThan(text.length * 12 + 200);
    }
    for (const text of ['', ' ', '@', '@@@', 'class', 'class {', '}', ')))', '@A(', 'record R(', 'enum E { A(', 'class A<', 'import', 'package ;', '@interface', 'class A extends', 'class A { int x = ; }']) expect(() => readJava(text)).not.toThrow();
  });
});

/**
 * Every reader here runs on text a file controls, in a worker that cannot stop a read once it has
 * begun. So each is held to work in proportion to the text: a count of steps, not a clock. Four
 * times the text is about four times the steps, and never more than a fixed number of steps a
 * character.
 */
describe('work in proportion to the text', () => {
  const SIZE = 30_000;
  const held = (work: (text: string) => number, make: (n: number) => string, perCharacter: number): void => {
    const small = make(SIZE);
    const large = make(SIZE * 4);
    const once = work(small);
    const four = work(large);
    expect(once / small.length).toBeLessThan(perCharacter);
    expect(four / large.length).toBeLessThan(perCharacter);
    expect(four).toBeLessThan(once * 4.6 + 2_000);
  };

  const java: [string, (n: number) => string][] = [
    ['nested parentheses', (n) => `class T { int f() { return ${'('.repeat(n / 2)}1${')'.repeat(n / 2)}; } }`],
    ['nested blocks', (n) => `class T { void f() ${'{'.repeat(n / 2)}${'}'.repeat(n / 2)} }`],
    ['nested array initializers', (n) => `class T { int[] a = ${'{'.repeat(n / 2)}${'}'.repeat(n / 2)}; }`],
    ['nested types', (n) => `${'class T {'.repeat(n / 10)}${'}'.repeat(n / 10)}`],
    ['nested annotations', (n) => `${'@A(@A('.repeat(n / 8)}1${'))'.repeat(n / 8)} class T {}`],
    ['an annotation of nested arrays', (n) => `@A(${'{'.repeat(n / 2)}${'}'.repeat(n / 2)}) class T {}`],
    ['nested generics', (n) => `class T { ${'List<'.repeat(n / 6)}String${'>'.repeat(n / 6)} x; }`],
    ['angle brackets that never close', (n) => `class T { Map${'<'.repeat(n)} x; }`],
    ['brackets that never close', (n) => `class T { void f() { ${'('.repeat(n)}`],
    ['closers with nothing to close', (n) => `class T { } ${')'.repeat(n)}`],
    ['an unterminated string', (n) => `class T { String s = "${'x'.repeat(n)}`],
    ['an unterminated comment', (n) => `class T { /* ${'@A '.repeat(n / 3)}`],
    ['an unterminated text block', (n) => `class T { String s = """${'\\"'.repeat(n / 2)}`],
    ['one line of a megabyte', (n) => `class T { void f() { ${'a.send(b); '.repeat(n / 11)} } }`],
    ['one long line of spaces', (n) => `class T {${' '.repeat(n)}}`],
    ['blank lines', (n) => `class T {${'\n'.repeat(n)}}`],
    ['backslashes', (n) => `class T { String s = "${'\\\\'.repeat(n / 2)}"; }`],
    ['a long chain of calls', (n) => `class T { Object f(T t) { return t${'.f(t)'.repeat(n / 5)}.send("x"); } }`],
    ['listed calls inside listed calls', (n) => `class T { void f() { ${'x.send('.repeat(n / 7)}1${')'.repeat(n / 7)}; } }`],
    ['listed calls one after another on a chain', (n) => `class T { void f() { x${'.send(1)'.repeat(n / 8)}; } }`],
    ['a long qualified name', (n) => `class T { ${'a.'.repeat(n / 2)}B x; }`],
    ['modifiers and annotations', (n) => `class T { ${'@A public static final '.repeat(n / 23)} int x; }`],
    ['many members', (n) => `class T { ${'@GetMapping("/x") public String x(@Value("y") String y) { return y; } '.repeat(n / 70)} }`],
    ['many imports', (n) => `${'import a.b.C;\n'.repeat(n / 14)}class T {}`],
    ['strings joined with plus', (n) => `@A("a"${' + "a"'.repeat(n / 6)}) class T {}`],
    ['enum constants', (n) => `enum E { ${'A(1) { }, '.repeat(n / 10)} ; }`],
    ['parameters', (n) => `class T { void f(${'@A final List<String> a, '.repeat(n / 25)} int z) {} }`],
    ['things not understood', (n) => `class T { ${'??? '.repeat(n / 4)} }`],
  ];
  it.each(java)('Java: %s', (_name, make) => {
    held((text) => readJava(text).work, make, 14);
    // And it is read without failing, at the size a file is read up to.
    expect(() => readJava(make(500_000))).not.toThrow();
  });

  const config: [string, (text: string) => number, (n: number) => string][] = [
    ['properties: one long line', (text) => readProperties(text).work, (n) => `key=${'x'.repeat(n)}`],
    ['properties: a long key', (text) => readProperties(text).work, (n) => `${'k'.repeat(n)}=x`],
    ['properties: spaces', (text) => readProperties(text).work, (n) => `key${' '.repeat(n)}=${' '.repeat(n)}x${' '.repeat(n)}`],
    ['properties: backslashes at the end of a line', (text) => readProperties(text).work, (n) => `key=${'\\'.repeat(n)}\nnext=1`],
    ['properties: lines that carry on', (text) => readProperties(text).work, (n) => 'key=a\\\n'.repeat(n / 7)],
    ['properties: many settings', (text) => readProperties(text).work, (n) => Array.from({ length: n / 20 }, (_unused, index) => `setting.number.${index}=v`).join('\n')],
    ['YAML: nested one deeper a line', (text) => readYaml(text).work, (n) => Array.from({ length: Math.floor(Math.sqrt(n)) }, (_unused, index) => `${' '.repeat(index)}k:`).join('\n')],
    ['YAML: one long line', (text) => readYaml(text).work, (n) => `key: ${'x'.repeat(n)}`],
    ['YAML: a long key', (text) => readYaml(text).work, (n) => `${'k'.repeat(n)}: x`],
    ['YAML: lines that open a quote and never close it', (text) => readYaml(text).work, (n) => '"never closed\n'.repeat(n / 14)],
    ['YAML: values that open a quote and never close it', (text) => readYaml(text).work, (n) => 'key: "never closed\n'.repeat(n / 19)],
    ['YAML: indentation', (text) => readYaml(text).work, (n) => `${' '.repeat(n)}key: x\n${' '.repeat(n)}other: y`],
    ['YAML: trailing spaces', (text) => readYaml(text).work, (n) => `key: x${' '.repeat(n)}\nother: y`],
    ['YAML: dashes', (text) => readYaml(text).work, (n) => `${'- '.repeat(n / 2)}x`],
    ['YAML: many documents', (text) => readYaml(text).work, (n) => '---\na: b\n'.repeat(n / 9)],
    ['YAML: a block scalar', (text) => readYaml(text).work, (n) => `key: |\n${'  text: looks like a setting\n'.repeat(n / 29)}`],
    ['Gradle settings: includes', (text) => readGradleSettings(text).work, (n) => "include ':a', ':b'\n".repeat(n / 19)],
    ['Gradle settings: one include of many', (text) => readGradleSettings(text).work, (n) => `include ${"':a', ".repeat(n / 6)}':z'`],
    ['Gradle settings: nested closures', (text) => readGradleSettings(text).work, (n) => `${'x { '.repeat(n / 6)}${'} '.repeat(n / 6)}`],
    ['Gradle build: dependencies', (text) => readGradleBuild(text).work, (n) => `dependencies { ${"implementation project(':a') ".repeat(n / 29)} }`],
    ['Gradle build: an unterminated string', (text) => readGradleBuild(text).work, (n) => `dependencies { implementation '${'x'.repeat(n)}`],
    ['POM: nested elements', (text) => readPom(text)!.work, (n) => `<project>${'<a>'.repeat(n / 3)}`],
    ['POM: modules', (text) => readPom(text)!.work, (n) => `<project><modules>${'<module>m</module>'.repeat(n / 18)}</modules></project>`],
    ['POM: tags that never close', (text) => readPom(text)!.work, (n) => `<project>${'<'.repeat(n)}`],
    ['POM: spaces in a tag', (text) => readPom(text)!.work, (n) => `<project>${'<a '.repeat(n / 3)}${' '.repeat(n)}`],
    ['POM: an unterminated comment', (text) => readPom(text)!.work, (n) => `<project><!-- ${'<module>m</module>'.repeat(n / 18)}`],
    ['POM: text with no tag after it', (text) => readPom(text)!.work, (n) => `<project><artifactId>${'x'.repeat(n)}`],
    ['POM: wanted tags with long text', (text) => readPom(text)!.work, (n) => `<project>${`<artifactId>${'x'.repeat(300)}</artifactId>`.repeat(n / 325)}</project>`],
  ];
  it.each(config)('%s', (_name, work, make) => held(work, make, 14));

  it('reads a megabyte on one line in steps counted by the megabyte', () => {
    const MEGABYTE = 1024 * 1024;
    const lines: [string, (text: string) => number, string][] = [
      ['tokens', (text) => tokenize(text).work, 'a.b(c) '.repeat(MEGABYTE / 7)],
      ['tokens of one name', (text) => tokenize(text).work, 'x'.repeat(MEGABYTE)],
      ['tokens of one string', (text) => tokenize(text).work, `"${'x'.repeat(MEGABYTE)}"`],
      ['Java', (text) => readJava(text).work, `class T { void f() { ${'kafka.send("orders", 1); '.repeat(MEGABYTE / 25)} } }`],
      ['properties', (text) => readProperties(text).work, `spring.application.name=${'x'.repeat(MEGABYTE)}`],
      ['YAML', (text) => readYaml(text).work, `spring: {${' a: b,'.repeat(MEGABYTE / 6)} }`],
      ['Gradle settings', (text) => readGradleSettings(text).work, `include ${"':a', ".repeat(MEGABYTE / 6)}':z'`],
      ['Gradle build', (text) => readGradleBuild(text).work, `dependencies { ${'implementation(project(":a")); '.repeat(MEGABYTE / 30)} }`],
      ['POM', (text) => readPom(text)!.work, `<project><modules>${'<module>m</module>'.repeat(MEGABYTE / 18)}</modules></project>`],
    ];
    for (const [name, work, text] of lines) {
      expect(text.includes('\n'), name).toBe(false);
      expect(work(text) / text.length, name).toBeLessThan(14);
    }
  });
});

describe('configuration, read for a handful of keys', () => {
  it('reads a properties file as settings, and never the value of a credential', () => {
    const file = readProperties(
      [
        '# a comment',
        '! another',
        'spring.application.name=orders-api',
        'spring.datasource.url = jdbc:postgresql://db.internal:5432/orders',
        'spring.datasource.username=orders_app',
        'spring.datasource.password=hunter2',
        'payments.api-key: sk_live_abc',
        'payments.base-url: https://payments.internal',
        'bank.client-secret hunter3',
        'jwt.signing.key=abcdef',
        'keycloak.auth-server-url=https://sso.internal',
        'orders.topic   orders.created',
        'escaped\\:key=value',
        'long.value=' + 'x'.repeat(500),
        'carried=first \\',
        '   second',
        'after=fine',
        'orders.topic=orders.created.v2',
        'empty=',
        'novalue',
      ].join('\n'),
    );
    expect(settings(file)).toEqual({
      'spring.application.name': 'orders-api',
      'spring.datasource.url': 'jdbc:postgresql://db.internal:5432/orders',
      'payments.base-url': 'https://payments.internal',
      // The same key twice: the last stands, as it does when the file is loaded.
      'orders.topic': 'orders.created.v2',
      'escaped:key': 'value',
      after: 'fine',
    });
    expect(file.documents[0]!.settings.get('orders.topic')!.line).toBe(18);
    // Set, and not kept: a credential by its key, a value too long or carried over lines, a key with nothing after it.
    expect(unkept(file)).toEqual(['bank.client-secret', 'carried', 'empty', 'jwt.signing.key', 'keycloak.auth-server-url', 'long.value', 'novalue', 'payments.api-key', 'spring.datasource.password', 'spring.datasource.username']);
    // Dropped where the line is read: nothing of a credential is in what the reader holds.
    expect(JSON.stringify([...file.documents[0]!.settings])).not.toMatch(/hunter|sk_live|orders_app|abcdef|sso\.internal|xxxx|second/);
  });

  it('reads a YAML file as dotted settings, and steps over what it does not follow', () => {
    const file = readYaml(
      [
        '# comment',
        'spring:',
        '  application:',
        '    name: "orders-api"   # trailing comment',
        '  datasource:',
        "    url: 'jdbc:postgresql://db.internal/orders'",
        '    username: orders_app',
        '    password: hunter2',
        '  kafka:',
        '    bootstrap-servers:',
        '      - kafka-1:9092',
        '      - name: nested-in-a-list',
        '  main: { banner-mode: off }',
        'anchored: &base value',
        'alias: *base',
        'tagged: !!str value',
        'block: |',
        '  password: hunter3',
        '  looks.like: a setting',
        'after:',
        '  block: fine',
        '"quoted key": q',
        'orders:',
        '  topic: orders.created # the topic',
        '  url: http://host/path#fragment',
        '---',
        'spring:',
        '  config:',
        '    activate:',
        '      on-profile: prod',
        '  datasource:',
        '    url: jdbc:postgresql://prod-db.internal/orders',
        '...',
      ].join('\n'),
    );
    expect(settings(file)).toEqual({
      'spring.application.name': 'orders-api',
      'spring.datasource.url': 'jdbc:postgresql://db.internal/orders',
      'after.block': 'fine',
      'quoted key': 'q',
      'orders.topic': 'orders.created',
      'orders.url': 'http://host/path#fragment',
    });
    expect(settings(file, 1)).toEqual({ 'spring.config.activate.on-profile': 'prod', 'spring.datasource.url': 'jdbc:postgresql://prod-db.internal/orders' });
    // Set in a way this reader does not follow (a list, a flow collection, an anchor, a block of text, a credential): known to be set, value not kept.
    expect(unkept(file)).toEqual(['alias', 'anchored', 'block', 'spring.datasource.password', 'spring.datasource.username', 'spring.kafka.bootstrap-servers', 'spring.main', 'tagged']);
    expect(file.documents.map(isDefaultDocument)).toEqual([true, false]);
    // A document says it is for a profile or a platform in several ways; `spring.profiles.active` is not one of them.
    const defaults = (text: string): boolean[] => readYaml(text).documents.map(isDefaultDocument);
    expect(defaults('spring:\n  profiles:\n    active: dev\n---\nspring:\n  profiles: prod\n---\nspring.config.activate.on-cloud-platform: kubernetes\n---\nspring:\n  config:\n    activate:\n      onProfile: a\n')).toEqual([true, false, false, false]);
    // A plain value carried on to a deeper line is one value over several lines: set, and not kept.
    const folded = readYaml('orders:\n  topic: orders\n    .v2\n  other: fine\n');
    expect(settings(folded)).toEqual({ 'orders.other': 'fine' });
    expect(unkept(folded)).toEqual(['orders.topic']);
    expect(JSON.stringify(file.documents.map((document) => [...document.settings]))).not.toMatch(/hunter|orders_app|nested-in-a-list|kafka-1/);
  });

  it('knows a credential by its key, widely', () => {
    for (const key of ['spring.datasource.password', 'spring.datasource.username', 'db.user', 'api.key', 'api-key', 'aws.accessKey', 'aws.secret-access-key', 'jwt.secret', 'oauth.client-secret', 'github.token', 'spring.security.oauth2.client.registration.x.client-id', 'ssl.key-store-password', 'server.ssl.keystore', 'spring.kafka.properties.sasl.jaas.config', 'card.pin', 'signature', 'private-key', 'x'.repeat(300)]) expect(secretKey(key), key).toBe(true);
    for (const key of ['spring.application.name', 'spring.datasource.url', 'payments.base-url', 'shop.topics.order-created', 'spring.cloud.stream.bindings.out-0.destination', 'server.port', 'monkey.business', 'keyboard.layout', 'spring.data.redis.host', 'pinned.version', 'usage.limit']) expect(secretKey(key), key).toBe(false);
  });

  it('knows a credential by the words credential keys are made of, in more than one language', () => {
    for (const key of ['app.passphrase', 'app.pwd', 'app.client-secret', 'app.access-token', 'app.apikey', 'app.credential', 'app.auth', 'app.signing-key', 'app.private', 'app.webhook', 'app.webhook-url', 'app.dsn', 'sentry.dsn', 'app.license', 'app.licence-key', 'azure.storage.sas', 'app.cookie', 'server.servlet.session.cookie.name', 'app.salt', 'app.otp', 'app.seed', 'app.hmac', 'app.connection-string', 'azure.servicebus.connectionString', 'app.jwt', 'app.bearer', 'app.mot-de-passe', 'app.kennwort', 'app.passwort', 'app.contrasena', 'app.contraseña', 'app.encryption', 'app.encrypt-key', 'app.cipher', 'app.session', 'app.ssn', 'app.nonce']) expect(secretKey(key), key).toBe(true);
  });

  const source = (path: string, text: string): ConfigSource => {
    const name = path.slice(path.lastIndexOf('/') + 1);
    const profile = name.match(/^application-([^.]+)\./)?.[1];
    return { path, ...(profile === undefined ? {} : { profile }), yaml: !name.endsWith('.properties'), inConfigFolder: path.includes('/config/'), file: name.endsWith('.properties') ? readProperties(text) : readYaml(text) };
  };

  it('puts the files of one application in the order Spring reads them, and settles a key only when nothing could change it', () => {
    const table = configTable([
      source('r/application.properties', 'a=first\na=second\nb=root-properties\nc=properties\nd=default\ne=default\norders.topicName=orders\nlong=' + 'x'.repeat(500) + '\n'),
      source('r/application.yml', 'c: yml\nf: one\n---\nf: two\n---\nspring:\n  config:\n    activate:\n      on-profile: staging\ne: staging\ng: staging\n'),
      source('r/config/application.yml', 'b: config-yml\n'),
      source('r/application-prod.properties', 'd=prod\nh=prod\n'),
    ]);
    const status = (key: string): string => {
      const found = table.lookup(key);
      return !found ? 'not set' : found.status === 'set' ? `set ${found.value} ${found.path}:${found.line}` : found.status === 'depends' ? `depends${found.profile ? ` on ${found.profile}` : ''}${found.inDefault ? '' : ', not in the default'}` : found.status;
    };
    expect(status('a')).toBe('set second r/application.properties:2');
    expect(status('b')).toBe('set config-yml r/config/application.yml:1');
    expect(status('c')).toBe('set properties r/application.properties:4');
    expect(status('f')).toBe('set two r/application.yml:4');
    expect(status('d')).toBe('depends');
    expect(status('e')).toBe('depends');
    expect(status('g')).toBe('depends on staging, not in the default');
    expect(status('h')).toBe('depends on prod, not in the default');
    expect(status('long')).toBe('unkept');
    expect(status('missing')).toBe('not set');
    // However the key is spelled.
    for (const key of ['orders.topic-name', 'orders.topicName', 'orders.topic_name', 'ORDERS.TOPICNAME']) expect(status(key)).toBe('set orders r/application.properties:7');
    expect(normalKey('Orders.Topic-Name_V2')).toBe('orders.topicnamev2');
    expect(table.values('d').sort()).toEqual(['default', 'prod']);
    // With more configuration imported, nothing set here is settled.
    const importing = configTable([source('r/application.properties', 'a=first\nspring.config.import=optional:file:./local.properties\n')]);
    expect(importing.lookup('a')).toMatchObject({ status: 'depends', inDefault: true });
    expect(importing.lookup('missing')).toBeUndefined();
  });

  it('resolves a placeholder only from what is settled, and never reads a default', () => {
    const table = configTable([source('r/application.properties', 'payments.base-url=https://payments.internal\nnested=${topic}\nring=${ring}\ntopic=orders.created\nd=default\n'), source('r/application-prod.properties', 'd=prod\n')]);
    expect(resolvePlaceholders('plain', table)).toEqual({ text: 'plain' });
    expect(resolvePlaceholders('${payments.base-url}', table)).toEqual({ text: 'https://payments.internal', path: 'r/application.properties', line: 1 });
    expect(resolvePlaceholders('${payments.base-url}/v1/${topic}', table)).toMatchObject({ text: 'https://payments.internal/v1/orders.created' });
    // Not set: the key, and the default written after it handed back beside it, never as the value.
    expect(resolvePlaceholders('${missing:https://fallback.internal}', table)).toEqual({ unresolved: 'missing', cause: 'unset', fallback: 'https://fallback.internal' });
    expect(resolvePlaceholders('${missing}', table)).toEqual({ unresolved: 'missing', cause: 'unset' });
    expect(resolvePlaceholders('${topic:ignored-default}', table)).toMatchObject({ text: 'orders.created' });
    // Set to another setting: followed to it; round a ring, not kept.
    expect(resolvePlaceholders('${nested}', table)).toMatchObject({ text: 'orders.created' });
    expect(resolvePlaceholders('${ring}', table)).toEqual({ unresolved: 'ring', cause: 'unkept' });
    expect(resolvePlaceholders('${d}', table)).toEqual({ unresolved: 'd', cause: 'depends' });
    expect(resolvePlaceholders('${not a key}', table)).toBeNull();
    expect(resolvePlaceholders('${unclosed', table)).toBeNull();
    expect(resolvePlaceholders('#{T(java.lang.Runtime).getRuntime()}', table)).toBeNull();
    // More placeholders than a name, a topic or an address has: not read.
    expect(resolvePlaceholders('${topic}'.repeat(12), table)).toBeNull();
  });
});

describe('build files, read as text', () => {
  it('reads the projects a Gradle settings file includes when they are strings, and says when a script works them out', () => {
    const groovy = readGradleSettings(["rootProject.name = 'shop'", "include 'orders'", "include ':payments', ':payments:api'", "// include ':commented'", 'includeBuild "build-logic"'].join('\n'));
    expect(groovy.rootName).toEqual({ value: 'shop', line: 1 });
    expect(groovy.includes).toEqual([{ value: 'orders', line: 2 }, { value: 'payments', line: 3 }, { value: 'payments/api', line: 3 }]);
    expect(groovy.computed).toBeUndefined();
    const kotlin = readGradleSettings('rootProject.name = "shop"\ninclude(":orders", ":payments")\ninclude(\n  ":stock",\n)\n');
    expect(kotlin.includes.map((include) => include.value)).toEqual(['orders', 'payments', 'stock']);
    expect(kotlin.computed).toBeUndefined();
    for (const computed of ['include(modules)', 'listOf("a").forEach { include(it) }', 'include ":svc-$name"', "include ':a'\nproject(':a').projectDir = file('elsewhere')", "include ':a', name", "include '../outside'"]) expect(readGradleSettings(computed).computed, computed).toBeGreaterThan(0);
    // A name set by code is not a name in the file.
    expect(readGradleSettings('rootProject.name = providers.gradleProperty("name").get()').rootName).toBeUndefined();
  });

  it('reads which sibling projects a Gradle build depends on, and which starters for a store it names', () => {
    const build = readGradleBuild(
      [
        'dependencies {',
        '  implementation(project(":orders:domain"))',
        "  api project(':common')",
        "  implementation project(path: ':stock', configuration: 'default')",
        '  implementation("org.springframework.boot:spring-boot-starter-data-jpa")',
        "  implementation 'org.springframework.boot:spring-boot-starter-data-mongodb-reactive:3.3.2'",
        "  implementation group: 'org.springframework.boot', name: 'spring-boot-starter-jdbc'",
        '  implementation("org.springframework.boot:spring-boot-starter-data-rest")',
        '  // implementation("org.springframework.boot:spring-boot-starter-data-redis")',
        '  implementation(libs.spring.boot.starter.data.cassandra)',
        '}',
      ].join('\n'),
    );
    expect(build.projects).toEqual(['orders/domain', 'common', 'stock']);
    expect(build.starters.map((starter) => [starter.value, starter.line, starterFamily(starter.value)])).toEqual([
      ['spring-boot-starter-data-jpa', 5, 'jdbc'],
      ['spring-boot-starter-data-mongodb-reactive', 6, 'mongodb'],
      ['spring-boot-starter-jdbc', 7, 'jdbc'],
      // Spring Data REST is not a store.
      ['spring-boot-starter-data-rest', 8, undefined],
    ]);
    expect(build.computed).toBeUndefined();
    expect(readGradleBuild('dependencies { implementation(projects.orders.domain) }').computed).toBe(1);
    expect(readGradleBuild('dependencies { implementation(project(name)) }').computed).toBe(1);
  });

  it('reads what a POM states, and nothing a build would resolve', () => {
    const pom = readPom(
      [
        '<?xml version="1.0"?>',
        '<project xmlns="http://maven.apache.org/POM/4.0.0">',
        '  <parent><artifactId>spring-boot-starter-parent</artifactId></parent>',
        '  <artifactId>shop</artifactId>',
        '  <!-- <modules><module>commented</module></modules> -->',
        '  <modules>',
        '    <module>orders</module>',
        '    <module> payments/api </module>',
        '    <module>${extra}</module>',
        '    <module><![CDATA[cdata]]></module>',
        '  </modules>',
        '  <dependencyManagement><dependencies><dependency><artifactId>managed</artifactId></dependency></dependencies></dependencyManagement>',
        '  <dependencies>',
        '    <dependency><groupId>com.shop</groupId><artifactId>orders</artifactId><exclusions><exclusion><artifactId>excluded</artifactId></exclusion></exclusions></dependency>',
        '    <dependency><artifactId>spring-boot-starter-data-jpa</artifactId></dependency>',
        '  </dependencies>',
        '  <profiles><profile><modules><module>extras</module></modules></profile></profiles>',
        '  <build><plugins><plugin><artifactId>some-plugin</artifactId><configuration><modules><module>not-a-module</module></modules></configuration></plugin></plugins></build>',
        '</project>',
      ].join('\n'),
    )!;
    expect(pom.artifactId).toEqual({ value: 'shop', line: 4 });
    expect(pom.modules).toEqual([{ value: 'orders', line: 7, profile: false }, { value: 'payments/api', line: 8, profile: false }, { value: 'extras', line: 17, profile: true }]);
    expect(pom.computed).toBe(9);
    expect(pom.dependencies.map((dependency) => dependency.value)).toEqual(['orders', 'spring-boot-starter-data-jpa']);
    expect(readPom('<settings><servers/></settings>')).toBeNull();
    expect(readPom('not xml at all')).toBeNull();
    expect(readPom('')).toBeNull();
  });
});
