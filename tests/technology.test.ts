import { beforeAll, describe, expect, it } from 'vitest';
import { createDocument, createNode } from '../src/document/factory';
import { describeContext, describeNode, naturalArchitectureSize } from '../src/nodes/describe';
import { nodeReading } from '../src/nodes/readings';
import { GENERIC_TECHNOLOGY_ICON, loadTechnologyIcon, nodeTechnologyIcon, technologyIcon, technologyMarkBounds, technologySuggestions, technologyWritten } from '../src/nodes/technology';
import { sizeToFit } from '../src/agent/place';
import { dataStoreGlyphBounds } from '../src/document/dataStoreGeometry';
import { DARK, LIGHT } from '../src/render/theme/tokens';
import { renderDocumentSvg } from '../src/render/svg/document';
import { RAIL_LIFT, RAIL_SIZE } from '../src/document/markerRail';
import { emitDisplayList } from '../src/render/svg/emit';
import { serialize } from '../src/render/svg/element';

beforeAll(async () => {
  await Promise.all(['PostgreSQL', 'Rust', 'Node.js', 'Redis'].map(loadTechnologyIcon));
});

describe('bundled technology recognition', () => {
  it.each([
    ['PostgreSQL', 'postgresql'], [' postgres 16.2 ', 'postgresql'], ['POSTGRESQL v16', 'postgresql'],
    ['Node.js 22', 'nodedotjs'], ['nodejs', 'nodedotjs'], ['Spring   Boot 3.4.1', 'springboot'],
    ['RabbitMQ 4', 'rabbitmq'], ['Redis 7.x', 'redis'], ['Kafka', 'apachekafka'],
    ['.NET 8', 'dotnet'], ['MySQL 8.4', 'mysql'], ['MariaDB', 'mariadb'], ['MongoDB', 'mongodb'],
    ['SQLite', 'sqlite'], ['Python', 'python'], ['React', 'react'], ['NGINX', 'nginx'],
    ['Docker', 'docker'], ['K8s', 'kubernetes'], ['Go 1.23', 'go'], ['TypeScript', 'typescript'],
    ['Rust', 'rust'], [' rust v1.90 ', 'rust'], ['JavaScript', 'javascript'], ['JS', 'javascript'],
    ['C++ 23', 'cplusplus'], ['Kotlin', 'kotlin'], ['Bun', 'bun'], ['Deno', 'deno'],
    ['Next.js 16', 'nextdotjs'], ['Nuxt.js', 'nuxt'], ['Rails', 'rubyonrails'], ['Fast API', 'fastapi'],
    ['Elasticsearch', 'elasticsearch'], ['DuckDB', 'duckdb'], ['Supabase', 'supabase'],
    ['Terraform', 'terraform'], ['Grafana', 'grafana'], ['OTel', 'opentelemetry'],
    ['GCP', 'googlecloud'], ['Cloudflare', 'cloudflare'], ['Vercel', 'vercel'],
  ])('recognizes %s without changing its text', (value, slug) => {
    expect(technologyIcon(value)?.slug).toBe(slug);
  });

  it.each([
    ['Spring Boot 3 modular monolith (Java 21)', 'springboot'],
    ['PostgreSQL 16 (primary)', 'postgresql'],
    ['Redis 7 cluster, three shards', 'redis'],
    ['Node.js 22 LTS', 'nodedotjs'],
  ])('recognizes one product with a version and words about it: %s', (value, slug) => {
    expect(technologyIcon(value)?.slug).toBe(slug);
  });

  it.each(['InternalDB', 'PostgreSQL-compatible', 'PostgreSQL and Redis', 'Node.js / React', 'Spring Boot 3 on Kubernetes', 'Go service', 'Spring Boot 3 with PostgreSQL 16', 'PostgreSQL 16 and Redis 7'])('uses a neutral mark for ambiguous or custom technology %s', (value) => {
    expect(technologyIcon(value)).toBe(GENERIC_TECHNOLOGY_ICON);
  });

  it.each([undefined, '', '   '])('draws no mark for an empty technology %s', (value) => {
    expect(technologyIcon(value)).toBeUndefined();
  });

  it('suggests only matching brands, without duplicates, preserving versions', () => {
    expect(technologySuggestions('post 16')[0]!.value).toBe('PostgreSQL 16');
    expect(technologySuggestions('mongo')[0]!.value).toBe('MongoDB');
    expect(technologySuggestions('InternalDB')).toEqual([]);
    // Was: Softpedia, DS Automobiles and New Japan Pro-Wrestling, by letters in the middle of a word.
    for (const word of ['FTP', 'Mobile', 'REST', 'ETL']) expect(technologySuggestions(word)).toEqual([]);
    const names = (typed: string) => technologySuggestions(typed).map((suggestion) => suggestion.value);
    expect(names('sql')).toEqual(expect.arrayContaining(['PostgreSQL', 'MySQL']));
    expect([names('dns'), names('proxy')]).toEqual([['NextDNS'], expect.arrayContaining(['HAProxy', 'Envoy Proxy'])]);
    expect(technologySuggestions('Node.js / React')).toEqual([]);
    expect(technologySuggestions('')).toHaveLength(6);
    expect(technologySuggestions('rus 1.90')[0]!.value).toBe('Rust 1.90');
    expect(technologySuggestions('nextjs').map((suggestion) => suggestion.value)).toEqual(['Next.js']);
    expect(technologySuggestions('otel')[0]!.value).toBe('OpenTelemetry');
    const frameworks = technologySuggestions('react');
    expect(frameworks[0]!.icon.slug).toBe('react');
    expect(new Set(frameworks.map((suggestion) => suggestion.icon.slug)).size).toBe(frameworks.length);
  });
});

