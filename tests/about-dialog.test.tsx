import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { supportDestination } from '../src/lib/support';
import { PRODUCT } from '../src/product';
import type { ProductRelease } from '../src/releases/types';
import { useUiStore } from '../src/store/uiStore';
import { AboutExperience } from '../src/ui/About';
import { AboutDialog } from '../src/ui/common/AboutDialog';

/*
 * About, the first of the dialog's three sections: what Draft Canvas is, which copy is running,
 * where to read more, and (only where a destination is set) a way to support it. The release
 * sections are `whats-new-view.test.tsx`.
 */

const RELEASES: ProductRelease[] = [
  { version: '1.22.0', date: '2026-11-26', summary: 'Every version of your diagram.', highlights: [{ title: 'History' }] },
  { version: '1.21.0', date: '2026-11-22', summary: 'Take a shape down.', highlights: [{ title: 'Outage' }] },
];

// A made-up address, used only in tests: no destination is committed.
const FAKE_PAYPAL = 'https://www.paypal.com/donate/?hosted_button_id=NOTAREALBUTTON';

describe('About', () => {
  beforeEach(() => {
    useUiStore.setState({ aboutOpen: true, aboutView: 'about', updateReady: false, lastSeenProductRelease: PRODUCT.version });
  });

  it('renders nothing when closed', () => {
    useUiStore.setState({ aboutOpen: false });
    const { container } = render(<AboutDialog />);
    expect(container).toBeEmptyDOMElement();
  });

  it('opens on About, named for where it is', () => {
    render(<AboutDialog />);
    const dialog = screen.getByRole('dialog', { name: 'About Draft Canvas' });
    const sections = within(dialog).getByRole('navigation', { name: 'About' });
    expect(within(sections).getByRole('button', { name: 'About' })).toHaveAttribute('aria-current', 'page');
    expect(within(sections).getByRole('button', { name: /What’s New/ })).not.toHaveAttribute('aria-current');
    expect(within(sections).getByRole('button', { name: /History/ })).not.toHaveAttribute('aria-current');
  });

  it('says what the product is and what it stands on', () => {
    render(<AboutExperience installed="1.22.0" channel="stable" releases={RELEASES} support={null} />);
    expect(screen.getByRole('heading', { name: 'Draft Canvas' })).toBeInTheDocument();
    expect(screen.getByText('The architecture diagram you can trust.')).toBeInTheDocument();
    for (const line of ['Freeform by nature.', 'Grounded by choice.', 'Aware by default.']) expect(screen.getByText(line)).toBeInTheDocument();
    for (const principle of ['Open source', 'Local-first', 'Private by design', 'No account, no telemetry']) {
      expect(screen.getByText(principle)).toBeInTheDocument();
    }
  });

  it('links to the product, and to nothing personal', () => {
    const { baseElement } = render(<AboutExperience installed="1.22.0" channel="stable" releases={RELEASES} support={null} />);
    const elsewhere = screen.getByRole('navigation', { name: 'Draft Canvas elsewhere' });
    const hrefs = Object.fromEntries(within(elsewhere).getAllByRole('link').map((link) => [link.textContent!.replace(' (opens in your browser)', ''), link.getAttribute('href')]));
    expect(hrefs).toEqual({
      Website: 'https://draftcanvas.dev/',
      Documentation: PRODUCT.links.docs,
      GitHub: 'https://github.com/acltabontabon/draft-canvas',
      License: PRODUCT.links.license,
      'Third-party notices': './THIRD_PARTY_LICENSES.txt',
    });
    for (const link of within(elsewhere).getAllByRole('link')) {
      expect(link).toHaveAttribute('target', '_blank');
      expect(link).toHaveAttribute('rel', 'noreferrer');
    }
    // Release notes are a section of this dialog, not a page somewhere else.
    expect(within(elsewhere).getByRole('button', { name: 'Release notes' })).toBeInTheDocument();
    // Every address is a web page or the app's own file: no mail, no profile, no other donation page.
    for (const link of Array.from(baseElement.querySelectorAll('a'))) {
      const href = link.getAttribute('href')!;
      expect(href).toMatch(/^(https:\/\/(draftcanvas\.dev|github\.com\/acltabontabon\/draft-canvas)|\.\/THIRD_PARTY_LICENSES\.txt)/);
    }
    expect(baseElement.textContent).not.toMatch(/linkedin|ko-fi|portfolio/i);
  });

  it('is signed, small, by who drew it', () => {
    render(<AboutExperience installed="1.22.0" channel="stable" releases={RELEASES} support={null} />);
    expect(screen.getByText('Drawn by')).toBeInTheDocument();
    expect(screen.getByText(PRODUCT.author)).toBeInTheDocument();
  });

  it('“Release notes” goes to the history, “What’s new” to What’s New', async () => {
    const user = userEvent.setup();
    render(<AboutExperience installed="1.22.0" channel="stable" releases={RELEASES} support={null} />);
    await user.click(screen.getByRole('button', { name: 'Release notes' }));
    expect(screen.getByRole('dialog', { name: 'Release History' })).toBeInTheDocument();
    await user.click(within(screen.getByRole('navigation', { name: 'About' })).getByRole('button', { name: 'About' }));
    await user.click(screen.getByRole('button', { name: /What’s new in 1\.22/ }));
    expect(screen.getByRole('dialog', { name: 'What’s New' })).toBeInTheDocument();
  });
});

