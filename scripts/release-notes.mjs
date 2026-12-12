#!/usr/bin/env node
// The body of a GitHub release, from CHANGELOG.md — the one source of truth for what changed (see
// changelog.mjs for how a section says who a change is for).
//
//   node scripts/release-notes.mjs <tag>                          prints the release body
//   node scripts/release-notes.mjs <tag> --platform desktop|web   previews one platform's notes
//   node scripts/release-notes.mjs v1.10.0 --draft                previews a release with no section yet
//
// A `vX.Y.Z` tag is a Draft Canvas release: the web app and the desktop app, one
// version, one GitHub release. Minor and major releases lead with the demo and ways to get it;
// stable patches lead with their changes and collapse first-time installation guidance. Stable
// minor/major releases use the changelog's marked highlights as a launch page with direct downloads.
// A patch can opt into that page with <!-- launch -->, keeping its fixes ahead of the series overview.
// A `desktop-vX.Y.Z-alpha.N` tag is a desktop preview ahead of the release it leads to:
// it leads with the desktop reel, lists only what reaches the desktop app, and has no "Get it"
// (there's nothing yet to open on the web).

import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ChangelogError, REPO, parseChangelog, parseVersion, releaseNotes, unwrap, versionFromTag, whatsNew, withDraft } from './changelog.mjs';

export { unwrap };

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const releaseMedia = join(root, 'docs/media/releases');

/** A version's section of the changelog, whole and without its heading; null when there is none. */
export function changelogSection(changelog, version) {
  const entry = parseChangelog(changelog).find((candidate) => candidate.version === version);
  if (!entry) return null;
  const lines = changelog.split(/\r?\n/);
  const end = lines.findIndex((line, index) => index >= entry.line && line.startsWith('## '));
  return lines
    .slice(entry.line, end === -1 ? undefined : end)
    .join('\n')
    .trim();
}

const HOMEBREW = '- **macOS with Homebrew:** `brew install --cask acltabontabon/tap/draft-canvas`.';

export function getIt(version) {
  // A prerelease of everything (vX.Y.Z-rc.N) is served by Draft Canvas Preview and never by the
  // Stable editor (scripts/release-channel.mjs), so its page must not send anyone to draftcanvas.dev
  // for it. Homebrew follows stable releases only.
  const stable = /^\d+\.\d+\.\d+$/.test(version);
  return [
    '### Get it',
    '',
    stable
      ? '- **On the web:** [draftcanvas.dev](https://draftcanvas.dev/). Open the editor without an account.'
      : '- **On the web:** [preview.draftcanvas.dev](https://preview.draftcanvas.dev/), Draft Canvas Preview. It keeps its diagrams apart from the editor at draftcanvas.dev, which stays on the latest release.',
    `- **Desktop (macOS and Windows):** the installers under **Assets** below. Installed copies update themselves.`,
    ...(stable ? [HOMEBREW] : []),
  ].join('\n');
}

/**
 * The command-line tool and the GitHub Action that runs it, for a release that carries them.
 * `desktop-release.yml` attaches `Draft-Canvas_<version>_cli.mjs` to every release from 2.0 on,
 * previews included; an earlier release has no such file, so its page must not link one. The
 * action (`action.yml`) takes a `vX.Y.Z` tag only, so a desktop preview links the file alone.
 */
export function commandLine(tag) {
  const { version, desktopPreview } = versionFromTag(tag);
  if (parseVersion(version).major < 2) return '';
  const file = `Draft-Canvas_${version}_cli.mjs`;
  const guide = 'https://draftcanvas.dev/docs/checking-a-diagram/';
  return [
    '### Command line and CI',
    '',
    `- **Command-line tool:** [\`${file}\`](https://github.com/${REPO}/releases/download/${tag}/${file}), one file for Node 20 or later: \`node ${file} --help\`. It reads diagrams, never changes one and has no network code, and is covered by \`SHA256SUMS.txt\` and the release's build attestation. See [Checking a diagram](${guide}#from-the-command-line).`,
    ...(desktopPreview
      ? []
      : [`- **GitHub Action:** \`uses: ${REPO}@${tag}\` reviews what a pull request changes about the architecture and writes the report to the job summary. See [As a GitHub Action](${guide}#as-a-github-action).`]),
  ].join('\n');
}

