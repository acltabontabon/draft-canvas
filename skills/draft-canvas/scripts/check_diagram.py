#!/usr/bin/env python3
"""Check a create_diagram request before sending it to Draft Canvas.

ERROR lines are what the app would refuse (or silently drop); WARN lines are what would draw or
present badly. Fix every ERROR. Standard library only.

    python3 check_diagram.py <request.json> [--repo <repo-root>]
    python3 check_diagram.py - < request.json

Exit status: 0 clean or warnings only, 1 errors, 2 unreadable input.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
import uuid

ID = re.compile(r'^[A-Za-z][A-Za-z0-9_.-]{0,63}$')
TYPES = {
    'service',
    'api',
    'worker',
    'scheduler',
    'gateway',
    'load-balancer',
    'proxy',
    'database-proxy',
    'firewall',
    'web-app',
    'mobile-app',
    'function',
    'server',
    'internet',
    'external-system',
    'database',
    'sql-database',
    'nosql-database',
    'cache',
    'file-system',
    'object-storage',
    'search-index',
    'table',
    'queue',
    'topic',
    'stream',
    'dead-letter-queue',
    'person',
    'user-group',
    'external-actor',
    'system-actor',
    'device',
    'ai-agent',
    'component',
    'module',
    'adapter',
    'port',
    'file',
    'config',
    'secret',
    'certificate',
    'package',
    'schema',
    'policy',
    'model',
    'junction',
}
ALIASES = {
    'microservice',
    'application',
    'app',
    'backend',
    'frontend',
    'spa',
    'lambda',
    'consumer',
    'job',
    'cron',
    'lb',
    'reverse-proxy',
    'forward-proxy',
    'cdn',
    'connection-pooler',
    'pooler',
    'db-proxy',
    'waf',
    'sidecar',
    'ingress',
    'artifact',
    'configuration',
    'config-file',
    'key',
    'credential',
    'cert',
    'library',
    'sdk',
    'container-image',
    'docker-image',
    'contract',
    'api-spec',
    'openapi',
    'protobuf',
    'iam-role',
    'iam-policy',
    'rbac',
    'network-policy',
    'ml-model',
    'embedding-model',
    'weights',
    'api-gateway',
    'external',
    'external-service',
    'software-system',
    'system',
    'db',
    'datastore',
    'data-store',
    'sql',
    'postgres',
    'mysql',
    'nosql',
    'document-store',
    'redis',
    's3',
    'bucket',
    'elasticsearch',
    'message-queue',
    'sqs',
    'sns',
    'kafka-topic',
    'kafka',
    'event-stream',
    'dlq',
    'user',
    'actor',
    'human',
    'team',
    'third-party',
    'agent',
    'ai-assistant',
    'assistant',
    'bot',
    'chatbot',
    'llm',
    'mobile',
    'ios',
    'ios-app',
    'android',
    'android-app',
    'web',
    'website',
    'browser',
    'ui',
    'portal',
    'client',
    'monolith',
    'serverless',
    'cloud',
    'vm',
    'virtual-machine',
    'virtual-server',
    'physical-server',
    'host',
    'pubsub',
    'event-bus',
    'storage',
    'warehouse',
    'customer',
    'admin',
    'identity-provider',
    'idp',
    'saas',
    'webapp',
    'dashboard',
    'graphql',
    'bff',
    'auth',
    'nginx',
    'pgbouncer',
    'proxysql',
    'rds-proxy',
    'debezium',
    'cdc-connector',
    'source-connector',
    'sink-connector',
    'etl',
    'batch',
    'faas',
    'postgresql',
    'mariadb',
    'oracle',
    'sqlite',
    'snowflake',
    'bigquery',
    'redshift',
    'mongodb',
    'mongo',
    'dynamodb',
    'cassandra',
    'key-value-store',
    'vector-store',
    'memcached',
    'opensearch',
    'data-lake',
    'datalake',
    'rabbitmq',
    'eventbus',
    'eventbridge',
    'kinesis',
    'secrets',
    'feature-flags',
}
CAN_HAVE_INSIDE = {
    'service',
    'api',
    'worker',
    'scheduler',
    'gateway',
    'web-app',
    'mobile-app',
    'function',
    'server',
    'external-system',
    'component',
    'module',
    'adapter',
    'microservice',
    'application',
    'app',
    'backend',
    'frontend',
    'spa',
    'software-system',
    'system',
}
PEOPLE = {
    'person',
    'user-group',
    'external-actor',
    'system-actor',
    'device',
    'ai-agent',
    'user',
    'actor',
    'human',
    'team',
    'third-party',
    'agent',
    'bot',
}
EXTERNAL = {'external-system', 'external', 'external-service', 'external-actor', 'third-party'}
ENTRY = PEOPLE | {
    'web-app',
    'mobile-app',
    'internet',
    'gateway',
    'load-balancer',
    'firewall',
    'api-gateway',
    'frontend',
    'spa',
    'scheduler',
    'cron',
    'job',
}
NO_FIELDS = PEOPLE | {'junction'}
SEMANTICS = {
    'http',
    'grpc',
    'event',
    'command',
    'query',
    'reads',
    'writes',
    'readsWrites',
    'publishes',
    'consumes',
    'calls',
    'dependsOn',
    'uses',
    'fansOut',
    'deliversTo',
    'ingests',
    'replicates',
    'cdc',
    'syncs',
    'deadLetters',
    'invalidates',
    'watches',
    'searches',
    'indexes',
    'routes',
    'triggers',
    'implementedBy',
    'implements',
    'compensates',
    'transforms',
    'asks',
    'delegates',
    'escalates',
    'notifies',
    'enters',
    'leaves',
}
KINDS = {'sync', 'async', 'event', 'callback', 'conditional', 'retry', 'failure', 'fallback', 'failover'}
COLORS = {'neutral', 'teal', 'blue', 'violet', 'amber', 'rose', 'green'}
GROUP_KINDS = {
    'system',
    'domain',
    'network',
    'zone',
    'subnet',
    'public-subnet',
    'private-subnet',
    'cluster',
    'deployment',
    'group',
    'boundary',
}
NOTE_KINDS = {'note', 'question', 'warning', 'decision', 'code', 'label'}
LANGUAGES = {'plaintext', 'java', 'javascript', 'typescript', 'json', 'yaml', 'xml', 'sql', 'bash', 'http', 'log', 'diff'}
#: A label's `style`: each field and the values it takes.
LABEL_STYLE = {
    'role': {'body', 'label', 'heading', 'title', 'technical'},
    'font': {'sans', 'serif', 'mono', 'hand'},
    'background': {'none', 'card', 'marker', 'banner'},
    'align': {'left', 'center', 'right'},
    'color': {'neutral', 'teal', 'blue', 'violet', 'amber', 'rose', 'green'},
}
LEVELS = {'context', 'container', 'component'}
# What each object of a create request may carry (the app's `CREATE_FIELDS`, src/agent/fields.ts): the
# app refuses the whole request over one unknown field, such as evidence on a note.
REQUEST_FIELDS = {
    'requestId',
    'title',
    'project',
    'starter',
    'level',
    'nodes',
    'relationships',
    'groups',
    'flows',
    'notes',
    'sequences',
    'layout',
    'open',
    'picture',
    'allowDuplicateTitle',
    'fallbackType',
}
ROOM_FIELDS = {'level', 'nodes', 'relationships', 'groups', 'flows', 'notes', 'sequences'}
GROUP_FIELDS = {'id', 'label', 'kind', 'technology', 'replicas', 'failureDomain', 'classifications', 'parent', 'color'}
ELEMENT_FIELDS = {
    'id',
    'type',
    'label',
    'description',
    'technology',
    'replicas',
    'link',
    'group',
    'color',
    'attachments',
    'inside',
    'evidence',
    'place',
    'proposed',
    'owner',
    'links',
    'classifications',
    'standsAs',
    'standsWith',
    'succession',
    'successionOrder',
    'durability',
    'recovery',
}
RELATIONSHIP_FIELDS = {
    'id',
    'from',
    'to',
    'label',
    'semantic',
    'kind',
    'directed',
    'async',
    'condition',
    'color',
    'lineStyle',
    'response',
    'deliveryAttempts',
    'compensationFor',
    'compensationVisible',
    'compensationName',
    'compensationProtocol',
    'compensationDescription',
    'attachments',
    'evidence',
    'route',
    'proposed',
    'replicationMode',
    'delivery',
}
FLOW_FIELDS = {'id', 'title', 'color', 'variantOf', 'buildUp', 'steps'}
NOTE_FIELDS = {'id', 'text', 'kind', 'code', 'language', 'about', 'near', 'attach', 'style', 'color'}
SEQUENCE_FIELDS = {'id', 'title', 'mermaid', 'links'}

# Hard limits (the app refuses past these) and soft ones (past these it still draws, but reads worse).
MAX = {
    'label': 120,
    'description': 280,
    'technology': 60,
    'relLabel': 80,
    'condition': 120,
    'response': 120,
    'noteText': 1000,
    'code': 4000,
    'flowTitle': 100,
    'caption': 120,
    'groupLabel': 80,
    'title': 200,
    'classification': 40,
    'classifications': 8,
}
# viewElements and boundaryMembers are the app's own advisory thresholds (CROWDED_VIEW and
# CROWDED_BOUNDARY in src/agent/advice.ts); tests/agent-skill.test.ts keeps them equal.
SOFT = {
    'label': 32,
    'description': 120,
    'relLabel': 40,
    'caption': 90,
    'viewElements': 15,
    'boundaryMembers': 8,
    'notesPerView': 10,
    'codeLines': 15,
}


class Report:
    def __init__(self):
        self.errors: list[str] = []
        self.warnings: list[str] = []

    def error(self, where: str, message: str):
        self.errors.append(f'ERROR {where}: {message}')

    def warn(self, where: str, message: str):
        self.warnings.append(f'WARN  {where}: {message}')


class View:
    """One room of the diagram: the top level, or an element's inside."""

    def __init__(self, path: str, body: dict, depth: int):
        self.path = path
        self.body = body
        self.depth = depth
        self.level = 'container'
        self.nodes: list[dict] = [n for n in body.get('nodes') or [] if isinstance(n, dict)]
        self.rels: list[dict] = [r for r in body.get('relationships') or [] if isinstance(r, dict)]
        self.groups: list[dict] = [g for g in body.get('groups') or [] if isinstance(g, dict)]
        self.flows: list[dict] = [f for f in body.get('flows') or [] if isinstance(f, dict)]
        self.notes: list[dict] = [n for n in body.get('notes') or [] if isinstance(n, dict)]
        self.sequences: list[dict] = [s for s in body.get('sequences') or [] if isinstance(s, dict)]
        self.node_ids = {n.get('id') for n in self.nodes}
        named = {r.get('id') for r in self.rels}
        for rel in self.rels:
            # Left out, a relationship's id is its ends, as the app names it.
            if 'id' not in rel and isinstance(rel.get('from'), str) and isinstance(rel.get('to'), str):
                base = f'{rel["from"]}-{rel["to"]}'[:60]
                ident, n = base, 1
                while ident in named:
                    n += 1
                    ident = f'{base}-{n}'
                rel['id'] = ident
                named.add(ident)
        self.rel_ids = {r.get('id') for r in self.rels}
        self.group_ids = {g.get('id') for g in self.groups}
        self.flow_ids = {f.get('id') for f in self.flows}
        self.note_ids = {n.get('id') for n in self.notes}