describe('the installed version', () => {
  beforeEach(() => {
    useUiStore.setState({ aboutOpen: true, aboutView: 'about', updateReady: false, lastSeenProductRelease: PRODUCT.version });
  });

  it('is said with its channel', () => {
    const { rerender } = render(<AboutExperience installed="1.22.0" channel="stable" releases={RELEASES} support={null} />);
    expect(screen.getByText('Version 1.22.0, Stable channel')).toBeInTheDocument();
    expect(screen.getByText('Stable')).toBeInTheDocument();
    rerender(<AboutExperience installed="2.0.0-beta.2" channel="preview" releases={RELEASES} support={null} />);
    expect(screen.getByText('Version 2.0.0-beta.2, Preview channel')).toBeInTheDocument();
    expect(screen.getByText('Preview')).toHaveAttribute('data-channel', 'preview');
    rerender(<AboutExperience installed="1.22.0" channel="self-hosted" releases={RELEASES} support={null} />);
    expect(screen.getByText('Version 1.22.0, a self-hosted copy')).toBeInTheDocument();
  });

  it('is never called the latest when nothing has said so', () => {
    const { baseElement } = render(<AboutExperience installed="1.22.0" channel="stable" releases={RELEASES} support={null} />);
    expect(baseElement.textContent).not.toMatch(/latest|up to date|newer|current version/i);
  });

  it('says a newer version is ready once this tab has fetched one, with the one thing to do about it', () => {
    useUiStore.setState({ updateReady: true });
    render(<AboutExperience installed="1.22.0" channel="stable" releases={RELEASES} support={null} />);
    expect(screen.getByText(/A newer version is ready\./)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reload to update' })).toBeInTheDocument();
    // What's New is still a press away: the two are different things.
    expect(screen.getByRole('button', { name: /What’s new in 1\.22/ })).toBeInTheDocument();
  });

  it('this build’s own About names its own version', () => {
    render(<AboutDialog />);
    expect(screen.getByText(new RegExp(`^Version ${PRODUCT.version.replace(/[.+]/g, '\\$&')},`))).toBeInTheDocument();
  });
});

describe('supporting Draft Canvas', () => {
  beforeEach(() => {
    useUiStore.setState({ aboutOpen: true, aboutView: 'about', updateReady: false, lastSeenProductRelease: PRODUCT.version });
  });

  it('with no destination set there is no action and no heading left behind', () => {
    const { baseElement } = render(<AboutExperience installed="1.22.0" channel="stable" releases={RELEASES} support={supportDestination({ paypal: null })} />);
    expect(screen.queryByText('Help keep the canvas open.')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Support/i })).not.toBeInTheDocument();
    expect(baseElement.textContent).not.toMatch(/paypal|donat|support/i);
    expect(baseElement.querySelector('.dc-about-support')).toBeNull();
  });

  it('this build offers it only if its own destination is a real one', () => {
    const { baseElement } = render(<AboutDialog />);
    expect(baseElement.querySelector('.dc-about-support') !== null).toBe(supportDestination(PRODUCT.support) !== null);
  });

  it('with a destination set it is one link, opened in the person’s own browser', () => {
    const { baseElement } = render(<AboutExperience installed="1.22.0" channel="stable" releases={RELEASES} support={supportDestination({ paypal: FAKE_PAYPAL })} />);
    const section = screen.getByRole('region', { name: 'Help keep the canvas open.' });
    expect(within(section).getByText(/independently built, free and open source\. If it has helped you explain software better, consider supporting its continued development\./)).toBeInTheDocument();
    const link = within(section).getByRole('link', { name: /Support via PayPal/ });
    expect(link).toHaveAttribute('href', FAKE_PAYPAL);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noreferrer');
    // A link and nothing more: no form, no frame, no script, no image from anywhere.
    expect(baseElement.querySelectorAll('form, iframe, script, img')).toHaveLength(0);
  });

  it('is offered in About and in no other section', async () => {
    const user = userEvent.setup();
    render(<AboutExperience installed="1.22.0" channel="stable" releases={RELEASES} support={supportDestination({ paypal: FAKE_PAYPAL })} />);
    const sections = screen.getByRole('navigation', { name: 'About' });
    for (const name of [/What’s New/, /History/]) {
      await user.click(within(sections).getByRole('button', { name }));
      expect(screen.queryByRole('link', { name: /Support via PayPal/ })).not.toBeInTheDocument();
    }
  });
});
