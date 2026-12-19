import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { nameAllowed } from '../../src/discovery/contract';
import { HTTP_METHODS, isKept, keyOnly, looksSecret, own, sanitizeChannel, sanitizeCron, sanitizeEndpoint, sanitizeHost, sanitizeName, sanitizePathTemplate, sanitizeSymbol, sanitizeUrlHost, unresolvedKey } from '../../src/discovery/sanitize';
import { SPRING_READER } from '../../src/discovery/sentences';

/**
 * The only way a string from source is kept. Each table is what is let through as it is, what is
 * let through cleaned, and what is refused; a refusal is `null`, never a cleaned-up guess.
 *
 * A word for a credential does not make a name a secret: `auth-token-service` is a service. What is
 * refused is the shapes secrets take: a pair with a value, an address that signs in, a header
 * value, a long run of encoded characters, a key or a token by its own telltale form.
 */

/** Ordinary names, kept exactly as they are: words joined by `-`, `_`, `.`, or camel case, in any script. */
const NAMES_KEPT = [
  'orders-api',
  'orders_api',
  'orders.api',
  'OrdersApi',
  'ordersApi',
  'a',
  'api2',
  'Orders.Api.V2',
  '@shop/orders',
  'com.shop:orders',
  'com.shop.orders:orders-api',
  // Joined by a colon, as coordinates, channels and scoped names are: the word on the left is a word.
  'auth:events',
  'token:refresh',
  'key:rotated',
  'password:reset',
  'com.example.auth:auth-service',
  'Auth::LoginController',
  'com.example:auth-service@1.2.3',
  '@shop/orders@2.0.0',
  // A service may be named starting with a digit.
  '3scale',
  '1password-connect',
  // Camel-case words, however long: humps of letters are words, not an encoding.
  'OAuth2AuthorizationCodeGrant',
  'Base64UrlEncoderDecoder',
  'AbstractAnnotationConfigDispatcherServletInitializer',
  'OrderConfirmationNotificationListenerIntegrationTest',
  'XMLHttpRequestFactoryBean',
  'customernotificationpreferencesservice',
  'ORDERS_RECONCILIATION_JOB_V2',
  'orders-2024-01-15-export',
  'sha256-verifier',
  // Words for a credential, in the places ordinary names have them.
  'auth-token-service',
  'password-reset',
  'TokenService',
  'secrets-manager-client',
  'token-exchange',
  'api-key-rotation',
  'ApiKeyValidator',
  'key-value-store',
  'keycloak',
  'secret-santa',
  'PasswordPolicy',
  'private-key-loader',
  'bearer-auth-filter',
  'basic-auth',
  'credentials-provider',
  'access-token-cache',
  'jwt-issuer',
  'session_token_refresher',
  'client.secret.rotator',
  'TOKEN_SERVICE',
  // Long, and plain.
  'customer-notification-preferences-service',
  'OrdersReconciliationJob',
  'PaymentAuthorisationGateway',
  'order-fulfilment-orchestration-worker',
  // Digits where names have them.
  'orders-v2',
  'orders2',
  's3-uploader',
  'oauth2-proxy',
  'k8s-operator',
  'web3-gateway',
  'java17-runtime',
  // People name services in their own language.
  'commandes',
  'pedidos-api',
  'bestellungen',
  'Größenrechner',
  'facturación',
  'обработка-заказов',
  '注文サービス',
  '订单服务',
  'παραγγελίες',
  'خدمة-الطلبات',
  'הזמנות',
  'siparişler',
  'zamówienia',
  'đơn-hàng',
] as const;