def text_len(value) -> int:
    return len(value) if isinstance(value, str) else 0


def is_in(value, allowed) -> bool:
    """`value in allowed` for a value read from the request: only a string is one of a set of words.
    A list or an object there raised TypeError (unhashable), and the check printed nothing at all."""
    return isinstance(value, str) and value in allowed


def check(request: dict, repo: str | None) -> Report:
    r = Report()
    if not isinstance(request, dict):
        r.error('request', 'must be a JSON object (the create_diagram arguments)')
        return r
    if 'arguments' in request and isinstance(request['arguments'], dict) and 'nodes' not in request:
        request = request['arguments']
    request = plain_references(request, r)
    if not isinstance(request.get('title'), str) or not request['title'].strip():
        r.error('title', 'required')
    elif len(request['title']) > MAX['title']:
        r.error('title', f'longer than {MAX["title"]} characters')
    if request.get('level') is not None and not is_in(request['level'], LEVELS):
        r.error('level', f'"{request["level"]}" is not one of {sorted(LEVELS)}')
    if 'starter' in request:
        r.warn('starter', 'a starter request is checked only partly here; its own elements come from the app')

    views: list[View] = []
    seen_ids: dict[str, str] = {}

    def collect(path: str, body: dict, depth: int, outer: str | None):
        view = View(path, body, depth)
        # As the app derives it: a view without a level of its own is one step below the view around it.
        own = body.get('level') if is_in(body.get('level'), LEVELS) else None
        view.level = own or (NARROWER[outer] if outer else 'container')
        views.append(view)
        for n in view.nodes:
            inside = n.get('inside')
            if isinstance(inside, dict):
                if depth >= 3:
                    r.error(f'{path} › {n.get("id")}.inside', 'nesting goes at most 3 views down')
                else:
                    collect(f'{path} › {n.get("id")}', inside, depth + 1, view.level)

    collect('top', request, 0, None)
    for where, value in placeholders(request):
        r.error(where, f'still a placeholder ({value[:60]!r}) — replace it with what the code shows, or remove the item')

    for view in views:
        for kind, items in (
            ('element', view.nodes),
            ('relationship', view.rels),
            ('group', view.groups),
            ('flow', view.flows),
            ('note', view.notes),
            ('sequence', view.sequences),
        ):
            for item in items:
                ident = item.get('id')
                if not isinstance(ident, str) or not ID.fullmatch(ident):
                    r.error(f'{view.path} {kind}', f'id {ident!r} must start with a letter and use letters, digits, _ . - (≤ 64)')
                    continue
                if ident in seen_ids:
                    r.error(
                        f'{view.path} {kind} {ident}',
                        f'id already used by a {seen_ids[ident]} — ids are unique across the whole file, inside views included',
                    )
                seen_ids[ident] = kind

    primary = (request.get('layout') or {}).get('primaryFlow') if isinstance(request.get('layout'), dict) else None
    top_flows = views[0].flow_ids if views else set()
    if primary is not None and primary not in top_flows:
        r.error('layout.primaryFlow', f'"{primary}" is not a flow of the top view')

    ALL_NODE_IDS.clear()
    ALL_NODE_IDS.update(i for v in views for i in v.node_ids if isinstance(i, str))
    for view in views:
        check_view(view, r, repo, request, is_top=view.depth == 0, primary=primary)
    check_depth(views, r)
    check_junction_links(views, r)
    return r


