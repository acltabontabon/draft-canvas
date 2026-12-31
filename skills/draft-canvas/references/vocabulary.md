# From code to Draft Canvas words

How to name what you found in a repository with the element types and relationship meanings Draft
Canvas draws natively. `get_capabilities` is the authority; this is the short version, with the code
signals that point to each one.

## Element types

| You found | `type` | `technology` example |
| --- | --- | --- |
| What people use in a browser: a site, an SPA, a Next.js app, an admin portal | `web-app` | `React` · `Next.js 15` |
| What people use on a phone or tablet | `mobile-app` | `SwiftUI` · `React Native` · `Flutter` |
| An HTTP/gRPC/GraphQL backend whose job is serving an API | `api` | `Spring Boot 3` · `FastAPI` · `Go` |
| A process that consumes a queue/stream or runs background jobs | `worker` | `Celery` · `Sidekiq` · `Node.js` |
| A change data capture, source or sink connector (a `connector.class`, a Debezium server) | `worker`, named as the connector it is; in a `cluster` group when its Kafka Connect or MSK Connect runtime is drawn | `Debezium` |
| Cron, scheduled tasks, `@Scheduled`, Celery beat, CronJob | `scheduler` | `Kubernetes` |
| Ingress, API gateway, BFF router: authenticates and routes by path | `gateway` | `Kong` · `AWS API Gateway` |
| Something that spreads requests across instances of one service | `load-balancer` | `HAProxy` · `AWS ALB` |
| A reverse or forward proxy, CDN, service-mesh sidecar | `proxy` | `NGINX` · `Envoy` · `Cloudflare` |
| A connection pooler or database proxy, between services and their database (`pgbouncer`, `proxysql`, an `aws_db_proxy`) | `database-proxy` | `PgBouncer` · `Amazon RDS Proxy` · `ProxySQL` |
| A firewall or WAF: rules on which traffic may pass | `firewall` | `AWS WAF` · `Azure Firewall` |
| A serverless function: Lambda, Cloud Functions, an edge function | `function` | `AWS Lambda` |
| A machine or VM, when the machine is the point (what runs on it is a `service`) | `server` | `Amazon EC2` |
| The public network, when crossing it is part of the story | `internet` | |
| Any other deployable of this system | `service` | |
| A system you call but don't own (Stripe, Auth0, a partner API, another team's service) | `external-system` | `Stripe` |
| PostgreSQL, MySQL, SQL Server, Oracle, SQLite | `sql-database` | `PostgreSQL 16` |
| MongoDB, DynamoDB, Cassandra, Firestore, Cosmos DB | `nosql-database` | `MongoDB 7` |
| Redis/Memcached used as a cache | `cache` | `Redis 7` |
| S3, GCS, Azure Blob, MinIO | `object-storage` | `Amazon S3` |
| Elasticsearch, OpenSearch, Meilisearch, Algolia (yours) | `search-index` | `OpenSearch` |
| A shared volume or file drop | `file-system` | `NFS` · `EFS` |
| SQS, RabbitMQ queue, Azure Service Bus queue, BullMQ/Sidekiq queue | `queue` | `Amazon SQS` |
| SNS, a RabbitMQ fanout exchange, Google Pub/Sub topic, EventBridge bus | `topic` | `Amazon SNS` |
| Kafka/Kinesis/Redpanda topic, Redis Streams (retained log) | `stream`, in a `cluster` group when the broker is drawn | `Kafka`; none inside a cluster |
| A dead-letter queue/topic | `dead-letter-queue` | `Amazon SQS` |
| End users, admins, operators | `person` (`user-group` for a team) | |
| A partner or provider that *starts* interactions (a webhook sender) | `external-actor` | |
| A device that talks to the system (POS terminal, IoT sensor) | `device` | |
| An AI agent, assistant or chatbot that acts on the system (an MCP client, a support bot) | `ai-agent` | `Claude` · `MCP client` |
| A controller, handler, use case, domain module inside one container | `component` | `Spring` · `Express` |
| A package/module boundary in a modular monolith | `module` | |
| A repository/gateway/client class that adapts to infrastructure | `adapter` | `Hibernate` · `Stripe` |
| An interface the core defines and adapters implement | `port` | `Java` |
| A config file, env vars or feature flags, when what is configured is the point | `config` | `YAML` |
| An API key, token or private key a service is handed | `secret` | `Vault` |
| A TLS/mTLS certificate or CA a service presents or trusts | `certificate` | `X.509` |
| A shared library, SDK or container image several things are built with | `package` | `npm` · `Docker` |
| An OpenAPI description, protobuf file or event schema that sides agree on | `schema` | `OpenAPI` · `Protobuf` |
| An IAM role, RBAC rule or network policy that grants or denies | `policy` | `AWS IAM` · `Open Policy Agent` |
| A trained model a service loads and runs (a classifier, embeddings, model weights) | `model` | `PyTorch` · `ONNX` |
| Any other file that matters to the story (an export, a report, a Dockerfile) | `file` | `CSV` |
| The point where a path leaves this part of the diagram to carry on elsewhere ("continues at A") | `junction` with a `link` | |

Redis is the usual trap: used with `GET/SET/EXPIRE` in front of another store it is a `cache`; when it
is the only place the data lives (a cart, sessions kept nowhere else) it is the store itself — a
`nosql-database` with `technology: "Redis"`; used for BullMQ/Sidekiq/RQ it is the broker behind a
`queue`; with `XADD`/`XREAD` it is a `stream`. Draw what the code does with it, and give it one
element per role it plays.

A local SQLite file in a CLI is still a `sql-database`. An ORM (Prisma, SQLAlchemy, Hibernate) is not
an element — it is the `technology` of the component that uses it, or of the adapter.

