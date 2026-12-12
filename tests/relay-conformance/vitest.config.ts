import { readFileSync } from 'node:fs';
import { defineConfig } from 'vitest/config';

const version = (JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string }).version;

/**
 * The relay conformance suite, apart from `npm test`: it runs a real relay (`RELAY_BIN`, or the one
 * `relay/` builds) over real sockets, in Node rather than jsdom. `npm run relay:conformance`.
 */
export default defineConfig({
  // What the app's own build defines, for the client code these tests run: a web build, no build-time relay or policy.
  define: {
    __DESKTOP__: 'false',
    __APP_VERSION__: JSON.stringify(version),
    __COLLAB_RELAY__: JSON.stringify(''),
    __COLLAB_POLICY__: JSON.stringify(''),
  },
  test: {
    include: ['tests/relay-conformance/**/*.conformance.ts'],
    environment: 'node',
    testTimeout: 20_000,
    hookTimeout: 20_000,
    fileParallelism: false,
  },
});