const NAMES_REFUSED: readonly unknown[] = [
  '',
  '   ',
  '\t',
  // Space, control and what hides: never inside a name.
  'orders api',
  'orders\tapi',
  'orders\napi',
  'orders\u0000api',
  'orders\u0007',
  'orders\u200bapi',
  'orders\u00a0api',
  'orders\u3000api',
  'orders\ufeff',
  // Bidirectional overrides, which make a name read as another.
  'orders\u202eipa',
  '\u202dorders',
  'orders\u2066api\u2069',
  'orders\u061capi',
  'orders\u200fapi',
  // Not a name's shape.
  '-orders',
  '.orders',
  'orders;rm -rf',
  'orders$(whoami)',
  'orders`id`',
  'orders|cat',
  'orders&api',
  'orders<script>',
  '../orders',
  'a//b',
  'x'.repeat(81),
  // A pair with a value.
  'password=hunter2',
  'token=abc',
  'api_key=abc123',
  'key=abc',
  'DB_PASSWORD=hunter2',
  'token:eyJhbGciOiJIUzI1NiJ9',
  'key:4eC39HqLyjWDarjtT1zdp7dc',
  'admin:hunter2@db01',
  'admin:hunter2@10.0.0.1',
  // An address, and one that signs in.
  'https://shop.example/orders',
  'https://admin:hunter2@shop.example',
  'postgres://orders:pw@db/orders',
  'user:pass@host',
  // A key or a token by its own form.
  'AKIAIOSFODNN7EXAMPLE',
  'ASIAIOSFODNN7EXAMPLE',
  'sk_' + 'live_4eC39HqLyjWDarjtT1zdp7dc',
  'pk_test_TYooMQauvdEDq54NiTphI7jx',
  'ghp_16C7e42F292c6912E7710c838347Ae178B4a',
  'github_pat_11AAAAAAA0abcdefghijkl',
  'xoxb-123456789012-abcdefghijkl',
  'AIzaSyA-1234567890abcdefghijklmnopqrstu',
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9',
  'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abcDEF123',
  // A digest, an id, an encoded value.
  '3f2504e04f8911d39a0c0305e82c3301',
  '550e8400-e29b-41d4-a716-446655440000',
  'da39a3ee5e6b4b0d3255bfef95601890afd80709',
  'dGhpcyBpcyBhIHNlY3JldCB2YWx1ZQ',
  'MIIEvQIBADANBgkqhkiG9w0BAQEFAASC',
  '4eC39HqLyjWDarjtT1zdp7dc',
  'x7Kp2mQ9vL4nR8sT1wZ3yB6c',
  'c2VjcmV0LXZhbHVlLWhlcmU0Mg',
  'f'.repeat(32),
  // The same, cut up by what joins a name's words, or hidden behind a word character.
  '4eC3-9HqL-yjWD-arjt-T1zd-p7dc',
  '4eC3.9HqL.yjWD.arjt.T1zd.p7dc',
  'x7Kp_2mQ9_vL4n_R8sT_1wZ3_yB6c',
  'a1b2:c3d4:e5f6:a7b8:c9d0:e1f2',
  '3f25-04e0-4f89-11d3-9a0c-0305-e82c-3301',
  'x_ghp_16C7e42F292c6912E7710c838347Ae178B4a',
  'my_sk_' + 'live_4eC39HqLyjWDarjtT1zdp7dc',
  'glpat' + '-AbCdEf123456GhIjKl78',
  'npm_AbCdEf123456GhIjKlMnOp7890QrStUv12',
  'dckr_pat_AbCdEf123456GhIjKl-mnop',
  'gho_16C7e42F292c6912E7710c838347Ae178B4a',
  'rk_' + 'live_4eC39HqLyjWDarjtT1zdp7dc',
  // What a reader does not see: ignorable code points, variation selectors, tags, a pile of marks.
  'orders\u00adapi',
  'orders\u034fapi',
  'orders\ufe0f',
  'orders\u180eapi',
  'orders\u{e0041}',
  'orders\u{e0100}',
  'e\u0301\u0302\u0303',
  // Not a string at all.
  42,
  null,
  undefined,
  { toString: () => 'orders' },
  ['orders'],
];

