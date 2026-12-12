import type { ChangeCategory, ReleaseNotePart } from './types';

/*
 * A release's notes, read into something a page can set as an article: sections by who a change is
 * for, groups by the kind of change, and inside them paragraphs, lists and code.
 *
 * The changelog is the only source, and it writes a small, fixed Markdown: headings, bullets (one
 * level nested), paragraphs, fenced code, and inline bold, emphasis, code and links. That is all
 * this reads; anything else is shown as the text it is. Nothing here makes HTML, so there is
 * nothing to sanitise, and nothing is classified that the changelog did not classify itself: a
 * group is "Fixed" because its heading says so, never because of what a bullet seems to be about.
 *
 * Pure and bounded: one pass over the lines, and patterns that take time in proportion to the text.
 */

export type Inline =
  | { kind: 'text' | 'strong' | 'em' | 'code'; text: string }
  | { kind: 'link'; text: string; href: string };

export interface ArticleItem {
  /** A bullet's own bold opening, when it is followed by the rest: the change's name. */
  lead?: string;
  text: Inline[];
  children: ArticleItem[];
}

export type ArticleBlock =
  | { kind: 'paragraph'; text: Inline[] }
  | { kind: 'list'; items: ArticleItem[] }
  | { kind: 'code'; text: string };

export interface ArticleGroup {
  /** The Keep a Changelog heading it was written under, or null for any other heading (or none). */
  category: ChangeCategory | null;
  /** The heading as written, when it is not one of those; null for a category or for no heading. */
  title: string | null;
  blocks: ArticleBlock[];
}

export interface ArticleSection {
  platform: 'shared' | 'desktop' | 'web' | null;
  /** The prerelease these changes were first written for, when they were folded into a release. */
  from: string | null;
  groups: ArticleGroup[];
}

const CATEGORIES: readonly ChangeCategory[] = ['added', 'changed', 'deprecated', 'removed', 'fixed', 'security'];

/** How each kind of change is headed on the page: the changelog's own word, except its first. */
export const CATEGORY_LABELS: Record<ChangeCategory, string> = {
  added: 'New',
  changed: 'Changed',
  deprecated: 'Deprecated',
  removed: 'Removed',
  fixed: 'Fixed',
  security: 'Security',
};

/** Who a part of the notes is for, as a reader would say it. */
export const PLATFORM_LABELS: Record<NonNullable<ArticleSection['platform']>, string> = {
  shared: 'Web and desktop',
  desktop: 'Desktop',
  web: 'Web',
};

const REPO = 'acltabontabon/draft-canvas';
const DOCS = 'https://draftcanvas.dev/docs/';

/**
 * Where a link in the notes leads, or null for one that leads nowhere a browser should go.
 *
 * The changelog links the way a file in the repository does: `docs/guides/library.md#projects` is
 * the guide, which the site publishes at `/docs/library/#projects` (the site’s own `scripts/docs.mjs`); any
 * other path in the repository is that file as it was at the release's own tag. Only `http:` and
 * `https:` addresses are ever opened: anything with another scheme stays the words it was.
 */
export function resolveNoteLink(href: string, tag: string): string | null {
  const target = href.trim();
  if (/^https?:\/\//i.test(target)) return target;
  if (/^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith('//') || target.startsWith('#') || target.startsWith('/')) return null;
  const [path = '', anchor] = target.replace(/^\.\//, '').split('#');
  if (!path || path.split('/').includes('..')) return null;
  const hash = anchor ? `#${anchor}` : '';
  const doc = /^docs\/(?:[\w-]+\/)*([\w-]+)\.md$/.exec(path);
  if (doc) return doc[1] === 'index' ? `${DOCS}${hash}` : `${DOCS}${doc[1]!.toLowerCase()}/${hash}`;
  return `https://github.com/${REPO}/blob/${tag}/${path}${hash}`;
}

/**
 * The tag a release's notes were written at, going by its version alone: a prerelease is a desktop
 * preview's own tag. A part that was written at another says so itself (`ReleaseNotePart.tag`).
 */
export function releaseTag(version: string): string {
  return /^\d+\.\d+\.\d+-/.test(version) ? `desktop-v${version}` : `v${version}`;
}

const INLINE = /\*\*([^*]+)\*\*|`([^`]+)`|\[([^\]]+)\]\(([^)\s]+)\)|(?<![\w*])\*([^*\s][^*]*)\*(?![\w*])|(?<![\w_])_([^_\s][^_]*)_(?![\w_])|<(https?:\/\/[^>\s]+)>/g;

/**
 * Bold, emphasis, code and links, `<https://…>` autolinks included (1.11.0's notes have them);
 * everything else is the text it is. Code inside bold is bold text.
 */