RUNS = CAN_HAVE_INSIDE - {'external-system', 'component', 'module', 'adapter', 'software-system', 'system'}
NARROWER = {'context': 'container', 'container': 'component', 'component': 'component'}


def check_depth(views: list[View], r: Report):
    """C4 depth: a system of several containers gets a component view of the one doing the work."""
    containers = [(v, n) for v in views if v.level == 'container' for n in v.nodes if is_in(n.get('type'), RUNS)]
    if len(containers) < 3 or any(v.level == 'component' for v in views):
        return
    calls = {}
    for v, n in containers:
        calls[n.get('id')] = sum(1 for rel in v.rels if rel.get('from') == n.get('id'))
    busiest = ', '.join(f'"{i}"' for i in sorted(calls, key=calls.get, reverse=True)[:2])
    r.warn(
        'views',
        f"{len(containers)} containers and no component view — give the container that holds the main path's "
        f'logic (the busiest callers: {busiest}) an inside view: level "component", its 5–10 parts',
    )
    for v in views:
        if v.depth == 0 and v.level == 'context':
            inner = [w for w in views if w.depth == 1 and w.level == 'container']
            if inner and not any(w.flows for w in inner):
                r.warn(inner[0].path, 'the container view has no flow — the main request path belongs here, first in its flows')


def check_junction_links(views: list[View], r: Report):
    """Linked junctions: one point drawn in several places, so one label, on junctions only, and a
    counterpart somewhere in the request (the app accepts a lone one, but in a new diagram it leads nowhere)."""
    groups: dict[str, list[tuple[str, str]]] = {}
    for view in views:
        for n in view.nodes:
            if 'link' not in n:
                continue
            where = f'{view.path} element {n.get("id")}'
            link = n.get('link')
            if normalized_type(n.get('type')) != 'junction':
                r.error(where, 'link belongs to a junction; the app refuses it on anything else')
                continue
            if not isinstance(link, str) or not link.strip() or len(link.strip()) > 64 or CONTROL.search(link):
                r.error(where, 'link must be a name of 1 to 64 characters')
                continue
            label = n.get('label').strip() if isinstance(n.get('label'), str) else ''
            groups.setdefault(link.strip(), []).append((where, label))
    for link, members in groups.items():
        labels = sorted({label for _, label in members})
        if len(labels) > 1:
            r.error(
                members[0][0],
                f'junctions with link "{link}" are one point and read as one label; they say {", ".join(repr(x) for x in labels)}',
            )
        if len(members) == 1:
            r.warn(members[0][0], f'only one junction has link "{link}" — add the one where the path continues, or drop link')


CONTROL = re.compile('[\x00-\x1f\x7f]')

ALL_NODE_IDS: set[str] = set()


def unknown_fields(item: dict, allowed: set[str], where: str, r: Report):
    extra = sorted(k for k in item if k not in allowed)
    if extra:
        r.error(where, f'unknown field(s) {", ".join(extra)} — the app refuses the whole request over one')