describe('what may be kept of a string read from source', () => {
  it('has a table worth the name', () => {
    expect(NAMES_KEPT.length).toBeGreaterThanOrEqual(40);
    expect(NAMES_REFUSED.length).toBeGreaterThanOrEqual(40);
  });

  it.each(NAMES_KEPT.map((name) => [name]))('keeps the name %j', (raw) => {
    expect(sanitizeName(raw)).toBe(raw.normalize('NFC'));
    // And as the name of something in a file, where it is one.
    if (/^[\p{L}_$@]/u.test(raw)) expect(sanitizeSymbol(raw)).toBe(raw.normalize('NFC'));
  });

  it.each(NAMES_REFUSED.map((name) => [name]))('refuses the name %j', (raw) => {
    expect(sanitizeName(raw)).toBeNull();
    expect(sanitizeSymbol(raw)).toBeNull();
    expect(sanitizeChannel(raw)).toBeNull();
  });

  it('trims what is around a name, and keeps one spelling of it', () => {
    expect(sanitizeName('  orders_api  ')).toBe('orders_api');
    // Composed and decomposed forms of the same letters are one name.
    expect(sanitizeName('facturacio\u0301n')).toBe('facturación');
    expect(sanitizeName('facturación')).toBe('facturación');
  });

  it.each([
    ['orders.placed', 'orders.placed'],
    ['billing/invoices', 'billing/invoices'],
    ['orders:dlq', 'orders:dlq'],
    ['Orders_V2-events', 'Orders_V2-events'],
    ['password-reset-requested', 'password-reset-requested'],
    ['auth.token.revoked', 'auth.token.revoked'],
    ['commandes.créées', 'commandes.créées'],
    ['注文.作成', '注文.作成'],
  ])('keeps the channel %j', (raw, kept) => {
    expect(sanitizeChannel(raw)).toBe(kept);
  });

  it.each([['orders placed'], ['${ORDERS_TOPIC}'], ['orders-${ENV}'], ['amqp://guest:guest@rabbit/orders'], ['orders?x=1'], ['x'.repeat(121)], ['token:eyJhbGciOiJIUzI1NiJ9'], ['a1B2c3D4e5F6g7H8i9J0k1L2']])('refuses the channel %j', (raw) => {
    expect(sanitizeChannel(raw)).toBeNull();
  });

  it.each([
    ['/', '/'],
    ['/orders', '/orders'],
    ['/orders/', '/orders/'],
    ['/orders/{id}', '/orders/{id}'],
    ['/orders/:id/lines', '/orders/{id}/lines'],
    ['/orders/{id:[0-9]+}', '/orders/{id}'],
    ['/orders/<int:order_id>', '/orders/{order_id}'],
    ['/orders/[id]', '/orders/{id}'],
    ['/files/**', '/files/{*}'],
    ['/v1/orders.json', '/v1/orders.json'],
    // A path about tokens is a path.
    ['/login/token', '/login/token'],
    ['/password/reset/{token}', '/password/reset/{token}'],
    ['/api-keys/{id}', '/api-keys/{id}'],
  ])('keeps the path template %j as %j', (raw, kept) => {
    expect(sanitizePathTemplate(raw)).toBe(kept);
  });

  it.each([
    ['orders'],
    ['/orders?status=open'],
    ['/orders#top'],
    ['/orders//lines'],
    ['/orders/../admin'],
    ['/orders/{}'],
    ['/orders/{id'],
    ['/orders/a b'],
    ['/reset/3f2504e04f8911d39a0c0305e82c3301'],
    ['/callback/eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9'],
    ['/hooks/sk_' + 'live_4eC39HqLyjWDarjtT1zdp7dc'],
    ['https://shop.example/orders'],
    [`/${'a/'.repeat(30)}`],
    [`/${'x'.repeat(200)}`],
  ])('refuses the path template %j', (raw) => {
    expect(sanitizePathTemplate(raw)).toBeNull();
  });

  it.each([
    ['orders.internal', { host: 'orders.internal' }],
    ['Orders.Internal', { host: 'orders.internal' }],
    ['db:5432', { host: 'db', port: 5432 }],
    ['10.0.0.12:8080', { host: '10.0.0.12', port: 8080 }],
    ['localhost', { host: 'localhost' }],
    ['token-service.internal', { host: 'token-service.internal' }],
  ])('keeps the host %j, its port apart', (raw, kept) => {
    expect(sanitizeHost(raw)).toEqual(kept);
  });

  it.each([
    ['admin:hunter2@db.internal'],
    ['user@db.internal'],
    ['db.internal/orders'],
    ['db.internal?ssl=true'],
    ['https://db.internal'],
    ['db:http'],
    ['db:0'],
    ['db:70000'],
    ['db:5432:1'],
    ['-db.internal'],
    ['db..internal'],
    ['[::1]'],
    ['db internal'],
    ['3f2504e04f8911d39a0c0305e82c3301.example.com'],
    [''],
  ])('refuses the host %j', (raw) => {
    expect(sanitizeHost(raw)).toBeNull();
  });

  it('reads the host out of an address, and nothing else of it', () => {
    expect(sanitizeUrlHost('https://api.example.com/v1/orders?page=2&key=abc#top')).toEqual({ host: 'api.example.com', port: 443 });
    expect(sanitizeUrlHost('postgres://db.internal:5432/orders')).toEqual({ host: 'db.internal', port: 5432 });
    expect(sanitizeUrlHost('redis://cache')).toEqual({ host: 'cache' });
    expect(sanitizeUrlHost('jdbc:postgresql://db:5432/x')).toEqual({ host: 'db', port: 5432 });
    expect(sanitizeUrlHost('jdbc:mysql://orders.internal/orders?user=admin&password=hunter2')).toEqual({ host: 'orders.internal' });
  });

  it.each([['https://admin:hunter2@api.example.com/v1'], ['postgres://orders@db.internal/orders'], ['api.example.com/v1'], ['//api.example.com'], ['https://'], ['javascript:alert(1)']])('refuses the address %j, host and all', (raw) => {
    expect(sanitizeUrlHost(raw)).toBeNull();
  });

  it('keeps the name of what a location points at', () => {
    for (const kept of ['OrdersController', 'Orders#place', 'orders-api', 'com.shop.Orders.place', 'TokenService', 'PasswordResetHandler#handle', 'Bestellübersicht']) expect(sanitizeSymbol(kept), kept).toBe(kept);
    for (const refused of ['Orders place', 'place(order)', 'x = 1', 'password="hunter2"', '3f2504e04f8911d39a0c0305e82c3301', '', '9lives']) expect(sanitizeSymbol(refused), refused).toBeNull();
  });

  it.each([
    ['${ORDERS_TOPIC}', 'ORDERS_TOPIC'],
    ['${ ORDERS_TOPIC }', 'ORDERS_TOPIC'],
    ['${orders.topic}', 'orders.topic'],
    // A default written after the key is a value: it is not read.
    ['${ORDERS_TOPIC:orders-placed}', 'ORDERS_TOPIC'],
    ['${DB_URL:postgres://admin:hunter2@db/orders}', 'DB_URL'],
    ['$ORDERS_TOPIC', 'ORDERS_TOPIC'],
    ['%ORDERS_TOPIC%', 'ORDERS_TOPIC'],
    ['{{ ORDERS_TOPIC }}', 'ORDERS_TOPIC'],
    ['#{ordersTopic}', 'ordersTopic'],
    // The key of a credential is a key: it says where the value would come from.
    ['${DB_PASSWORD}', 'DB_PASSWORD'],
    // The shell's ways of writing a default, an alternative or an error: the key ends where they begin.
    ['${DB_PASSWORD-hunter2}', 'DB_PASSWORD'],
    ['${DB_PASSWORD:-hunter2}', 'DB_PASSWORD'],
    ['${DB_PASSWORD:=hunter2}', 'DB_PASSWORD'],
    ['${DB_PASSWORD+alt}', 'DB_PASSWORD'],
    ['${DB_PASSWORD?must be set}', 'DB_PASSWORD'],
    ['${DB_PASSWORD:?must be set}', 'DB_PASSWORD'],
  ])('keeps the placeholder %j as its key %j, never a value', (raw, key) => {
    expect(unresolvedKey(raw)).toBe(key);
  });

  it.each([['orders-placed'], ['orders-${ENV}'], ['${A}${B}'], ['${}'], ['${3f2504e04f8911d39a0c0305e82c3301}'], ['${a b}'], ['$(whoami)'], ['`id`']])('reads %j as no placeholder', (raw) => {
    expect(unresolvedKey(raw)).toBeNull();
  });

  it('stores a key as a key only', () => {
    expect(keyOnly('ORDERS_TOPIC')).toBe('ORDERS_TOPIC');
    expect(keyOnly('orders topic')).toBeNull();
    expect(keyOnly('a=b')).toBeNull();
    expect(keyOnly('x'.repeat(81))).toBeNull();
  });

  it.each([
    // Words alone are not secrets.
    ['hunter2', false],
    ['orders-api', false],
    ['password', false],
    ['API_KEY', false],
    ['TokenService', false],
    ['the token service signs requests', false],
    // The shapes secrets take.
    ['password=hunter2', true],
    ['password: hunter2', true],
    ['"secret":"value"', true],
    ['auth:events', false],
    ['token:refresh', false],
    ['com.example.auth:auth-service', false],
    ['x_ghp_16C7e42F292c6912E7710c838347Ae178B4a', true],
    ['4eC3-9HqL-yjWD-arjt-T1zd-p7dc', true],
    ['OAuth2AuthorizationCodeGrant', false],
    ['AbstractAnnotationConfigDispatcherServletInitializer', false],
    ['token: abc', true],
    ['api_key=abc', true],
    ['"secret": "value"', true],
    ['https://user:pw@host/', true],
    ['Authorization: Bearer abcdef123456', true],
    ['Bearer abcdef123456', true],
    ['Basic dXNlcjpwYXNz', true],
    ['3f2504e04f8911d39a0c0305e82c3301', true],
    ['sk_' + 'live_4eC39HqLyjWDarjtT1zdp7dc', true],
    ['ghp_16C7e42F292c6912E7710c838347Ae178B4a', true],
    ['MIIEvQIBADANBgkqhkiG9w0BAQEFAASC', true],
    ['-----BEGIN RSA PRIVATE KEY-----', true],
    ['-----BEGIN OPENSSH PRIVATE KEY-----', true],
    ['eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig', true],
  ])('says whether %j looks like a secret: %j', (text, expected) => {
    expect(looksSecret(text)).toBe(expected);
  });

  it('gives back exactly what it keeps: cleaning twice changes nothing', () => {
    for (const [clean, raw] of [
      [sanitizeName, ' orders-api '],
      [sanitizeName, 'facturacio\u0301n'],
      [sanitizeChannel, 'orders.placed'],
      [sanitizePathTemplate, '/orders/:id'],
      [sanitizeSymbol, 'Orders#place'],
    ] as const) {
      const once = clean(raw)!;
      expect(clean(once)).toBe(once);
    }
  });

  it('says a string is kept only by the rule of the kind asked about', () => {
    // A key may be `DB_PASSWORD_4`; that does not make it a name, a channel or a host.
    expect(isKept('Orders#place', ['symbol'])).toBe(true);
    expect(isKept('Orders#place', ['name'])).toBe(false);
    expect(isKept('/orders/{id}', ['pathTemplate'])).toBe(true);
    expect(isKept('/orders/{id}', ['name', 'channel', 'symbol', 'host', 'key'])).toBe(false);
    expect(isKept('orders.internal', ['host'])).toBe(true);
    expect(isKept('Orders.Internal', ['host'])).toBe(false);
    expect(isKept('$orders', ['symbol'])).toBe(true);
    expect(isKept('$orders', ['name', 'key'])).toBe(false);
    expect(isKept('orders', [])).toBe(false);
    expect(isKept(42, ['name'])).toBe(false);
  });

  it('marks a provider’s own word as one, and refuses to mark what is not a name', () => {
    expect(own('PostgreSQL')).toBe('PostgreSQL');
    expect(() => own('not a name')).toThrow();
    expect(() => own('password=hunter2')).toThrow();
  });
});

