/**
 * Writes the files `evidence-lens.spec.ts` brings into the page: the shop's overview as a diagram,
 * and two readings of the shop as the snapshot files "Import a snapshot…" takes
 * (`benchmark/workloads/living.ts`). Kept as files because a browser journey cannot import the
 * readers; made again with:
 *
 *   npx tsx e2e/fixtures/living/regen.ts
 */

import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { serializeDocument } from '../../../src/export/project';
import { buildLivingWorkload } from '../../../benchmark/workloads/living';

const work = await buildLivingWorkload();
const here = import.meta.dirname;
writeFileSync(join(here, 'shop.draftcanvas'), serializeDocument(work.document));
writeFileSync(join(here, 'reviewed.json'), work.reviewed);
writeFileSync(join(here, 'current.json'), work.current);