## Relationship meanings

Leave `semantic` out and the app infers it from the two element types, as the editor does — that is
right most of the time. Set it when the code says something more specific:

| Code does | from → to | `semantic` | `kind` |
| --- | --- | --- | --- |
| HTTP/REST call | service → service/external | `http` | `sync` |
| gRPC call | service → service | `grpc` | `sync` |
| Sends a command message to one handler | service → queue | `command` | `async` |
| Publishes an event | service → topic/stream | `publishes` | `event` |
| A topic delivers to a subscriber | topic → service | `deliversTo` | `event` |
| A topic feeds per-consumer queues | topic → queue | `fansOut` | |
| A worker pulls from its queue | queue → worker | `consumes` | `async` |
| Reads / writes / both | service → store | `reads` · `writes` · `readsWrites` | |
| Evicts cache entries | service → cache | `invalidates` | |
| Searches / indexes | service → search-index | `searches` · `indexes` | |
| Moves data between stores (ETL, replication, CDC) | store → store | `ingests` · `replicates` · `cdc` · `transforms` | |
| A connector reads a database's change log | store → worker | `cdc` | |
| Opens its connections at a pooler, which holds the few to the database | service → database-proxy → store | leave it out | |
| Dead-letters messages its consumer keeps rejecting (SQS redrive, RabbitMQ DLX, Service Bus) | queue → dead-letter-queue | `deadLetters` (+ `deliveryAttempts`) | |
| Parks a record it can't process (stream consumers only) | worker → dead-letter-queue | `deadLetters` (+ `deliveryAttempts`) | |
| A scheduler starts a job | scheduler → worker/service | `triggers` | |
| A gateway routes a path | gateway → service | `routes` | |
| An in-process call between modules | component → component | `uses` | |
| An adapter implements a port | adapter → port | `implements` | |
| Undoes an earlier step (saga) | service → service | `compensates` | `failure` |
| A webhook or callback | external → service | `http` | `callback` |
| A person prompts an AI agent, or hands it a task | person → ai-agent | `asks` · `delegates` | |
| An orchestrating agent hands work to a sub-agent | ai-agent → ai-agent | `delegates` | |
| A bot hands a case to a person, or asks for approval | ai-agent → person | `escalates` · `asks` | |
| An agent retrieves from a store or vector index | ai-agent → store/search-index | `reads` · `searches` | |
| An email, push or alert reaches someone | service → person/device | `notifies` | |
| A webhook or schedule starts an agent | service/scheduler → ai-agent | `triggers` | |
| A retry or fallback path | any | as the call | `retry` · `fallback` |
| A path held in reserve for a standby | any | as the call it stands in for | `failover` |

A dead-letter queue hangs off the queue whose messages it parks — never a topic, and not the worker
that consumes the queue. Under a topic, draw each subscriber's own queue (topic → queue `fansOut` →
worker `consumes`) and dead-letter from that queue; only a stream's consumer parks its own records.

`response` on a synchronous call draws its reply line: `true`, or a label such as `"201 Order"`. Use
it on the main path's key calls, not everywhere. `condition` adds a short guard under the label
("amount > 0", "if cache miss").

One ordinary relationship per direction between two elements. When a caller both reads and writes,
that is one `readsWrites`, not two lines. Multiple `compensates` recovery actions may share a direction.
To associate one with the call it undoes, set its `compensationFor` to that call's relationship id.
`compensationName` names the business action; `label` names its operation. Set
`compensationProtocol` to `http`, `calls` or `grpc` when known. Use `compensationVisible: false` only
when the person wants the recovery line folded on the canvas.

Not every meaning fits every pair: a gateway `routes` to a service rather than `grpc`, a topic
`deliversTo` its subscribers rather than being `consumes`d. A meaning the pair doesn't offer is
replaced on create with an advisory, and a `consumes` or `reads` sent from a service to a topic is
drawn from the topic, which is what it means; `check_diagram.py` warns first, naming the ones that fit.

**Event or command?** Name it by what the message means in the code, not by the broker's routing:
`OrderPlaced` (something that happened, past tense, any number of listeners) is an event — `publishes`
to a `topic` or `stream`; `MakeDrink` (do this, one handler) is a command — `command` to a `queue`.
A RabbitMQ direct exchange bound to one queue per consumer is still a queue per consumer; a fanout or
topic exchange that several services each bind their own queue to is a `topic` that `fansOut` to
those queues.

## Labels that read well

- **Elements:** Title Case, the name people say: "Orders API", "Checkout Web", "Payments Worker". Not
  the repository folder (`orders-svc-v2`), and never the technology — that has its own field.
  Ideally ≤ 24 characters.
- **Technology:** one product's own name, optionally with a version — "Spring Boot 3", "PostgreSQL 16"
  — which the canvas draws with its logo. A list ("Node.js, Fastify") or a qualified name ("Stripe
  API") shows a plain mark and draws an advisory; the rest belongs in the description.
- **Descriptions:** one sentence, a verb first, ≤ 90 characters: "Takes orders and reserves stock."
- **Relationships:** a verb phrase from the caller's side, ≤ 32 characters: "Places order",
  "Publishes OrderPlaced", "Reads product prices", "Charges card". Name the message or event when the
  code names it.
- **Flow step captions:** what happens at that step in this request, ≤ 80 characters, present tense:
  "Validates the cart and reserves stock for each line."
- **Groups:** the system's or domain's name, as people say it: "Storefront Platform", "Payments".
- **Colour:** leave elements neutral. A flow takes one accent (`teal`, `blue`, `violet`, `amber`,
  `rose`, `green`); failure variants read well in `rose` or `amber`.
