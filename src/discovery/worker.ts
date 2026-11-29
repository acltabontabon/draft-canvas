/**
 * The worker thread a discovery run happens on (`src/sources/discoveryClient.ts` starts it), so
 * reading a large source never holds the editor still, and so the providers and the parser they
 * bring load here and never in the editor's own bundle.
 *
 * One parse cache for the life of the thread: a worker the page keeps between runs parses again
 * only the Java and build files whose text changed. It goes when the worker is ended.
 */

import { createParseCache } from './cache';
import type { FromWorker, Port, ToWorker } from './protocol';
import { PROVIDERS } from './providers';
import { serveDiscovery } from './serve';

serveDiscovery(self as unknown as Port<ToWorker, FromWorker>, PROVIDERS, { cache: createParseCache() });