def check_view(view: View, r: Report, repo: str | None, request: dict, is_top: bool, primary: str | None):
    p = view.path
    unknown_fields(view.body, REQUEST_FIELDS if is_top else ROOM_FIELDS, p, r)
    for kind, items, allowed in (
        ('element', view.nodes, ELEMENT_FIELDS),
        ('relationship', view.rels, RELATIONSHIP_FIELDS),
        ('group', view.groups, GROUP_FIELDS),
        ('flow', view.flows, FLOW_FIELDS),
        ('note', view.notes, NOTE_FIELDS),
        ('sequence', view.sequences, SEQUENCE_FIELDS),
    ):
        for item in items:
            unknown_fields(item, allowed, f'{p} {kind} {item.get("id")}', r)
    level = view.body.get('level')
    if not is_top and level is not None and not is_in(level, LEVELS):
        r.error(f'{p}.level', f'"{level}" is not one of {sorted(LEVELS)}')
    countable = [n for n in view.nodes if normalized_type(n.get('type')) != 'junction']
    if len(countable) > 25:
        r.warn(p, f"{len(countable)} elements — move a part's detail into its inside view (aim for 7–15 per view)")
    elif len(countable) > SOFT['viewElements']:
        r.warn(p, f'{len(countable)} elements — past about 15 a view gets hard to read; consider an inside view')
    if is_top and not view.nodes and 'starter' not in request:
        r.error(p, 'no elements')
    if is_top and 0 < len(countable) < 3 and any(isinstance(n.get('inside'), dict) for n in view.nodes):
        r.warn(
            p,
            f'the opening view has only {len(countable)} elements — a context view earns its place with the people and '
            'external systems around the system; with none, open on the container view instead',
        )

    missing_desc, missing_tech, missing_evidence = [], [], []
    # A topic takes its product from the cluster that holds it.
    products = {g.get('id') for g in view.groups if g.get('kind') == 'cluster' and g.get('technology')}
    for n in view.nodes:
        nid = n.get('id')
        typ = n.get('type')
        if not isinstance(typ, str):
            r.error(f'{p} element {nid}', 'type is required')
        elif normalized_type(typ) not in TYPES | ALIASES and 'fallbackType' not in request:
            r.error(f'{p} element {nid}', f'unknown type "{typ}" — use one of the element types, or set fallbackType')
        label = n.get('label')
        if not isinstance(label, str) or not label.strip():
            r.error(f'{p} element {nid}', 'label is required')
        else:
            if len(label) > MAX['label']:
                r.error(f'{p} element {nid}', f'label longer than {MAX["label"]}')
            elif len(label) > SOFT['label']:
                r.warn(f'{p} element {nid}', f'label "{label}" is {len(label)} characters — a name people say fits in about 24')
            tech = n.get('technology')
            if isinstance(tech, str) and tech and tech.lower() in label.lower() and tech.lower() != label.lower():
                r.warn(f'{p} element {nid}', f'label repeats the technology "{tech}" — it has its own field')
            if re.search(r'[(\[]', label):
                r.warn(f'{p} element {nid}', f'label "{label}" has a parenthesis — put the detail in description or technology')
        for field in ('description', 'technology'):
            if text_len(n.get(field)) > MAX[field]:
                r.error(f'{p} element {nid}', f'{field} longer than {MAX[field]}')
        if text_len(n.get('description')) > SOFT['description']:
            r.warn(f'{p} element {nid}', 'description is long — one sentence of about 90 characters reads best; more belongs in a note')
        if normalized_type(typ) not in NO_FIELDS:
            if not n.get('description'):
                missing_desc.append(nid)
            # A software system in a context view has no single technology; containers and components do.
            in_product = n.get('group') in products and typ in ('queue', 'topic', 'stream')
            if not n.get('technology') and not in_product and normalized_type(typ) not in EXTERNAL and level != 'context':
                missing_tech.append(nid)
            if not n.get('evidence'):
                missing_evidence.append(nid)
        if n.get('group') is not None and n['group'] not in view.group_ids:
            r.error(f'{p} element {nid}', f'group "{n["group"]}" is not a group of this view')
        if n.get('color') is not None and not is_in(n['color'], COLORS):
            r.error(f'{p} element {nid}', f'color "{n["color"]}" is not one of {sorted(COLORS)}')
        if isinstance(n.get('inside'), dict) and isinstance(typ, str) and not can_hold_inside(typ):
            r.error(
                f'{p} element {nid}', f'a {typ} has no inside view — only services, APIs, workers, gateways and (non-port) components do'
            )
        if isinstance(n.get('inside'), dict) and normalized_type(typ) in EXTERNAL:
            r.warn(f'{p} element {nid}', 'an inside view of an external system — you rarely know its insides; check this is yours')
        check_attachments(n, f'{p} element {nid}', r)
        check_evidence(n, f'{p} element {nid}', r, repo)
        check_classifications(n, f'{p} element {nid}', r)
    if missing_desc:
        r.warn(p, f'no description on {fmt(missing_desc)} — a one-sentence responsibility is drawn under the name')
    if missing_tech:
        r.warn(p, f'no technology on {fmt(missing_tech)}')
    if missing_evidence:
        r.warn(p, f'no evidence on {fmt(missing_evidence)} — cite the file (and line) each element comes from')

    colored = [n.get('id') for n in view.nodes if n.get('color') not in (None, 'neutral')]
    if len(colored) > 2:
        r.warn(p, f'{len(colored)} coloured elements ({fmt(colored)}) — leave elements neutral; colour is for flows and one focal element')

    if view.nodes:
        first = view.nodes[0]
        if normalized_type(first.get('type')) not in ENTRY and any(normalized_type(n.get('type')) in ENTRY for n in view.nodes):
            r.warn(
                p,
                f'the first element is "{first.get("id")}" — list the entry point (a person, client or gateway) first: the layout reads in input order',
            )

    # Groups.
    members: dict[str, list[dict]] = {g.get('id'): [] for g in view.groups}
    for n in view.nodes:
        if n.get('group') in members:
            members[n['group']].append(n)
    for g in view.groups:
        gid = g.get('id')
        if not isinstance(g.get('label'), str) or not g['label'].strip():
            r.error(f'{p} group {gid}', 'label is required')
        elif len(g['label']) > MAX['groupLabel']:
            r.error(f'{p} group {gid}', f'label longer than {MAX["groupLabel"]}')
        if g.get('kind') is not None and not is_in(g['kind'], GROUP_KINDS):
            r.error(f'{p} group {gid}', f'kind "{g["kind"]}" is not one of {sorted(GROUP_KINDS)}')
        check_classifications(g, f'{p} group {gid}', r)
        if g.get('replicas') is not None and g.get('kind') != 'cluster':
            r.error(f'{p} group {gid}', 'replicas belongs to a "cluster": its brokers or nodes')
        if g.get('color') is not None and not is_in(g['color'], COLORS):
            r.error(f'{p} group {gid}', f'color "{g["color"]}" is not one of {sorted(COLORS)}')
        if g.get('parent') is not None and g['parent'] not in view.group_ids:
            r.error(f'{p} group {gid}', f'parent "{g["parent"]}" is not a group of this view')
        inner = members.get(gid, [])
        nested = [h for h in view.groups if h.get('parent') == gid]
        if not inner and not nested:
            r.warn(f'{p} group {gid}', 'has no members — it would be an empty box')
        elif len(inner) == 1 and not nested and g.get('kind') != 'cluster':
            r.warn(f'{p} group {gid}', 'has one member — a boundary around one shape adds a box, not meaning')
        if len(inner) > SOFT['boundaryMembers']:
            r.warn(
                f'{p} group {gid}',
                f'holds {len(inner)} elements — past {SOFT["boundaryMembers"]}, draw the system as one element in a context view with these inside it',
            )
        if inner and all(normalized_type(m.get('type')) in EXTERNAL for m in inner):
            r.warn(f'{p} group {gid}', 'groups only external systems — leave externals ungrouped so each sits beside its caller')
        if g.get('kind') == 'system':
            ext = [m.get('id') for m in inner if normalized_type(m.get('type')) in EXTERNAL]
            if ext:
                r.warn(f'{p} group {gid}', f'external {fmt(ext)} inside a system boundary — externals belong outside it')

    # Relationships.
    parent_of = {g.get('id'): g.get('parent') for g in view.groups}
    group_of = {n.get('id'): n.get('group') for n in view.nodes}

    def holders(eid) -> set:
        held: set = set()
        at = parent_of.get(eid) if eid in parent_of else group_of.get(eid)
        while isinstance(at, str) and at not in held:
            held.add(at)
            at = parent_of.get(at)
        return held

    type_of = {n.get('id'): n.get('type') for n in view.nodes}
    pairs: dict[tuple, str] = {}
    connected: set[str] = set()
    unlabelled = []
    relationship_by_id = {rel.get('id'): rel for rel in view.rels}
    for rel in view.rels:
        rid = rel.get('id')
        src, dst = rel.get('from'), rel.get('to')
        for end, value in (('from', src), ('to', dst)):
            if value in view.group_ids:
                other = dst if end == 'from' else src
                if value != other and value in holders(other):
                    r.error(
                        f'{p} relationship {rid}',
                        f'{end} "{value}" is the group "{other}" stands in — a group holds what is in it, with no relationship',
                    )
            elif value not in view.node_ids:
                elsewhere = ' (it is in another view: a relationship joins two elements of the same view)' if value in ALL_NODE_IDS else ''
                r.error(f'{p} relationship {rid}', f'{end} "{value}" is not an element of this view{elsewhere}')
        if src == dst and src is not None:
            r.error(f'{p} relationship {rid}', 'connects an element to itself')
        if rel.get('semantic') != 'compensates':
            key = (src, dst)
            if key in pairs:
                r.error(
                    f'{p} relationship {rid}',
                    f'a second relationship {src} → {dst} (first: {pairs[key]}) — one ordinary relationship per direction; merge them',
                )
            pairs[key] = rid
        connected.update(x for x in (src, dst) if isinstance(x, str))
        label = rel.get('label')
        if not label:
            unlabelled.append(rid)
        elif len(label) > MAX['relLabel']:
            r.error(f'{p} relationship {rid}', f'label longer than {MAX["relLabel"]}')
        elif len(label) > SOFT['relLabel']:
            r.warn(f'{p} relationship {rid}', f'label "{label}" is {len(label)} characters — a few words, about 32, keep the line clean')
        if rel.get('semantic') is not None and not is_in(rel['semantic'], SEMANTICS):
            r.error(f'{p} relationship {rid}', f'semantic "{rel["semantic"]}" is unknown')
        elif rel.get('semantic') is not None:
            offered = offered_between(type_of.get(src), type_of.get(dst))
            if offered and rel['semantic'] not in offered:
                r.warn(
                    f'{p} relationship {rid}',
                    f'Draft Canvas doesn\'t offer "{rel["semantic"]}" from {type_of.get(src)} to {type_of.get(dst)} '
                    f'and would use "{offered[0]}" instead — choose one of {", ".join(offered)}, or leave semantic out',
                )
        if rel.get('kind') is not None and not is_in(rel['kind'], KINDS):
            r.error(f'{p} relationship {rid}', f'kind "{rel["kind"]}" is not one of {sorted(KINDS)}')
        if rel.get('color') is not None and not is_in(rel['color'], COLORS):
            r.error(f'{p} relationship {rid}', f'color "{rel["color"]}" is not one of {sorted(COLORS)}')
        for field in ('condition', 'response'):
            if isinstance(rel.get(field), str) and len(rel[field]) > MAX[field]:
                r.error(f'{p} relationship {rid}', f'{field} longer than {MAX[field]}')
        if rel.get('deliveryAttempts') is not None and rel.get('semantic') != 'deadLetters':
            r.warn(f'{p} relationship {rid}', 'deliveryAttempts only shows on a deadLetters relationship')
        parent_id = rel.get('compensationFor')
        if parent_id is not None:
            parent = relationship_by_id.get(parent_id)
            if not parent or parent_id == rid or parent.get('semantic') == 'compensates':
                r.error(f'{p} relationship {rid}', 'compensationFor must name another, non-compensation relationship in this view')
            if rel.get('semantic') != 'compensates':
                r.error(f'{p} relationship {rid}', 'a linked action needs semantic "compensates"')
        elif 'compensationVisible' in rel:
            r.error(f'{p} relationship {rid}', 'compensationVisible requires compensationFor')
        if rel.get('semantic') != 'compensates' and any(
            rel.get(field) is not None for field in ('compensationName', 'compensationProtocol', 'compensationDescription')
        ):
            r.error(f'{p} relationship {rid}', 'counteraction details require semantic "compensates"')
        if rel.get('compensationProtocol') not in (None, 'http', 'calls', 'grpc'):
            r.error(f'{p} relationship {rid}', 'compensationProtocol must be http, calls or grpc')
        if isinstance(rel.get('compensationName'), str) and len(rel['compensationName']) > 120:
            r.error(f'{p} relationship {rid}', 'compensationName longer than 120')
        if isinstance(rel.get('compensationDescription'), str) and len(rel['compensationDescription']) > 280:
            r.error(f'{p} relationship {rid}', 'compensationDescription longer than 280')
        check_attachments(rel, f'{p} relationship {rid}', r)
        check_evidence(rel, f'{p} relationship {rid}', r, repo)
    if unlabelled:
        r.warn(p, f'unlabelled relationships {fmt(unlabelled)} — say what happens ("Places order", "Publishes OrderPlaced")')
    lonely = [
        n.get('id')
        for n in view.nodes
        if n.get('id') not in connected and not (holders(n.get('id')) & connected) and normalized_type(n.get('type')) != 'junction'
    ]
    if lonely and view.rels:
        r.warn(p, f'{fmt(lonely)} connect to nothing — connect them or leave them out')

    # Flows.
    rel_by_id = {rel.get('id'): rel for rel in view.rels}
    targets = view.node_ids | view.group_ids | view.rel_ids
    if is_top and view.rels and not view.flows:
        r.warn(p, 'no flows — the main request path as a flow is the presentation, and it lays the diagram out straight')
    if is_top and view.flows and primary is None:
        r.warn('layout.primaryFlow', f'not set — name the main flow ({view.flows[0].get("id")}?) so it is laid out as a straight line')
    for flow in view.flows:
        fid = flow.get('id')
        title = flow.get('title')
        if not isinstance(title, str) or not title.strip():
            r.error(f'{p} flow {fid}', 'title is required')
        elif len(title) > MAX['flowTitle']:
            r.error(f'{p} flow {fid}', f'title longer than {MAX["flowTitle"]}')
        if flow.get('color') is not None and not is_in(flow['color'], COLORS):
            r.error(f'{p} flow {fid}', f'color "{flow["color"]}" is not one of {sorted(COLORS)}')
        if flow.get('variantOf') is not None:
            base = next((f for f in view.flows if f.get('id') == flow['variantOf']), None)
            if base is None:
                r.error(f'{p} flow {fid}', f'variantOf "{flow["variantOf"]}" is not a flow of this view')
            elif base.get('variantOf'):
                r.error(f'{p} flow {fid}', f'variantOf "{flow["variantOf"]}", which is itself a variant — one level only')
        steps = flow.get('steps')
        if not isinstance(steps, list) or not steps:
            r.error(f'{p} flow {fid}', 'needs at least one step')
            continue
        used: set[str] = set()
        uncaptioned = 0
        visited: set[str] = set()
        for i, step in enumerate(steps, 1):
            where = f'{p} flow {fid} step {i}'
            if isinstance(step, str):
                step = {'relationship': step}
            if not isinstance(step, dict):
                r.error(where, 'must be a relationship id or an object')
                continue
            caption = step.get('caption')
            if isinstance(caption, str) and len(caption) > MAX['caption']:
                r.error(where, f'caption longer than {MAX["caption"]}')
            elif isinstance(caption, str) and len(caption) > SOFT['caption']:
                r.warn(where, 'caption is long — the presentation bar reads best under ~80 characters')
            if 'spotlight' in step and 'relationship' in step:
                r.error(where, 'a step is either {relationship, highlight?} or {spotlight}, not both')
                continue
            if 'spotlight' in step:
                if not step.get('spotlight'):
                    r.error(where, 'spotlight needs at least one id')
                for ident in step.get('spotlight') or []:
                    if ident not in targets:
                        r.error(where, f'spotlight "{ident}" is not an element, group or relationship of this view')
                    visited.add(ident)
                if not caption:
                    uncaptioned += 1
                continue
            rid = step.get('relationship')
            if rid not in view.rel_ids:
                r.error(where, f'relationship "{rid}" is not a relationship of this view')
                continue
            if rid in used:
                r.error(where, f'relationship "{rid}" is already a step of this flow — each at most once')
            used.add(rid)
            for ident in step.get('highlight') or []:
                if ident not in targets:
                    r.error(where, f'highlight "{ident}" is not an element, group or relationship of this view')
            if not caption:
                uncaptioned += 1
            rel = rel_by_id[rid]
            # A step continues from somewhere the story has already been — the step before, or an
            # earlier element a fan-out branches from. One that doesn't is usually a misordered step.
            if visited and not ({rel.get('from'), rel.get('to')} & visited):
                r.warn(where, f'"{rid}" starts nowhere the flow has been yet — check the order follows the code')
            visited.update(x for x in (rel.get('from'), rel.get('to')) if x)
        if uncaptioned:
            r.warn(
                f'{p} flow {fid}',
                f'{uncaptioned} step(s) without a caption — say what happens at each step; it is what the presentation shows',
            )
        if not any(isinstance(s, dict) and 'spotlight' in s for s in steps) and flow.get('variantOf') is None and is_top:
            r.warn(f'{p} flow {fid}', 'no opening {spotlight, caption} step — an overview first sets the scene when presenting')

    # Sequences: Mermaid sequenceDiagram text, with the participants that stand for elements of this view.
    for sequence in view.sequences:
        where = f'{p} sequence {sequence.get("id")}'
        source = sequence.get('mermaid')
        if not isinstance(source, str) or not source.strip():
            r.error(where, 'mermaid is required: the sequence as Mermaid sequenceDiagram text')
        elif not re.match(r'^(?:---.*?---\s*)?(?:\s*%%[^\n]*\n)*\s*sequenceDiagram\b', source, re.S):
            r.error(where, 'mermaid must start with "sequenceDiagram"')
        links = sequence.get('links')
        if links is not None and not isinstance(links, dict):
            r.error(where, 'links is an object: {participantId: elementId}')
        for name, element in (links or {}).items() if isinstance(links, dict) else ():
            if not is_in(element, view.node_ids):
                r.error(where, f'links.{name}: no element "{element}" in this view — a participant stands for an element of the same view')

    # Notes.
    if len(view.notes) > SOFT['notesPerView']:
        r.warn(p, f'{len(view.notes)} notes — keep the few that explain the diagram; the rest belong in docs')
    for note in view.notes:
        nid = note.get('id')
        kind = note.get('kind', 'note')
        where = f'{p} note {nid}'
        if not is_in(kind, NOTE_KINDS):
            r.error(where, f'kind "{kind}" is not one of {sorted(NOTE_KINDS)}')
        if note.get('color') is not None and not is_in(note['color'], COLORS):
            r.error(where, f'color "{note["color"]}" is not one of {sorted(COLORS)}')
        about = note.get('about', note.get('near'))
        if about is None:
            r.warn(where, 'no about — it would go after the diagram, far from what it means')
        elif about not in targets:
            r.error(where, f'about "{about}" is not an element, relationship or group of this view')
        if kind == 'code':
            if note.get('text') is not None:
                r.error(where, 'a code snippet has code, not text; say what it shows in a note beside it')
            code = note.get('code')
            if not isinstance(code, str) or not code.strip():
                r.error(where, 'a code note needs code')
            elif len(code) > MAX['code']:
                r.error(where, f'code longer than {MAX["code"]}')
            elif code.count('\n') + 1 > SOFT['codeLines']:
                r.warn(
                    where,
                    f'{code.count(chr(10)) + 1} lines of code — a snippet of ≤ 15 lines reads on the canvas; trim to the part that matters',
                )
            if note.get('language') is not None and not is_in(note['language'], LANGUAGES):
                r.error(where, f'language "{note["language"]}" is not one of {sorted(LANGUAGES)}')
        else:
            for field in ('code', 'language'):
                if note.get(field) is not None:
                    r.error(where, f'{field}: only a note of kind "code" has code')
            text = note.get('text')
            if not isinstance(text, str) or not text.strip():
                r.error(where, 'needs text')
            elif len(text) > MAX['noteText']:
                r.error(where, f'text longer than {MAX["noteText"]}')
        if kind == 'label' and about in view.rel_ids:
            r.error(where, 'a label attaches to elements only')
        if kind == 'label' and about in view.group_ids and note.get('attach') is True:
            r.error(where, f'a label can\'t attach to a boundary; leave attach out to place it inside "{about}"')
        style = note.get('style')
        if style is not None:
            if kind != 'label':
                r.error(where, 'only a label has a style')
            elif not isinstance(style, dict):
                r.error(where, 'style is an object')
            else:
                if about in view.node_ids and note.get('attach') is not False:
                    r.error(where, 'an attached label is a chip and has no style; give attach: false to place it beside, styled')
                for field, value in style.items():
                    if field in ('bold', 'italic'):
                        if not isinstance(value, bool):
                            r.error(where, f'style.{field} is true or false')
                    elif field not in LABEL_STYLE:
                        r.error(where, f'style.{field} is not one of {sorted([*LABEL_STYLE, "bold", "italic"])}')
                    elif not is_in(value, LABEL_STYLE[field]):
                        r.error(where, f'style.{field} "{value}" is not one of {sorted(LABEL_STYLE[field])}')


