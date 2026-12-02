/**
 * The library worker's thread (`client.ts` starts it by address, so nothing imports this module).
 * It holds the library's search index and reads diagrams for it, so neither the words of a whole
 * library nor the work of reading it ever sit on the page's main thread.
 */

import { createOffscreenMeasurer, setMeasurer } from '../render/text/measure';
import type { FromWorker, Port, ToWorker } from './protocol';
import { serveLibrary } from './serve';

// Previews measure text as the canvas does. Where this worker can't, it draws none: a tile keeps
// its silhouette rather than show words laid out with widths the canvas would not use.
const measurer = createOffscreenMeasurer();
setMeasurer(measurer);
serveLibrary(self as unknown as Port<ToWorker, FromWorker>, undefined, { renders: measurer !== null });
