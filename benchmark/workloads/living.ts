/**
 * A diagram with a connected source that reads differently, for whatever needs Living Architecture
 * on a real page: the interaction benchmark's review scenarios, the browser journey and the guide's
 * screenshots.
 *
 * It is made the way a person makes one. The shop (the Spring Boot project the readers' own tests
 * read) is read once and its overview drawn from that reading, as the Sources panel draws it. Then
 * the shop is changed (a store taken out, a topic added) and read again. The page is handed the
 * diagram and the two readings as snapshot files, through "Import a snapshot…": the first becomes
 * what was reviewed, the second what the source reads as now, and the records between them are the
 * app's own. Nothing is put into the page's stores.
 */

import { applyUpdate } from '../../src/agent/patch';
import { overviewOf, projectDiscovery } from '../../src/agent/discovered';
import { discover, memoryReader, PROVIDERS, snapshotText, type Snapshot } from '../../src/discovery';
import { createDocument } from '../../src/document/factory';
import { withSources } from '../../src/document/sources';
import type { DraftDocument } from '../../src/document/types';
import { fixture } from '../../tests/discovery/spring-support';

export const LIVING_SOURCE = { id: 'src_shop', name: 'shop' };

const ORDER_EMAILS = 'notifications/src/main/java/com/shop/notifications/email/OrderEmails.java';
const PAYMENTS_BUILD = 'payments-service/build.gradle.kts';
const PAYMENTS_SETTINGS = 'payments-service/src/main/resources/application.properties';

/** The shop with Mongo taken out of the payments service and a topic the notifications now listen to. */
function changed(files: Record<string, string>): Record<string, string> {
  return {
    ...files,
    [PAYMENTS_BUILD]: files[PAYMENTS_BUILD]!.replace('    implementation("org.springframework.boot:spring-boot-starter-data-mongodb")\n', ''),
    [PAYMENTS_SETTINGS]: files[PAYMENTS_SETTINGS]!.replace('spring.data.mongodb.uri=mongodb://payments-mongo.internal:27017/payments\n', ''),
    [ORDER_EMAILS]: files[ORDER_EMAILS]!.replace('    @KafkaListener(topics = "payments.settled"', '    @KafkaListener(topics = "fraud.flagged.v1", groupId = "notifications")\n    public void flagged(String orderId) {\n    }\n\n    @KafkaListener(topics = "payments.settled"'),
  };
}

const read = (files: Record<string, string>, previous?: Snapshot): Promise<Snapshot> =>
  discover(memoryReader(files), { source: LIVING_SOURCE, providers: PROVIDERS, ...(previous ? { previous } : {}) });

export interface LivingWorkload {
  /** The diagram: the shop's overview, and `onto`'s shapes when it was given one. */
  document: DraftDocument;
  /** The reading the diagram was drawn from, and the later one, as the files "Import a snapshot…" takes. */
  reviewed: string;
  current: string;
  /** How many shapes of the diagram cite the source. */
  cited: number;
}

/**
 * The shop's overview, drawn from its first reading. With `onto`, drawn beside that diagram's
 * shapes, clear of them, so a review is measured on a diagram of that size.
 */
export async function buildLivingWorkload(onto?: DraftDocument): Promise<LivingWorkload> {
  const files = fixture('shop');
  const reviewed = await read(files);
  const current = await read(changed(files), reviewed);
  let shop = withSources(createDocument('Shop'), [LIVING_SOURCE]);
  const projection = projectDiscovery(shop, reviewed, { facts: overviewOf(reviewed), links: reviewed.links.map((link) => link.id) });
  for (const request of projection.requests) shop = applyUpdate(shop, request.view, request.ops, undefined).file;
  const cited = shop.nodes.filter((node) => (node.evidence ?? []).length > 0).length;
  const texts = { reviewed: snapshotText(reviewed), current: snapshotText(current), cited };
  if (!onto) return { document: shop, ...texts };

  // Beside what is there: to the right of every shape, level with the top.
  const right = Math.max(...onto.nodes.map((node) => node.x + node.width));
  const top = Math.min(...onto.nodes.map((node) => node.y));
  const left = Math.min(...shop.nodes.map((node) => node.x));
  const above = Math.min(...shop.nodes.map((node) => node.y));
  const dx = right + 400 - left;
  const dy = top - above;
  const taken = new Set([...onto.nodes.map((node) => node.id), ...onto.edges.map((edge) => edge.id)]);
  if (shop.nodes.some((node) => taken.has(node.id)) || shop.edges.some((edge) => taken.has(edge.id))) throw new Error('The shop and the diagram it is drawn beside share an id.');
  return {
    document: {
      ...onto,
      sources: [LIVING_SOURCE],
      nodes: [...onto.nodes, ...shop.nodes.map((node) => ({ ...node, x: node.x + dx, y: node.y + dy }))],
      edges: [...onto.edges, ...shop.edges],
    },
    ...texts,
  };
}
