import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { keyOnly, looksSecret, own, sanitizeChannel, sanitizeHost, sanitizeName, sanitizePathTemplate, sanitizeSymbol, sanitizeUrlHost, unresolvedKey } from '../../src/discovery/sanitize';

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
  'token:abc123',
  'password:hunter2',
  'secret:value',
  'api-key:abc',
  'bearer:abcdef',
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
  'a'.repeat(32),
  'AbstractAnnotationConfigDispatcherServletInitializer',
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
    expect(sanitizeUrlHost('https://api.example.com/v1/orders?page=2&key=abc#top')).toEqual({ host: 'api.example.com' });
    expect(sanitizeUrlHost('postgres://db.internal:5432/orders')).toEqual({ host: 'db.internal', port: 5432 });
    expect(sanitizeUrlHost('redis://cache')).toEqual({ host: 'cache' });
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

  const shapes: [string, RegExp][] = [
    ['an assignment with a value', /=\S{12,}/],
    ['an address that signs in', /:\/\/[^/\s:@]+:[^/\s@]+@/],
    ['32 or more hex digits', /[0-9a-fA-F]{32,}/],
    ['32 or more base64 characters', /[A-Za-z0-9+/=]{32,}/],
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
        for (const [what, shape] of shapes) expect(shape.test(out), `${JSON.stringify(out)} holds ${what}`).toBe(false);
        // And nothing hidden in it, whatever the script.
        // eslint-disable-next-line no-control-regex
        expect(/[\s\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u2028-\u202f\u2060-\u206f\ufeff]/.test(out)).toBe(false);
      }),
      { numRuns: 3000, seed: 20261129 },
    );
    // Often enough to mean something.
    expect(kept).toBeGreaterThan(20);
  });
});
