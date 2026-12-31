import { CLUSTER_PRODUCTS } from '../document/boundaryKinds';

/**
 * Products `technologyKind.ts` knows the shape of but the logo catalog has no mark for (it carries
 * no AWS or Azure service logos). Spelled the way they should read on the shape; each has to be a
 * name that table recognises, which `tests/shape-picker.test.tsx` holds it to.
 */
export const UNLISTED_TECHNOLOGIES = [
  'Amazon S3', 'Amazon SQS', 'Amazon SNS', 'Amazon DynamoDB', 'Amazon Kinesis', 'Amazon EventBridge', 'Amazon RDS',
  'Amazon Redshift', 'Amazon MSK', 'Amazon ElastiCache', 'Amazon OpenSearch', 'Amazon API Gateway', 'AWS Glue',
  'Azure Service Bus', 'Azure Event Hubs', 'Azure Event Grid', 'Azure Cosmos DB', 'Azure Blob Storage', 'Azure Synapse',
  'Azure API Management', 'Application Load Balancer', 'Network Load Balancer', 'Amazon CloudFront', 'Google Pub/Sub', 'Google Cloud Storage', 'Google Cloud SQL', 'Google BigQuery', 'Google Dataflow',
  'Amazon Aurora', 'Amazon EFS', 'Amazon DocumentDB', 'Amazon Neptune', 'Amazon MQ', 'AWS DMS', 'AWS AppSync', 'Azure SQL',
  'Azure Files', 'Azure Front Door', 'Debezium', 'Redpanda', 'Pinecone', 'Weaviate', 'pgvector', 'NATS JetStream',
  'AWS Lambda', 'Azure Functions', 'Google Cloud Functions', 'Cloudflare Workers', 'AWS WAF', 'Azure Firewall', 'Google Cloud Armor',
  'Amazon EC2', 'Google Compute Engine', 'Azure Virtual Machines', 'React Native', 'SwiftUI',
  'PgBouncer', 'Amazon RDS Proxy', 'ProxySQL', 'PgCat', 'Pgpool-II', 'MariaDB MaxScale', 'MySQL Router', 'Cloud SQL Auth Proxy',
  'Cloudflare Hyperdrive',
];

const plain = (text: string) => text.toLowerCase().split(/[^a-z0-9.+#/]+/).filter(Boolean);

/**
 * Whether a name answers what was typed: every word typed begins a word of the name, in order.
 * "amazon msk" is Amazon MSK and not every product whose first word is Amazon, which is what
 * matching on the first word alone found. A query that has gone on past the name ("amazon msk orders")
 * is about something else.
 */
export function answersName(name: string, query: string): boolean {
  const typed = plain(query);
  if (typed.length === 0) return false;
  let at = 0;
  for (const word of plain(name)) if (at < typed.length && word.startsWith(typed[at]!)) at += 1;
  return at === typed.length;
}

/** Products the logo catalogue has no mark for, by what was typed: what Details offers beside the logos. */
export function unlistedProducts(query: string): string[] {
  return UNLISTED_TECHNOLOGIES.filter((name) => answersName(name, query));
}

/** The products a cluster can be, by what was typed. All of them for nothing typed. */
export function clusterProducts(query: string): string[] {
  const typed = query.trim().toLowerCase();
  // "Broker" is what a messaging cluster is made of, and no product is called it.
  const broker = typed.length > 3 && ('broker'.startsWith(typed) || 'message broker'.startsWith(typed));
  return CLUSTER_PRODUCTS.filter((product) => !typed || (broker && product.members === 'broker') || answersName(product.name, typed) || product.aliases.some((alias) => alias.startsWith(typed))).map((product) => product.name);
}
