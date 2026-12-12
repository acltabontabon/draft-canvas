import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// The release and deploy rules live in scripts/release-channel.mjs and scripts/deploy-web.mjs, run
// from the default branch. These checks hold the workflows to using them that way: a prerelease must
// not reach production through any entry point, and the job holding Cloudflare credentials must run
// nothing the tag or the artifact supplies.

const WORKFLOWS = resolve(__dirname, '../.github/workflows');
const read = (file: string) => readFileSync(join(WORKFLOWS, file), 'utf8');
const files = readdirSync(WORKFLOWS).filter((file) => /\.ya?ml$/.test(file));

/** One job's block: from `  name:` to the next job at the same indentation. */
function job(text: string, name: string): string {
  const lines = text.split('\n');
  const start = lines.findIndex((line) => line === `  ${name}:`);
  expect(start, `job ${name}`).toBeGreaterThanOrEqual(0);
  const end = lines.findIndex((line, i) => i > start && /^ {2}[a-z][\w-]*:$/.test(line));
  return lines.slice(start, end === -1 ? undefined : end).join('\n');
}

describe('release workflows', () => {
  it('never decide a release by looking for a hyphen in the tag', () => {
    for (const file of files) expect(read(file), file).not.toMatch(/contains\(github\.ref_name, '-'\)/);
  });

  it('classify every release tag with the default branch’s rules before anything else', () => {
    const release = read('release.yml');
    const channel = job(release, 'channel');
    expect(channel).toContain('ref: ${{ github.event.repository.default_branch }}');
    expect(channel).toContain('node scripts/release-channel.mjs classify --tag "$GITHUB_REF_NAME"');
    expect(job(release, 'verification')).toContain('needs: channel');
    const pages = job(release, 'pages');
    expect(pages).toContain("if: needs.channel.outputs.production == 'true'");
    expect(pages).toContain('channel: production');
    expect(pages).not.toMatch(/secrets:/);
    expect(job(release, 'homebrew')).toContain("if: needs.channel.outputs.kind == 'stable'");
    const preview = job(release, 'pages-preview');
    expect(preview).toContain("if: needs.channel.outputs.preview == 'true'");
    expect(preview).toContain('channel: preview');
    expect(preview).not.toMatch(/secrets:/);
    // The site's Preview link is refreshed by the default branch's own workflow, never by this tag.
    const link = job(release, 'site-preview-link');
    expect(link).toContain("if: needs.pages-preview.result == 'success'");
    expect(link).toContain('gh workflow run pages-site.yml --repo "$GITHUB_REPOSITORY" --ref "$DEFAULT_BRANCH"');
    expect(link).not.toMatch(/checkout|secrets\./);
  });

  it('pass Cloudflare credentials to no workflow: only the deploy job’s environment holds them', () => {
    for (const file of files) {
      const text = read(file);
      const uses = text.match(/secrets\.CLOUDFLARE_[A-Z_]+/g) ?? [];
      if (file === 'pages.yml') {
        expect(uses.length, file).toBe(2);
        expect(job(text, 'cloudflare')).toContain('secrets.CLOUDFLARE_API_TOKEN');
      } else {
        expect(uses, file).toEqual([]);
      }
      // The old environment, which retried runs of older tags still name, holds nothing any more.
      expect(text, file).not.toMatch(/name: cloudflare\b/);
    }
  });

  // Was: 2.0.0's release run could not deploy the web (the called workflow saw no Cloudflare
  // credentials), and no dispatch could bring a newer release: bootstrap refuses once records exist
  // and rollback only goes back. A dispatched release is built from its tag like those two are, and
  // the same rules decide.
  it('let a published release be dispatched to a channel, built from its own tag', () => {
    const pages = read('pages.yml');
    expect(pages).toContain('options: [site, release, rollback, bootstrap]');
    expect(job(pages, 'build')).toContain('release | rollback | bootstrap)');
  });

  it('run the deploy from a trusted checkout, never from the artifact', () => {
    const deploy = job(read('pages.yml'), 'cloudflare');
    expect(deploy).toContain("name: ${{ inputs.channel || 'production' }}");
    expect(deploy).toContain("group: web-deploy-${{ inputs.channel || 'production' }}");
    expect(deploy).toContain('ref: ${{ github.event.repository.default_branch }}');
    expect(deploy).toContain('path: trusted');
    expect(deploy).toContain('working-directory: trusted/www/cloudflare');
    expect(deploy).toContain('npm ci --ignore-scripts');
    expect(deploy).toContain('node trusted/scripts/deploy-web.mjs run');
    expect(deploy).toContain('node trusted/scripts/deploy-web.mjs fail');
    expect(deploy).toContain('if: failure() || cancelled()');
    // Nothing from the extracted artifact is installed or executed.
    expect(deploy).not.toMatch(/npx|wrangler deploy|working-directory: (artifact|dist-web)/);
    expect(deploy).not.toMatch(/node (artifact|dist-web)\//);
  });

  it('build a site-only or rollback editor from a published release, run from the default branch', () => {
    const build = job(read('pages.yml'), 'build');
    expect(build).toContain('node scripts/deploy-web.mjs current --channel production --part app');
    expect(build).toContain('SOURCE_REF="refs/tags/$tag" TRUSTED_BRANCHES="$branches" node scripts/verify-source.mjs');
    expect(build).toContain('if [ "$GITHUB_REF" != "refs/heads/$DEFAULT_BRANCH" ]; then');
    expect(read('pages.yml')).not.toContain('release-tag');
  });

  it('decide GitHub’s "Latest" once, from the trusted rules, one release at a time', () => {
    const publish = job(read('desktop-release.yml'), 'publish');
    expect(publish).toContain('group: release-latest');
    expect(publish).toContain('node trusted/scripts/release-channel.mjs latest --tag "$TAG"');
    expect(publish).toContain('--draft=false --latest="$latest"');
  });

  it('wait for the recorded live editor before deploying a site change', () => {
    const site = read('pages-site.yml');
    expect(site).toContain('node scripts/deploy-web.mjs current --channel production --part app');
    expect(site).not.toMatch(/releases\/latest/);
  });
});