#: Fields a person reads on the canvas. `code` is not among them: a snippet may quote a real TODO.
PROSE_FIELDS = {'title', 'label', 'description', 'technology', 'text', 'caption', 'condition', 'response'}
PLACEHOLDER = re.compile(r'^\s*(TODO|FIXME|TBD|XXX)\b', re.I)


#: Fields that hold one id, and fields that hold a list of them.
REFERENCE_FIELDS = {'id', 'from', 'to', 'group', 'parent', 'about', 'near', 'relationship', 'variantOf', 'primaryFlow'}
REFERENCE_LISTS = {'spotlight', 'highlight'}
COLLECTIONS = {
    'nodes': 'element',
    'relationships': 'relationship',
    'groups': 'group',
    'flows': 'flow',
    'notes': 'note',
    'sequences': 'sequence',
}


def plain_references(value: object, r: Report, path: str = 'top') -> object:
    """A copy of the request in which every id and reference can be looked up. A list or object where
    an id belongs is reported here and kept as its text, so the rest of the check still runs."""
    if isinstance(value, list):
        return [plain_references(item, r, path) for item in value]
    if not isinstance(value, dict):
        return value
    label = value.get('id') if isinstance(value.get('id'), str) else None
    where = f'{path} {label}' if label and path != 'top' else path
    out = {}
    for key, item in value.items():
        if key == 'openPoints':  # their about is a list of ids
            out[key] = item
        elif key in REFERENCE_FIELDS and isinstance(item, (dict, list)):
            r.error(f'{where}.{key}', 'must be an id (a string)')
            out[key] = json.dumps(item)
        elif key in REFERENCE_LISTS and isinstance(item, list):
            if any(isinstance(ident, (dict, list)) for ident in item):
                r.error(f'{where}.{key}', 'must be a list of ids (strings)')
            out[key] = [json.dumps(ident) if isinstance(ident, (dict, list)) else ident for ident in item]
        else:
            out[key] = plain_references(item, r, COLLECTIONS.get(key, where))
    return out