describe('Quiet corner rendering', () => {
  for (const type of ['service', 'database', 'queue', 'actor', 'component'] as const) {
    it(`keeps a ${type}'s size, name, role and description while replacing only its technology line`, () => {
      const node = createNode({ type, x: 10, y: 20, text: 'Orders', technology: 'PostgreSQL 16', description: 'Stores orders.' });
      const ctx = describeContext(LIGHT);
      const natural = naturalArchitectureSize(node, ctx);
      expect(natural.fits).toBe(true);
      const sized = { ...node, width: natural.width, height: natural.height };
      const svg = emitDisplayList(describeNode(sized, ctx)).map(serialize).join('');
      expect(svg).toContain('<title>PostgreSQL 16</title>');
      expect(svg).toContain(nodeTechnologyIcon(node)!.path);
      expect(svg).toContain('Orders');
      expect(svg).toContain('Stores orders.');
      expect(svg).not.toContain('[PostgreSQL');
      expect(node.technology).toBe('PostgreSQL 16');
      expect(nodeReading(node)).toContain('PostgreSQL 16');
      expect(describeNode(sized, ctx)).toMatchObject({ width: sized.width, height: sized.height });
    });
  }

  it('does not grow a service merely to fit a recognized technology', () => {
    const node = createNode({ type: 'service', x: 0, y: 0, text: 'Orders', technology: 'PostgreSQL 16' });
    expect(naturalArchitectureSize(node, describeContext(LIGHT))).toMatchObject({ width: node.width, height: node.height, fits: true });
  });

  it('exports the bundled Rust path and version without any external image', () => {
    const node = createNode({ type: 'service', x: 0, y: 0, technology: 'Rust 1.90' });
    const { svg } = renderDocumentSvg({ ...createDocument('Rust'), nodes: [node] });
    expect(svg).toContain(technologyIcon('Rust')!.path);
    expect(svg).toContain('<title>Rust 1.90</title>');
    expect(svg).not.toMatch(/<image|(?:href|src)="https?:/);
  });

  it('writes a technology that has no logo of its own on the shape, beside the same plain mark on canvas and export', () => {
    const node = createNode({ type: 'service', x: 0, y: 0, text: 'Pricing', technology: 'Internal engine / Redis 7' });
    const { svg } = renderDocumentSvg({ ...createDocument('Custom technology'), nodes: [node] });
    expect(svg).toContain(GENERIC_TECHNOLOGY_ICON.path);
    expect(svg).toContain('<title>Internal engine / Redis 7</title>');
    // The plain mark alone said only that something was typed: every such technology was one chip.
    expect(svg).toContain('[Internal engine / Redis 7]');
    expect(nodeTechnologyIcon(node)).toBe(GENERIC_TECHNOLOGY_ICON);
    expect(technologyWritten(node)).toBe(true);
    // A product with a logo is its logo, as before, loaded yet or not.
    expect(technologyWritten({ ...node, technology: 'PostgreSQL 16' })).toBe(false);
    expect(renderDocumentSvg({ ...createDocument('Known'), nodes: [{ ...node, technology: 'PostgreSQL 16' }] }).svg).not.toContain('[PostgreSQL');
  });

  it('does not write a technology the name already says', () => {
    // An agent drew SendGrid as a shape called "SendGrid" with SendGrid as its technology: the box read
    // "SendGrid [SendGrid]".
    const sendGrid = createNode({ type: 'service', x: 0, y: 0, text: 'SendGrid', technology: 'SendGrid' });
    expect(technologyWritten(sendGrid)).toBe(false);
    expect(technologyWritten({ ...sendGrid, text: 'SendGrid email' })).toBe(false);
    expect(technologyWritten({ ...sendGrid, text: 'Mail-Sender', technology: 'mail sender' })).toBe(false);
    const { svg } = renderDocumentSvg({ ...createDocument('Named'), nodes: [sendGrid] });
    expect(svg).not.toContain('[SendGrid]');
    // The plain mark stays: the file still says a technology was typed.
    expect(svg).toContain(GENERIC_TECHNOLOGY_ICON.path);
    // Only whole words count: "Sender" does not say "SendGrid", nor "Mail" say "In-house mailer".
    expect(technologyWritten({ ...sendGrid, text: 'Sender' })).toBe(true);
    expect(technologyWritten({ ...sendGrid, text: 'Mail', technology: 'In-house mailer' })).toBe(true);
  });

  it('writes it only where the shape has a line to spare, and never at the cost of its description', () => {
    const described = createNode({ type: 'service', x: 0, y: 0, text: 'Pricing', description: 'Works out what an order costs.', technology: 'Internal engine' });
    // A box sized before technologies were written holds its description and no more: nothing is taken from it.
    const before = renderDocumentSvg({ ...createDocument('Sized'), nodes: [described] }).svg;
    expect(before).toContain('Works out what an order');
    // Sized for its words now, it has the line.
    const sized = sizeToFit(described, describeContext(LIGHT));
    expect(sized.height).toBeGreaterThan(described.height);
    const after = renderDocumentSvg({ ...createDocument('Sized'), nodes: [sized] }).svg;
    expect(after).toContain('[Internal engine]');
    expect(after).toContain('Works out what an order');
  });

  it.each([LIGHT, DARK])('uses muted theme ink in $name without a badge background', (theme) => {
    const node = createNode({ type: 'service', x: 0, y: 0, technology: 'Redis' });
    const mark = describeNode(node, describeContext(theme)).shapes.at(-1);
    expect(mark).toMatchObject({ t: 'group', title: 'Redis', children: [{ t: 'path', fill: theme.textMuted }] });
  });

  it('attaches to the data-store glyph as it scales, independently of document position', () => {
    const node = createNode({ type: 'database', x: -300, y: 900, width: 240, height: 220, technology: 'Postgres' });
    const glyph = dataStoreGlyphBounds({ ...node, x: 0, y: 0 });
    const mark = technologyMarkBounds(node)!;
    // Off the glyph's top-right corner: right of it, and wholly above its side's first connection
    // point (a quarter of the way down), so no connector into that side runs through the logo.
    expect(mark.x).toBeGreaterThan(glyph.right);
    expect(mark.y).toBeLessThan(glyph.top);
    expect(mark.y + mark.height).toBeLessThan(glyph.top + (glyph.bottom - glyph.top) * 0.25 - 4);
  });

  it('sits at the corner end of the marker rail on every other architecture shape', () => {
    const node = createNode({ type: 'service', x: 40, y: 40, technology: 'Redis' });
    const mark = technologyMarkBounds(node)!;
    // Flush with the right edge and wholly above the top one, so it never meets a connector
    // leaving the right side or that connector's label.
    expect(mark.x + mark.width).toBe(node.width);
    expect(mark.y + mark.height).toBeLessThan(0);
  });

  it('never adds a technology mark to annotation or boundary shapes', () => {
    for (const type of ['note', 'text', 'code', 'group', 'ellipse'] as const) {
      const node = { ...createNode({ type, x: 0, y: 0 }), technology: 'PostgreSQL' };
      expect(technologyMarkBounds(node)).toBeUndefined();
    }
  });

  it('embeds the same local path and full technology in a zero-padding SVG export', () => {
    const node = createNode({ type: 'service', x: -100, y: -200, technology: 'Node.js 22' });
    const { svg, width, height } = renderDocumentSvg({ ...createDocument('Technology'), nodes: [node] }, { padding: 0 });
    expect(svg).toContain(technologyIcon(node.technology)!.path);
    expect(svg).toContain('<title>Node.js 22</title>');
    // The mark sits in the marker rail above the corner: the picture grows up to hold it, not sideways.
    expect(width).toBe(node.width);
    expect(height).toBe(node.height + RAIL_SIZE + RAIL_LIFT);
    expect(svg).not.toMatch(/<image|(?:href|src)="https?:|\[Node\.js/);
  });
});