/**
 * Whatever is let through, by any of them, is never one of the shapes below. Generated strings are
 * mostly refused; the property is about the ones that are not, so the generators lean towards what
 * a secret looks like with a name's characters around it.
 */
describe('nothing that is kept has the shape of a secret', () => {
  const alnum = fc.constantFrom(...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789');
  const hex = fc.constantFrom(...'0123456789abcdef');
  const joiner = fc.constantFrom('-', '_', '.', ':', '/', '@', '=', '+', '');
  const word = fc.constantFrom('orders', 'token', 'password', 'secret', 'key', 'api', 'Service', 'auth', 'bearer', 'v2', 'user', 'pass', 'db', 'https', 'é', '注文');
  const piece = fc.oneof(
    word,
    fc.array(alnum, { minLength: 1, maxLength: 48 }).map((chars) => chars.join('')),
    fc.array(hex, { minLength: 8, maxLength: 48 }).map((chars) => chars.join('')),
    fc.constantFrom('://', 'user:pass@', '=', 'eyJ', 'sk_live_', 'AKIA', '{id}', ':id', '${', '}'),
    fc.string({ maxLength: 6 }),
  );
  const candidate = fc.array(fc.tuple(piece, joiner), { minLength: 1, maxLength: 6 }).map((parts) => parts.map(([text, join]) => `${text}${join}`).join(''));

  /** Words, as a run of letters and digits may be: one case throughout, or humps of three letters and more for most of it. */
  const words = (run: string): boolean => {
    if ((run.match(/[0-9]/g) ?? []).length > 4) return false;
    const letters = run.replace(/[0-9]/g, '');
    if (letters === letters.toLowerCase() || letters === letters.toUpperCase()) return true;
    const humps = run.match(/[A-Z]{2,}(?=[A-Z][a-z])|[A-Z]?[a-z]+|[A-Z]+|[0-9]+/g) ?? [];
    return humps.filter((hump) => /^[A-Z]?[a-z]{2,}$|^[A-Z][a-z]+$|^[A-Z]{2,5}$/.test(hump) && hump.length >= 2).join('').length >= run.length * 0.7;
  };
  const shapes: [string, (text: string) => boolean][] = [
    ['an assignment with a value', (text) => /=\S{12,}/.test(text)],
    ['an address that signs in', (text) => /:\/\/[^/\s:@]+:[^/\s@]+@/.test(text)],
    ['32 or more hex digits', (text) => /[0-9a-fA-F]{32,}/.test(text.replace(/[-_.:]/g, ''))],
    ['32 or more base64 characters that are not words', (text) => (text.match(/[A-Za-z0-9+=]{32,}/g) ?? []).some((run) => !words(run))],
  ];

  it.each([
    ['a name', (raw: string) => sanitizeName(raw)],
    ['a channel', (raw: string) => sanitizeChannel(raw)],
    ['a symbol', (raw: string) => sanitizeSymbol(raw)],
    ['a path template', (raw: string) => sanitizePathTemplate(raw.startsWith('/') ? raw : `/${raw}`)],
    ['a host', (raw: string) => sanitizeHost(raw)?.host ?? null],
    ['an address’s host', (raw: string) => sanitizeUrlHost(`https://${raw}`)?.host ?? null],
    ['a key', (raw: string) => keyOnly(raw)],
    ['a placeholder’s key', (raw: string) => unresolvedKey(`\${${raw}}`)],
  ] as [string, (raw: string) => string | null][])('kept as %s', (_what, clean) => {
    let kept = 0;
    fc.assert(
      fc.property(candidate, (raw) => {
        const out = clean(raw);
        if (out === null) return;
        kept += 1;
        for (const [what, has] of shapes) expect(has(out), `${JSON.stringify(out)} holds ${what}`).toBe(false);
        // And nothing hidden in it, whatever the script.
        expect(/[\s\p{C}\p{Default_Ignorable_Code_Point}]/u.test(out)).toBe(false);
      }),
      { numRuns: 3000, seed: 20261129 },
    );
    // Often enough to mean something.
    expect(kept).toBeGreaterThan(20);
  });
});

/**
 * The other way round: what an encoder makes of random bytes is never kept, whole, cut up by the
 * characters that join a name's words, or with a word in front of it.
 */
describe('an encoded value is never kept, however it is dressed', () => {
  // Bytes as an encoder is given them when the value is a secret: drawn evenly, not the few
  // repeated bytes a shrinking generator prefers, which no key is made of.
  const bytes = fc.tuple(fc.integer(), fc.integer({ min: 24, max: 48 })).map(([seed, length]) => {
    let state = seed >>> 0;
    return Uint8Array.from({ length }, () => {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) & 0xff;
    });
  });
  const hexOf = (data: Uint8Array) => Array.from(data, (byte) => byte.toString(16).padStart(2, '0')).join('');
  const base64Of = (data: Uint8Array) => btoa(String.fromCharCode(...data)).replace(/=+$/, '');
  const base64UrlOf = (data: Uint8Array) => base64Of(data).replace(/\+/g, '-').replace(/\//g, '_');
  const cut = (text: string, every: number, by: string) => (text.match(new RegExp(`.{1,${every}}`, 'g')) ?? []).join(by);
  const every = [sanitizeName, sanitizeChannel, sanitizeSymbol, (raw: string) => sanitizePathTemplate(`/hooks/${raw}`), (raw: string) => sanitizeHost(raw)?.host ?? null, keyOnly] as const;

  it('as hex: never, whole or cut up', () => {
    fc.assert(
      fc.property(bytes, fc.constantFrom('-', '_', '.', ':'), fc.integer({ min: 4, max: 8 }), fc.constantFrom('', 'x_', 'orders-', 'Token', 'key:'), (data, joiner, size, prefix) => {
        const encoded = hexOf(data);
        for (const dressed of [encoded, cut(encoded, size, joiner), `${prefix}${encoded}`, `${prefix}${cut(encoded, size, joiner)}`]) {
          for (const clean of every) expect(clean(dressed), dressed).toBeNull();
          expect(looksSecret(dressed), dressed).toBe(true);
        }
      }),
      { numRuns: 500, seed: 20261130 },
    );
  });

  // Base64 is letters and digits, as words are, so it is told from words by how it reads: its
  // mix of cases, its digits, its vowels. That is a judgement and not a proof, and this holds it
  // to how seldom it is wrong: not once in thousands of values left whole, and for a value cut up
  // and given a word in front, less than one time in a hundred.
  it.each([
    ['base64', base64Of],
    ['base64url', base64UrlOf],
  ] as const)('as %s: not once whole, and next to never dressed up', (_name, encode) => {
    let whole = 0;
    let dressedUp = 0;
    let tried = 0;
    fc.assert(
      fc.property(bytes, fc.constantFrom('-', '_', '.', ':'), fc.integer({ min: 4, max: 8 }), fc.constantFrom('x_', 'orders-', 'Token', 'key:'), (data, joiner, size, prefix) => {
        const encoded = encode(data);
        tried += 1;
        if (every.some((clean) => clean(encoded) !== null) || !looksSecret(encoded)) whole += 1;
        if ([cut(encoded, size, joiner), `${prefix}${encoded}`, `${prefix}${cut(encoded, size, joiner)}`].some((dressed) => every.some((clean) => clean(dressed) !== null))) dressedUp += 1;
      }),
      { numRuns: 4000, seed: 20261130 },
    );
    expect(whole).toBe(0);
    expect(dressedUp).toBeLessThan(tried * 0.01);
  });
});

/**
 * Every one of these runs on text a file controls. None may take more than time in proportion to
 * the text: doubled, the text takes about twice as long, never four times.
 */
describe('no sanitizer can be made to stall', () => {
  const hostile: [string, (n: number) => string][] = [
    ['spaces', (n) => ' '.repeat(n)],
    ['spaces around a name', (n) => `${' '.repeat(n)}orders${' '.repeat(n)}`],
    ['spaces then a letter, again and again', (n) => 'a '.repeat(n / 2)],
    ['newlines', (n) => '\n'.repeat(n)],
    ['tabs and newlines', (n) => '\t\n'.repeat(n / 2)],
    ['a near pair, again and again', (n) => 'key '.repeat(n / 4)],
    ['near placeholders', (n) => '${'.repeat(n / 2)],
    ['one long word', (n) => 'a'.repeat(n)],
    ['one long encoded run', (n) => 'aB3'.repeat(n / 3)],
    ['combining marks', (n) => `e${'\u0301'.repeat(n)}`],
    ['slashes', (n) => '/'.repeat(n)],
    ['dots and colons', (n) => '.:'.repeat(n / 2)],
  ];
  const all = [sanitizeName, sanitizeChannel, sanitizeSymbol, sanitizePathTemplate, sanitizeHost, sanitizeUrlHost, unresolvedKey, keyOnly, (raw: string) => isKept(raw, ['name', 'channel', 'symbol', 'pathTemplate', 'host', 'key']), looksSecret];
  const timeOf = (text: string): number => {
    const start = performance.now();
    for (const clean of all) clean(text);
    return performance.now() - start;
  };

  it.each(hostile)('on two million characters of %s', (_name, make) => {
    const small = make(1_000_000);
    const large = make(2_000_000);
    timeOf(make(1000));
    const once = Math.min(timeOf(small), timeOf(small));
    const twice = Math.min(timeOf(large), timeOf(large));
    // Linear, with room for a busy machine; the square would be four times, and minutes.
    expect(twice).toBeLessThan(Math.max(400, once * 4));
    expect(twice).toBeLessThan(3000);
  });
});

/**
 * What a Java project is made of, held to the same rules: its names are long, and a constant is
 * written beside the type that holds it. Each table has both sides: what is kept, and what has the
 * same outline and is not.
 */
describe('the names a Java project is made of', () => {
  it.each([
    ['OrderFulfilmentReconciliationScheduler'],
    ['AbstractPaymentAuthorizationCallbackHandler'],
    ['com.shop.orders'],
    ['com.shop.orders.internal.messaging'],
    ['payments-service'],
    ['spring-boot-starter-data-mongodb-reactive'],
    ['OrdersController.placeOrder'],
    ['paymentsRestClient'],
  ])('keeps the name %j', (raw) => {
    expect(sanitizeName(raw)).toBe(raw);
  });

  it.each([['orders.created.v1'], ['order-events'], ['shop.orders.order-created.v2.dlq'], ['payments.settled'], ['returns.requested'], ['erp/invoices'], ['priceChanged-out-0']])('keeps the topic or queue %j', (raw) => {
    expect(sanitizeChannel(raw)).toBe(raw);
  });

  it.each([['OrdersController#placeOrder'], ['OrderFulfilmentReconciliationScheduler#reconcileOutstandingOrders'], ['com.shop.orders.web'], ['spring.cloud.stream.bindings.priceChanged-out-0.destination'], ['BankConfig#ratesApi']])('keeps what a location points at: %j', (raw) => {
    expect(sanitizeSymbol(raw)).toBe(raw);
  });

  // A constant beside its type: each side is a name in its own case, and is judged as one.
  const CONSTANTS = ['Paths.ORDER', 'CatalogPaths.FEATURED', 'KafkaTopics.ORDER_CREATED', 'OrderEventsConfiguration.PAYMENT_AUTHORIZATION_COMPLETED_TOPIC', 'Topics.ORDERS_V2', 'com.shop.orders.messaging.KafkaTopics.ORDER_CREATED'];
  it.each(CONSTANTS.map((raw) => [raw]))('keeps the constant %j as the key of what was not found', (raw) => {
    expect(keyOnly(raw)).toBe(raw);
    expect(sanitizeSymbol(raw)).toBe(raw);
    expect(looksSecret(raw)).toBe(false);
    // And in the sentence that names it.
    expect(SPRING_READER.say('destinationConstant', [raw])).toBe(`Named by the constant ${raw}, which is not a string in the files read.`);
    expect(SPRING_READER.reads(`Its path is the constant ${raw}, which is not a string in the files read.`)).toBe(true);
  });

  // The same outline with a value in it: a word, a dot, and what is not a word.
  it.each([
    // A key by its own form, wherever it stands.
    ['Key.AKIAIOSFODNN7EXAMPLE'],
    ['Stripe.sk_' + 'live_4eC39HqLyjWDarjtT1zdp7dc'],
    // Capitals and digits, as an encoder writes them.
    ['Session.XK7Q2M9PL4ZT8VB3NW6R5YC'],
    ['Session.XK7Q_2M9P_L4ZT_8VB3_NW6R_5YCA'],
    // Capitals with nothing of a word in them.
    ['Token.QWRTPLMNBVCXZSDFGHJKLMNB'],
    ['Token.QWRT_PLMN_BVCX_ZSDF_GHJK_LMNB'],
    // Not a constant after the dot: mixed case is judged run together, as it always was.
    ['Credentials.dGhpc2lzYXNlY3JldHZhbHVl'],
    ['Aa.BbCcDdEeFfGgHhIiJjKkLlMm'],
    // A constant that does not end there is one piece of something longer.
    ['Token.QWRT-PLMN-BVCX-ZSDF-GHJK-LMNB'],
    ['Token.XKCD.QWRT.PLMN.BVCX.ZSDF.GHJK'],
    ['Token.XKCD:QWRT:PLMN:BVCX:ZSDF:GHJK'],
    // Hex is hex in any dress.
    ['Digest.DEADBEEF0123456789ABCDEF0123'],
    ['Digest.DEAD_BEEF_A1B2_C3D4_E5F6_A7B8_C9D0'],
  ])('refuses %j, which only looks like one', (raw) => {
    expect(keyOnly(raw)).toBeNull();
    expect(sanitizeName(raw)).toBeNull();
    expect(sanitizeSymbol(raw)).toBeNull();
    expect(looksSecret(raw)).toBe(true);
    expect(SPRING_READER.say('destinationConstant', [raw])).toBeNull();
    expect(SPRING_READER.reads(`Named by the constant ${raw}, which is not a string in the files read.`)).toBe(false);
  });

  it('holds an encoded value given a type in front to what it is held to with nothing in front', () => {
    // Deterministic: the same values every run.
    let state = 20261129;
    const next = (bound: number): number => {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) % bound;
    };
    const make = (alphabet: string, length: number): string => Array.from({ length }, () => alphabet[next(alphabet.length)]).join('');
    const cut = (text: string, every: number, by: string): string => (text.match(new RegExp(`.{1,${every}}`, 'g')) ?? []).join(by);
    const every = [sanitizeName, sanitizeChannel, sanitizeSymbol, keyOnly];
    let kept = 0;
    let dressedOnly = 0;
    const tried = 4000;
    for (let round = 0; round < tried; round += 1) {
      // Base64's alphabet without its signs, and base32's: what a token or a key is written in.
      const value = make(round % 2 === 0 ? 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789' : 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567', 24 + next(25));
      const pieces = cut(value, 4 + next(5), ['-', '_', '.', ':'][next(4)]!);
      const bare = every.some((clean) => clean(pieces) !== null);
      const dressed = every.some((clean) => clean(`${['Token', 'Config', 'ApiKeys', 'Session'][next(4)]}.${pieces}`) !== null);
      if (dressed) kept += 1;
      if (dressed && !bare) dressedOnly += 1;
    }
    // Next to never kept, and a type in front buys next to nothing over the value on its own.
    expect(kept).toBeLessThan(tried * 0.01);
    expect(dressedOnly).toBeLessThan(tried * 0.005);
  });

  it.each([
    ['GET', '/api/v1/orders/{id}', 'GET /api/v1/orders/{id}'],
    ['POST', '/api/v1/orders', 'POST /api/v1/orders'],
    ['DELETE', '/orders/:id/cancel', 'DELETE /orders/{id}/cancel'],
    ['PATCH', '/orders/{id:[0-9]+}', 'PATCH /orders/{id}'],
    ['ANY', '/', 'ANY /'],
    ['GET', '/files/**', 'GET /files/{*}'],
  ])('names an endpoint %s %s', (method, path, kept) => {
    expect(sanitizeEndpoint(method, path)).toBe(kept);
    // And a fact may be called it: the two rules agree on what an endpoint's name is.
    expect(nameAllowed('entry-point', kept, 'resolved')).toBe(true);
  });

  it.each([
    ['get', '/orders'],
    ['TRACE', '/orders'],
    ['CONNECT', '/orders'],
    ['GET ', '/orders'],
    ['GET\n', '/orders'],
    ['', '/orders'],
    ['GET /a HTTP/1.1\r\nHost:', '/orders'],
    ['GET', 'orders'],
    ['GET', '/orders?page=2'],
    ['GET', '/orders#top'],
    ['GET', '/orders/../admin'],
    ['GET', '/orders/ghp_16C7e42F292c6912E7710c838347Ae178B4a'],
    ['GET', '/hooks/3f2504e04f8911d39a0c0305e82c3301'],
    ['GET', '/orders password=hunter2'],
    ['GET', '${api.prefix}/orders'],
    ['GET', 42],
    [undefined, '/orders'],
    ['GET', `/${'a'.repeat(400)}`],
  ])('refuses the endpoint %j %j whole', (method, path) => {
    expect(sanitizeEndpoint(method, path)).toBeNull();
  });

  it('keeps a wildcard the way it wrote it: a path with one reads the same a second time', () => {
    for (const raw of ['/files/**', '/files/*', '/files/{*}', '/files/{*rest}', '/a/*/b/**']) {
      const once = sanitizePathTemplate(raw)!;
      expect(once, raw).not.toBeNull();
      expect(sanitizePathTemplate(once), raw).toBe(once);
      expect(isKept(once, ['pathTemplate']), raw).toBe(true);
    }
    expect(sanitizePathTemplate('/files/**')).toBe('/files/{*}');
    expect(sanitizePathTemplate('/files/{*rest}')).toBe('/files/{rest}');
    // Still only whole: a star inside a part is not a wildcard.
    for (const raw of ['/files/a*', '/files/{**}', '/files/{*}x', '/files/{* }']) expect(sanitizePathTemplate(raw), raw).toBeNull();
  });

  it('knows the same methods a fact’s name is held to', () => {
    for (const method of HTTP_METHODS) expect(nameAllowed('entry-point', `${method} /orders`, 'resolved'), method).toBe(true);
    for (const method of ['TRACE', 'get', 'FETCH']) expect(nameAllowed('entry-point', `${method} /orders`, 'resolved'), method).toBe(false);
  });

  it.each([
    ['0 0 3 * * *', '0 0 3 * * *'],
    ['*/5 * * * *', '*/5 * * * *'],
    ['0 0/30 8-18 ? * MON-FRI', '0 0/30 8-18 ? * MON-FRI'],
    ['0 0 12 1W * ?', '0 0 12 1W * ?'],
    ['0 15 10 ? * 6#3 2026', '0 15 10 ? * 6#3 2026'],
    ['  0   0 3 * * *  ', '0 0 3 * * *'],
    ['@daily', '@daily'],
    ['@hourly', '@hourly'],
  ])('keeps the cron expression %j', (raw, kept) => {
    expect(sanitizeCron(raw)).toBe(kept);
    expect(sanitizeCron(kept)).toBe(kept);
    // An attribute may hold one; a name, a channel or a key may not.
    expect(isKept(kept, ['cron'])).toBe(true);
    expect(isKept(kept, ['name', 'channel', 'key', 'symbol', 'host', 'pathTemplate'])).toBe(kept.startsWith('@') && !kept.includes(' ') ? isKept(kept, ['name']) : false);
  });

  it.each([
    ['${reports.cron}'],
    ['#{@schedule.cron}'],
    ['0 0 3 * *; rm -rf /'],
    ['0 0 3 * * * * *'],
    ['0 0 3'],
    ['every five minutes please now'],
    ['0 0 3 * * password=hunter2'],
    ['0 0 3 * * sk_' + 'live_4eC39HqLyjWDarjt'],
    ['0 0 3 * * ghp_16C7e42F292c6912E77'],
    ['a1b2c3d4e5f6a7b8c9d0e1f2 0 3 * *'],
    ['0 0 3 * * https://example.invalid'],
    ['0 0 3 * * "MON"'],
    ['0 0 3 * *\n* *'],
    ['@reboot'],
    ['@every 5m'],
    [`${'0 '.repeat(80)}`],
    [42],
    [undefined],
  ])('refuses %j as a cron expression', (raw) => {
    expect(sanitizeCron(raw)).toBeNull();
  });
});

describe('the port an address of the web implies', () => {
  it('is said when the address says none, for http, https, ws and wss only', () => {
    expect(sanitizeUrlHost('http://pay.example.net/v1')).toEqual({ host: 'pay.example.net', port: 80 });
    expect(sanitizeUrlHost('HTTPS://pay.example.net')).toEqual({ host: 'pay.example.net', port: 443 });
    expect(sanitizeUrlHost('https://pay.example.net:8443')).toEqual({ host: 'pay.example.net', port: 8443 });
    expect(sanitizeUrlHost('wss://events.example.net')).toEqual({ host: 'events.example.net', port: 443 });
    expect(sanitizeUrlHost('amqp://broker.example.net')).toEqual({ host: 'broker.example.net' });
  });
});