def placeholders(value: object, path: str = 'request') -> list[tuple[str, str]]:
    """Every prose field still holding a `TODO:` marker (as draft.py leaves them), by where it is."""
    found: list[tuple[str, str]] = []
    if isinstance(value, dict):
        label = value.get('id', '')
        for key, item in value.items():
            where = f'{path} {label}'.strip() if label else path
            if key in PROSE_FIELDS and isinstance(item, str) and PLACEHOLDER.search(item):
                found.append((f'{where}.{key}', item))
            elif isinstance(item, (dict, list)):
                found.extend(placeholders(item, f'{where}.{key}' if not label else where))
    elif isinstance(value, list):
        for item in value:
            found.extend(placeholders(item, path))
    return found


def check_attachments(item: dict, where: str, r: Report):
    attachments = item.get('attachments')
    if attachments is None:
        return
    if not isinstance(attachments, list) or len(attachments) > 4:
        r.error(where, 'attachments: at most 4')
        return
    for a in attachments:
        if not isinstance(a, dict) or a.get('kind') not in ('note', 'code'):
            r.error(where, 'attachment kind must be "note" or "code"')
        elif a['kind'] == 'code' and not a.get('code'):
            r.error(where, 'a code attachment needs code')
        elif a['kind'] == 'note' and not a.get('text'):
            r.error(where, 'a note attachment needs text')