/** The web app's own ways in, for a preview of the web notes alone. */
export function getItOnTheWeb() {
  return [
    '### Get it',
    '',
    '- **On the web:** [draftcanvas.dev](https://draftcanvas.dev/). Open the editor without an account.',
  ].join('\n');
}

export const FIRST_LAUNCH = [
  '### Opening the desktop app the first time',
  '',
  'The desktop installers are not signed or notarized, so your OS warns you the first time. They are built by this repository’s release workflow from the tagged source, and `SHA256SUMS.txt` lists their checksums.',
  '',
  '- **macOS:** open the .dmg and drag Draft Canvas to Applications. On first launch macOS says it can’t verify the app: open **System Settings → Privacy & Security**, scroll to the message about Draft Canvas and choose **Open Anyway**. Or, once, in Terminal: `xattr -dr com.apple.quarantine "/Applications/Draft Canvas.app"`.',
  '- **Windows:** run the installer. If SmartScreen says it protected your PC, choose **More info → Run anyway**. It installs for your user only and needs no administrator rights.',
].join('\n');

const demo = (tag, file, alt) => `![${alt}](https://raw.githubusercontent.com/${REPO}/${tag}/docs/media/${file})`;

const tableText = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\|/g, '&#124;');

/** Optional, versioned screenshots. Missing manifests leave older releases as they were. */
export function releaseScreenshots(tag, audience = 'all', mediaDirectory = releaseMedia) {
  const { version } = versionFromTag(tag);
  const directory = join(mediaDirectory, `v${version}`);
  const invalid = (message) => new ChangelogError(`Release screenshots for ${tag}: ${message}`);
  let source;
  try {
    const manifest = join(directory, 'screenshots.json');
    if (!lstatSync(manifest).isFile()) throw invalid('screenshots.json must be a regular file.');
    source = readFileSync(manifest, 'utf8');
  } catch (error) {
    if (error instanceof ChangelogError) throw error;
    if (error.code === 'ENOENT') return '';
    throw invalid('could not read screenshots.json.');
  }
  let screenshots;
  try {
    screenshots = JSON.parse(source);
  } catch {
    throw invalid('screenshots.json must contain valid JSON.');
  }
  if (!Array.isArray(screenshots)) throw invalid('screenshots.json must contain an array.');
  if (!['all', 'desktop', 'web'].includes(audience)) throw invalid(`unknown audience "${audience}".`);
  const seen = new Set();
  const images = [];
  for (const screenshot of screenshots) {
    if (!screenshot || typeof screenshot !== 'object' || Array.isArray(screenshot)
      || Object.keys(screenshot).some((key) => !['file', 'alt', 'platform'].includes(key))) {
      throw invalid('each entry must contain only file, alt and platform.');
    }
    const { file, alt, platform } = screenshot;
    // A single lowercase filename, never a directory, URL, traversal or symlink outside the tag.
    if (typeof file !== 'string' || !/^[a-z0-9][a-z0-9-]*\.png$/.test(file)) throw invalid('file must be a lowercase PNG filename, such as review-panel.png.');
    if (seen.has(file)) throw invalid(`duplicate image "${file}".`);
    seen.add(file);
    if (typeof alt !== 'string' || !alt.trim() || /[\r\n]/.test(alt)) throw invalid(`"${file}" needs a single-line alt description.`);
    if (!['shared', 'desktop', 'web'].includes(platform)) throw invalid(`"${file}" needs platform shared, desktop or web.`);
    try {
      if (!lstatSync(join(directory, file)).isFile()) throw invalid(`"${file}" must be a regular PNG file.`);
      if (!readFileSync(join(directory, file)).subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
        throw invalid(`"${file}" must be a PNG image.`);
      }
    } catch (error) {
      if (error instanceof ChangelogError) throw error;
      throw invalid(`could not read image "${file}".`);
    }
    // Validate every entry, including another platform's: a release must never publish broken media.
    if (audience !== 'all' && platform !== 'shared' && platform !== audience) continue;
    const label = alt.trim().replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/([\\[\]])/g, '\\$1');
    images.push(demo(tag, `releases/v${version}/${file}`, label));
  }
  return images.length ? `### In the app\n\n${images.join('\n\n')}` : '';
}

