/**
 * The library worker's thread (`client.ts` starts it by address, so nothing imports this module).
 * It holds the library's search index and reads diagrams for it, so neither the words of a whole
 * library nor the work of reading it ever sit on the page's main thread.
 */

import type { FromWorker, Port, ToWorker } from './protocol';
import { serveLibrary } from './serve';

serveLibrary(self as unknown as Port<ToWorker, FromWorker>);