def check_classifications(item: dict, where: str, r: Report):
    said = item.get('classifications')
    if said is None:
        return
    if not isinstance(said, dict) or not all(isinstance(value, str) and value.strip() for value in said.values()):
        r.error(where, 'classifications: an object of names, each with its value: {"Security zone": "CDE"}')
        return
    if len(said) > MAX['classifications']:
        r.error(where, f'classifications: at most {MAX["classifications"]} on one element')
    for name, value in said.items():
        if max(text_len(name), text_len(value)) > MAX['classification']:
            r.error(where, f'classification "{name}": at most {MAX["classification"]} characters for a name and for its value')


def check_evidence(item: dict, where: str, r: Report, repo: str | None):
    evidence = item.get('evidence')
    if evidence is None:
        return
    if not isinstance(evidence, list) or len(evidence) > 8:
        r.error(where, 'evidence: a list of at most 8')
        return
    for e in evidence:
        if not isinstance(e, dict) or not isinstance(e.get('path'), str) or e.get('basis') not in ('observed', 'inferred'):
            r.error(where, 'each evidence entry needs path and basis ("observed" or "inferred")')
            continue
        path = e['path']
        if re.match(r'^(?:[/\\]|[A-Za-z][A-Za-z0-9+.-]*:)', path) or '..' in re.split(r'[/\\]', path):
            r.error(where, f'evidence path "{path}" must be relative to the repository root')
            continue
        fields = {'path': 500, 'symbol': 200, 'commit': 80, 'explanation': 300}
        invalid = set(e) - (set(fields) | {'basis', 'line'})
        for field, limit in fields.items():
            if field in e:
                value = e[field]
                if not isinstance(value, str) or not value.strip() or len(value) > limit or re.search(r'[\x00-\x1f\x7f]', value):
                    invalid.add(field)
        line = e.get('line')
        if 'line' in e and (type(line) is not int or not 0 < line <= 9007199254740991):
            invalid.add('line')
        if invalid:
            r.error(where, 'invalid evidence fields: ' + ', '.join(sorted(invalid)))
            continue
        if not repo:
            continue
        source = os.path.realpath(os.path.join(repo, path))
        root = os.path.realpath(repo)
        try:
            contained = os.path.commonpath([root, source]) == root
        except ValueError:
            contained = False
        if not contained:
            r.error(where, f'evidence path "{path}" must stay inside the repository root')
            continue
        if not os.path.exists(source):
            r.error(where, f'evidence path "{path}" does not exist in {repo} — cite only files you read')
            continue
        symbol = e.get('symbol')
        # `Orders.place`, `orders::place`, `place()`: the last name is what the file must contain.
        name = re.split(r'[.:#/\\]+', re.sub(r'\(.*\)$', '', symbol.strip()))[-1].encode() if symbol else b''
        if os.path.isfile(source) and (line is not None or name):
            # In bounded chunks (a minified bundle is one enormous line), keeping per line only what the
            # checks need: whether the cited line has anything on it, and where the symbol shows up.
            lines, first, before, text, tail, blank = 1, None, False, False, b'', False
            keep = len(name) - 1 if len(name) > 1 else 0
            try:
                with open(source, 'rb') as fh:
                    while chunk := fh.read(65536):
                        for i, piece in enumerate(chunk.split(b'\n')):
                            if i:
                                blank = blank or (lines == line and not text)
                                lines, text, tail = lines + 1, False, b''
                            text = text or bool(piece.strip())
                            if name and first is None and name in tail + piece:
                                first = lines
                            if name and not before and line is not None and lines <= line and name in tail + piece:
                                before = True
                            tail = (tail + piece)[-keep:] if keep else b''
                        if line is None and first is not None:
                            break
                    blank = blank or (lines == line and not text)
            except OSError:
                continue
            if line is not None and line > lines:
                r.error(where, f'evidence line {line} is past the end of {path} ({lines} lines)')
            elif line is not None and blank:
                r.warn(where, f'evidence line {line} of {path} is blank — point at the code itself')
            if name and not first:
                r.warn(where, f'evidence symbol "{symbol}" does not appear in {path} — cite a name you saw there')
            elif name and line is not None and line <= lines and not before and first - line > 3:
                # A line inside the symbol's body is fine, and so is its decorator or doc comment just above;
                # a line well above its first mention is a wrong pointer.
                r.warn(where, f'evidence line {line} comes before "{symbol}" first appears in {path} (line {first}) — check the line')