/** The marked changelog bullets are both the app's news and the release page's feature cards. */
function releaseLandingPage(tag, version, changelog, audience, notes, mediaDirectory, tools) {
  const releases = whatsNew(changelog, audience);
  const news = releases.find((entry) => entry.version === version);
  if (!news) return null;
  const parsed = parseVersion(version);
  const overview = parsed.patch > 0
    ? releases.find((entry) => entry.version === `${parsed.major}.${parsed.minor}.0`) ?? news
    : news;
  const entry = parseChangelog(changelog).find((candidate) => candidate.version === version);
  const intro = unwrap(entry.intro);
  const [headline, ...description] = intro.split(/\n\s*\n/);
  const assets = `https://github.com/${REPO}/releases/download/${tag}`;
  const cards = overview.highlights.map(({ title, description }) =>
    `**${tableText(title)}**${description ? `<br>${tableText(description)}` : ''}`,
  );
  const rows = [];
  for (let at = 0; at < cards.length; at += 2) rows.push(`| ${cards[at]} | ${cards[at + 1] ?? ''} |`);
  const downloads = [];
  if (audience !== 'desktop') downloads.push('**[Open the web editor →](https://app.draftcanvas.dev/)**');
  if (audience !== 'web') {
    downloads.push(
      `**[macOS · Apple silicon](${assets}/Draft-Canvas_${version}_macOS_arm64.dmg)**`,
      `**[macOS · Intel](${assets}/Draft-Canvas_${version}_macOS_x64.dmg)**`,
      `**[Windows · x64](${assets}/Draft-Canvas_${version}_Windows_x64.exe)**`,
    );
  }
  const details = intro && notes.startsWith(intro) ? notes.slice(intro.length).trim() : notes;
  const parts = [
    `## ${headline || `Draft Canvas ${version}`}`,
    ...description,
    `### Get it\n\n${downloads.join(' · ')}`,
    'No Draft Canvas account or diagram server. Your coding agent uses its own AI provider.',
    ...(overview !== news ? [`### In this update\n\n${news.highlights.map(({ title, description }) => `**${tableText(title)}** — ${tableText(description ?? '')}`).join('\n\n')}`] : []),
    demo(tag, 'demo.gif', 'Draft Canvas: draw, explain, and share software architecture'),
    `### Key highlights${overview !== news ? ` from ${parsed.major}.${parsed.minor}` : ''}\n\n| | |\n| --- | --- |\n${rows.join('\n')}`,
  ];
  if (audience !== 'web') parts.push(HOMEBREW);
  if (audience !== 'desktop') {
    parts.push('[Self-host the static editor](https://draftcanvas.dev/docs/self-hosting/).');
  }
  parts.push(...tools);
  const screenshots = releaseScreenshots(tag, audience, mediaDirectory);
  if (screenshots) parts.push(screenshots);
  parts.push(`<details>\n<summary>Everything added, changed and fixed</summary>\n\n${details}\n\n</details>`);
  if (audience !== 'web') {
    parts.push(
      `[Verify your download with SHA256SUMS.txt](${assets}/SHA256SUMS.txt)`,
      `<details>\n<summary>First-time desktop installation</summary>\n\n${FIRST_LAUNCH}\n\n</details>`,
    );
  }
  parts.push(`**[Getting started](https://draftcanvas.dev/docs/getting-started/)** · **[All guides](https://draftcanvas.dev/docs/)** · **[README](https://github.com/${REPO}/blob/${tag}/README.md)**`);
  return `${parts.join('\n\n')}\n`;
}

