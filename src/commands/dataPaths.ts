import { changesRead, directCallers, proxiesFor, proxiesOf, reachesDatabase, takesProxy } from '../document/databaseProxy';
import { displayNameFor } from '../document/factory';
import type { DraftEdge, DraftNode } from '../document/types';
import { count } from '../lib/plural';
import type { Command, CommandContext } from './types';

/**
 * What stands between a service and its database, and what takes a database's changes onwards. Each
 * is offered from the shape or the connector it is about, only while it would do something, and
 * draws the relationship it is named for: nothing here opens a form.
 *
 * A connector in these names is the thing Kafka Connect runs, never an arrow on the canvas, so every
 * title says which one it means.
 */

/** Kinds of Data Store whose own change log is a thing people read. */
const HAS_CHANGE_LOG = new Set<DraftNode['databaseKind']>(['sql', 'nosql']);

/**
 * A database's next neighbours. Its tiles wait until the shape says what sort of database it is: a
 * plain Data Store is offered them on right-click and by name, and looks as it always did.
 */
export function databaseCommands(ctx: CommandContext, node: DraftNode): Command[] {
  if (!takesProxy(node)) return [];
  const { document } = ctx.editor;
  const commands: Command[] = [];
  if (proxiesOf(document, node.id).length === 0) {
    const callers = directCallers(document, node.id).length;
    commands.push({
      id: 'add-pooler',
      title: 'Add connection pooler',
      group: 'selection',
      keywords: ['pgbouncer', 'pool', 'pooling', 'database proxy', 'db proxy', 'rds proxy', 'proxysql', 'share connections'],
      hint: callers > 0 ? `${count(callers, 'caller')} will connect through it` : 'What callers connect through',
      ...(node.databaseKind === 'sql' ? { primary: true } : {}),
      run: (inner) => inner.editor.addPooler(node.id),
    });
  }
  if (!changesRead(document, node.id)) {
    commands.push({
      id: 'add-cdc-connector',
      title: 'Add CDC connector',
      group: 'selection',
      keywords: ['change data capture', 'debezium', 'cdc', 'change log', 'replication slot', 'wal', 'binlog', 'outbox', 'kafka connect'],
      hint: 'Reads its change log',
      ...(HAS_CHANGE_LOG.has(node.databaseKind) ? { primary: true } : {}),
      run: (inner) => inner.editor.addCompanion(node.id, { type: 'service', serviceKind: 'worker', text: 'CDC Connector' }, 'Add CDC connector'),
    });
  }
  commands.push({
    id: 'add-source-connector',
    title: 'Add source connector',
    group: 'selection',
    keywords: ['kafka connect', 'jdbc', 'ingest', 'extract', 'pipeline'],
    hint: 'Queries it, and passes on what it finds',
    run: (inner) => inner.editor.addCompanion(node.id, { type: 'service', serviceKind: 'worker', text: 'Source Connector' }, 'Add source connector'),
  });
  return commands;
}

/** What takes a topic's messages somewhere else without a service in between. In the palette only: a consumer is what a topic most often wants. */
export function sinkConnectorCommand(node: DraftNode): Command {
  return {
    id: 'add-sink-connector',
    title: 'Add sink connector',
    group: 'selection',
    keywords: ['kafka connect', 'export', 'load', 'deliver', 'pipeline', 'warehouse'],
    hint: 'Writes what arrives to another store',
    run: (inner) => inner.editor.addCompanion(node.id, { type: 'service', serviceKind: 'worker', text: 'Sink Connector' }, 'Add sink connector'),
  };
}

/**
 * For a service's connector to a database: through a proxy that already stands in front of it, or a
 * pooler of its own. The first proxy keeps the plain id, which is the one the right-click menu shows.
 */
export function databaseConnectorCommands(ctx: CommandContext, edge: DraftEdge): Command[] {
  const { document } = ctx.editor;
  if (!reachesDatabase(document, edge)) return [];
  const existing = proxiesFor(document, edge).map(
    ({ proxy }, index): Command => ({
      id: index === 0 ? 'edge-through-proxy' : `edge-through-proxy:${proxy.id}`,
      title: `Connect through ${displayNameFor(proxy).split('\n')[0]}`,
      group: 'connector',
      keywords: ['pooler', 'proxy', 'pgbouncer', 'share', 'reroute'],
      hint: 'Share the proxy that is already there',
      run: (inner) => inner.editor.connectThroughProxy(edge.id, proxy.id),
    }),
  );
  return [
    ...existing,
    {
      id: 'insert-pooler',
      title: 'Insert connection pooler',
      group: 'connector',
      keywords: ['pgbouncer', 'pool', 'pooling', 'database proxy', 'db proxy', 'rds proxy', 'proxysql', 'between'],
      hint: 'Between the two, keeping what this connector says',
      run: (inner) => inner.editor.insertPoolerOnEdge(edge.id),
    },
  ];
}