def load_pairings() -> dict:
    """The app's own relationship pairings (`pairings.json`, written by `npm run agent:schemas`)."""
    try:
        with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'pairings.json'), encoding='utf-8') as fh:
            return json.load(fh)
    except (OSError, ValueError):
        return {}


PAIRINGS = load_pairings()


def normalized_type(word: str | None) -> str:
    """A type word the way the app reads it: case and spaces or underscores don't matter, and a word
    that is not a type is read by the longest ending that is ("orders-db" is a db, "external-api"
    somebody else's system, "auth-server" a service: only `server` itself is a machine, and only
    `cloud` itself the internet). A word that ends in no type comes back as it was."""
    key = re.sub(r'[\s_]+', '-', (word if isinstance(word, str) else '').strip().lower())
    parts = [part for part in key.split('-') if part]
    for start in range(len(parts)):
        ending = '-'.join(parts[start:])
        if (ending in TYPES or ending in ALIASES) and not (ending == 'cloud' and start > 0):
            return 'service' if ending == 'server' and start > 0 else ending
        if start == 0 and len(parts) > 1 and (parts[0] == 'external' or parts[:2] == ['third', 'party']):
            return 'external-system'
    return key


def can_hold_inside(word: str) -> bool:
    """Whether the app accepts an inside view on this type (pairings.json says; the fallback list is for a missing file)."""
    key = normalized_type(word)
    known = PAIRINGS.get('holdsInside')
    return key in known if known and key in PAIRINGS.get('categories', {}) else key in CAN_HAVE_INSIDE


def offered_between(source_type: str | None, target_type: str | None) -> list[str]:
    """The meanings Draft Canvas offers from one element type to another; empty when it has no opinion."""
    categories = PAIRINGS.get('categories', {})
    source, target = categories.get(normalized_type(source_type)), categories.get(normalized_type(target_type))
    if not source or not target:
        return []
    return PAIRINGS.get('offered', {}).get(f'{source}>{target}', [])


def fmt(ids: list) -> str:
    shown = ', '.join(str(i) for i in ids[:6])
    return shown + (f' and {len(ids) - 6} more' if len(ids) > 6 else '')


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split('\n\n')[0])
    parser.add_argument('request', help='create_diagram arguments as JSON (a file, or - for stdin)')
    parser.add_argument('--repo', help='repository root, to check that evidence paths exist')
    parser.add_argument('--json', action='store_true', help='print a machine-readable report instead of prose')
    args = parser.parse_args()
    try:
        if args.request == '-':
            raw = sys.stdin.read()
        else:
            with open(args.request, encoding='utf-8') as fh:
                raw = fh.read()
        request = json.loads(raw)
    except (OSError, ValueError) as error:
        if args.json:
            print(json.dumps({'errors': [f'Could not read the request: {error}'], 'warnings': [], 'valid': False}))
        else:
            print(f'Could not read the request: {error}', file=sys.stderr)
        return 2
    try:
        report = check(request, args.repo)
    except Exception as error:  # noqa: BLE001 — a request the checker can't follow still gets an answer
        # A value of a shape nothing here expected: say so in the format asked for, never a traceback
        # (which --json callers read as no answer at all).
        report = Report()
        report.error('request', f'could not be checked ({type(error).__name__}: {error}); give each field the type the app takes')
    if args.json:
        print(json.dumps({'errors': report.errors, 'warnings': report.warnings, 'valid': not report.errors}))
        return 1 if report.errors else 0
    for line in report.errors + report.warnings:
        print(line)
    if isinstance(request, dict) and not request.get('requestId'):
        print(f'NOTE  requestId: missing — use "{uuid.uuid4()}"')
    print(
        f'{len(report.errors)} error(s), {len(report.warnings)} warning(s)'
        + (
            ' — ready to send.'
            if not report.errors and not report.warnings
            else ' — fix the errors before sending.'
            if report.errors
            else ''
        )
    )
    return 1 if report.errors else 0


if __name__ == '__main__':
    sys.exit(main())