/**
 * The whole body for a tag, or throws when the changelog has nothing for it. `platform` defaults to
 * what the tag publishes: a desktop preview's notes are the desktop app's; a release's are everyone's.
 */
export function releaseBody(tag, changelog, { platform, mediaDirectory } = {}) {
  const { version, desktopPreview } = versionFromTag(tag);
  const audience = platform ?? (desktopPreview ? 'desktop' : 'all');
  const notes = unwrap(releaseNotes(changelog, { version, platform: audience, tag }));
  const parsed = parseVersion(version);
  const launch = changelogSection(changelog, version)?.includes('<!-- launch -->');
  // On the release's own page, which is where its files are: everyone's notes, or a desktop
  // preview's. One platform's notes asked for by name are a preview of that platform alone.
  const tools = audience === 'all' || (desktopPreview && platform === undefined) ? [commandLine(tag)].filter(Boolean) : [];
  if (!desktopPreview && (parsed.patch === 0 || launch) && parsed.pre.length === 0) {
    const landing = releaseLandingPage(tag, version, changelog, audience, notes, mediaDirectory, tools);
    if (landing) return landing;
  }
  // A patch should explain its fixes first; the product demo belongs to larger releases.
  if (!desktopPreview && parsed.patch > 0 && parsed.pre.length === 0) {
    const access = audience === 'desktop' ? [] : [audience === 'web' ? getItOnTheWeb() : getIt(version)];
    const installation = audience === 'web' ? [] : [
      ...(audience === 'desktop' ? [HOMEBREW] : []),
      `<details>\n<summary>First-time desktop installation</summary>\n\n${FIRST_LAUNCH}\n\n</details>`,
    ];
    return `${[notes, ...access, ...tools, ...installation].join('\n\n')}\n`;
  }
  const parts =
    audience === 'desktop'
      ? [demo(tag, 'desktop-demo.gif', 'Draft Canvas Desktop demo'), notes, ...(!desktopPreview && parsed.pre.length === 0 ? [HOMEBREW] : []), ...tools, FIRST_LAUNCH]
      : audience === 'web'
        ? // A desktop preview never reaches the web, so there's nothing to "get" there yet.
          [demo(tag, 'demo.gif', 'Draft Canvas demo'), ...(desktopPreview ? [] : [getItOnTheWeb()]), notes]
        : [demo(tag, 'demo.gif', 'Draft Canvas demo'), getIt(version), notes, ...tools, FIRST_LAUNCH];
  return `${parts.join('\n\n')}\n`;
}

// `file://${argv[1]}` is never this module's URL on Windows (backslashes, a drive letter), and Node
// runs a script from its real path, so one reached through a link (macOS's /tmp, a linked checkout)
// didn't match either: both exited 0 having done nothing.
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const args = process.argv.slice(2);
  const tag = args.find((arg) => !arg.startsWith('--') && args[args.indexOf(arg) - 1] !== '--platform');
  const platform = args.includes('--platform') ? args[args.indexOf('--platform') + 1] : undefined;
  if (!tag) {
    console.error('Usage: release-notes.mjs <tag> [--platform desktop|web|all] [--draft]');
    process.exit(1);
  }
  try {
    let changelog = readFileSync(join(root, 'CHANGELOG.md'), 'utf8');
    // A preview only: the release workflows never pass it, so a real release still needs its section.
    if (args.includes('--draft')) changelog = withDraft(changelog, versionFromTag(tag).version);
    process.stdout.write(releaseBody(tag, changelog, { platform }));
  } catch (error) {
    console.error(`::error::${error instanceof ChangelogError ? error.message : error}`);
    process.exit(1);
  }
}