export function inlineOf(text: string, tag: string): Inline[] {
  const parts: Inline[] = [];
  const say = (kind: 'text' | 'strong' | 'em' | 'code', value: string) => {
    const last = parts[parts.length - 1];
    if (last && last.kind === kind && kind === 'text') last.text += value;
    else if (value) parts.push({ kind, text: value });
  };
  let at = 0;
  for (const match of text.matchAll(INLINE)) {
    say('text', text.slice(at, match.index));
    if (match[1] !== undefined) say('strong', match[1].replace(/`/g, ''));
    else if (match[2] !== undefined) say('code', match[2]);
    else if (match[3] !== undefined) {
      const label = match[3].replace(/[`*]/g, '');
      const href = resolveNoteLink(match[4]!, tag);
      if (href) parts.push({ kind: 'link', text: label, href });
      else say('text', label);
    } else if (match[7] !== undefined) parts.push({ kind: 'link', text: match[7], href: match[7] });
    else say('em', (match[5] ?? match[6])!);
    at = match.index + match[0].length;
  }
  say('text', text.slice(at));
  return parts;
}

/** `**Name** — what it does` → its name and the rest; a bullet written any other way has no lead. */
function itemOf(text: string, tag: string): ArticleItem {
  const named = /^\*\*([^*]+)\*\*(\s*[—–:]\s*|\s+-\s+|\s+)(\S[\s\S]*)$/.exec(text);
  // Bold that only opens a sentence ("**Present** now walks…") is emphasis, not the change's name.
  if (!named || (named[2]!.trim() === '' && !/[.:!?]$/.test(named[1]!))) return { text: inlineOf(text, tag), children: [] };
  const lead = named[1]!.replace(/`/g, '').replace(/[.:]$/, '');
  const rest = named[3]!;
  // In the changelog the rest runs on after a dash; set under its name it is a sentence of its own.
  return { lead, text: inlineOf(rest.charAt(0).toUpperCase() + rest.slice(1), tag), children: [] };
}

function groupsOf(body: string, tag: string): ArticleGroup[] {
  const groups: ArticleGroup[] = [];
  let group: ArticleGroup | null = null;
  let fence: string[] | null = null;
  let afterBlank = true;
  // The bullet a wrapped line carries on, until a blank line ends it.
  let open: ArticleItem | null = null;
  const into = (): ArticleGroup => {
    if (!group) {
      group = { category: null, title: null, blocks: [] };
      groups.push(group);
    }
    return group;
  };
  for (const raw of body.split(/\r?\n/)) {
    if (fence) {
      if (raw.trimStart().startsWith('```')) {
        into().blocks.push({ kind: 'code', text: fence.join('\n') });
        fence = null;
      } else fence.push(raw);
      continue;
    }
    const line = raw.trim();
    if (!line) {
      afterBlank = true;
      open = null;
      continue;
    }
    if (line.startsWith('```')) {
      fence = [];
      continue;
    }
    const heading = /^#{1,6}\s+(.+)$/.exec(line);
    if (heading) {
      const title = heading[1]!.trim();
      const category = CATEGORIES.find((name) => name === title.toLowerCase()) ?? null;
      group = { category, title: category ? null : title.replace(/[`*]/g, ''), blocks: [] };
      groups.push(group);
      afterBlank = true;
      open = null;
      continue;
    }
    const blocks = into().blocks;
    const last = blocks[blocks.length - 1];
    const bullet = /^(\s*)(?:[-*]|\d+\.)\s+(.*)$/.exec(raw);
    if (bullet) {
      const item = itemOf(bullet[2]!, tag);
      const list = last?.kind === 'list' ? last : null;
      const parent = list && bullet[1]!.length >= 2 ? list.items[list.items.length - 1] : undefined;
      if (parent) parent.children.push(item);
      else if (list) list.items.push(item);
      else blocks.push({ kind: 'list', items: [item] });
      open = item;
    } else if (open) {
      open.text = [...open.text, ...inlineOf(` ${line}`, tag)];
    } else if (last?.kind === 'paragraph' && !afterBlank) {
      last.text = [...last.text, ...inlineOf(` ${line}`, tag)];
    } else blocks.push({ kind: 'paragraph', text: inlineOf(line, tag) });
    afterBlank = false;
  }
  // A fence the changelog never closed is still the code it was.
  if (fence) into().blocks.push({ kind: 'code', text: fence.join('\n') });
  return groups.filter((one) => one.blocks.length > 0 || one.title !== null);
}

/** A release's notes as an article. Links are resolved against the release's own tag. */
export function readArticle(parts: ReleaseNotePart[], version: string): ArticleSection[] {
  const tag = releaseTag(version);
  return parts
    .map((part) => ({ platform: part.platform ?? null, from: part.from ?? null, groups: groupsOf(part.body, part.tag ?? (part.from ? releaseTag(part.from) : tag)) }))
    .filter((section) => section.groups.length > 0);
}

const plain = (inline: Inline[]): string => inline.map((part) => part.text).join('');

/** Every line of a release's notes as plain words, for finding a release by what it says. */
export function articleLines(sections: ArticleSection[]): string[] {
  const lines: string[] = [];
  const item = (one: ArticleItem) => {
    lines.push(one.lead ? `${one.lead}: ${plain(one.text)}` : plain(one.text));
    one.children.forEach(item);
  };
  for (const section of sections) {
    for (const group of section.groups) {
      if (group.title) lines.push(group.title);
      for (const block of group.blocks) {
        if (block.kind === 'paragraph') lines.push(plain(block.text));
        else if (block.kind === 'code') lines.push(block.text);
        else block.items.forEach(item);
      }
    }
  }
  return lines;
}
