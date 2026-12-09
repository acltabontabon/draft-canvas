import { Fragment, type RefObject } from 'react';
import type { Channel } from '../../lib/channel';
import type { SupportDestination } from '../../lib/support';
import { PRODUCT } from '../../product';
import { versionFace } from '../../releases/standing';
import type { ProductRelease } from '../../releases/types';
import { BrandMark } from '../common/BrandMark';
import { IdentitySketch } from './illustrations';
import { InstalledVersion, NewerVersion, OutLink } from './parts';

/*
 * About, the first of the three sections: what Draft Canvas is, what it stands on, which copy this
 * is, and where to read more. The product is the subject; whoever drew it signs at the foot, the
 * way a drawing is signed.
 */

/** Where to read more, each named for what it is. The notices are a file of the app's own, so they open offline. */
const RESOURCES: { label: string; href: string }[] = [
  { label: 'Website', href: PRODUCT.web.site },
  { label: 'Documentation', href: PRODUCT.links.docs },
  { label: 'GitHub', href: PRODUCT.links.repository },
  { label: 'License', href: PRODUCT.links.license },
  // Relative, so the bundled notices also resolve inside the desktop app.
  { label: 'Third-party notices', href: './THIRD_PARTY_LICENSES.txt' },
];

/**
 * An entirely optional way to give something back, shown only where a destination is set
 * (`PRODUCT.support`, read by `lib/support.ts`). It is a link and nothing more: the app carries no
 * payment code, remembers nothing about it, and never brings it up anywhere else.
 */
function Support({ destination }: { destination: SupportDestination }) {
  return (
    <section className="dc-about-support" aria-labelledby="dc-about-support-title">
      <div className="dc-about-support-words">
        <h4 id="dc-about-support-title">Help keep the canvas open.</h4>
        <p>
          {PRODUCT.name} is independently built, free and open source. If it has helped you explain software better, consider supporting its
          continued development.
        </p>
      </div>
      <OutLink className="dc-about-support-action" href={destination.url}>
        Support via {destination.provider}
        <span aria-hidden="true"> ↗</span>
      </OutLink>
    </section>
  );
}

export function AboutView({
  installed,
  channel,
  latest,
  unread,
  support,
  headingRef,
  onWhatsNew,
  onHistory,
}: {
  installed: string;
  channel: Channel;
  /** The release What's New leads with, if there is one. */
  latest: ProductRelease | null;
  unread: boolean;
  support: SupportDestination | null;
  headingRef: RefObject<HTMLHeadingElement | null>;
  onWhatsNew: () => void;
  onHistory: () => void;
}) {
  return (
    <div className="dc-about">
      <div className="dc-about-identity">
        <div className="dc-about-identity-words">
          <div className="dc-about-brand">
            <BrandMark />
            <h3 className="dc-about-name" ref={headingRef} tabIndex={-1}>
              {PRODUCT.name}
            </h3>
          </div>
          <p className="dc-about-positioning">
            {PRODUCT.positioning.map((line) => (
              // Each sentence is a unit: the line breaks between them before it breaks inside one.
              <Fragment key={line}>
                <span>{line}</span>{' '}
              </Fragment>
            ))}
          </p>
          <p className="dc-about-philosophy">
            {PRODUCT.philosophy.map((line) => (
              // The space sits between the sentences, not inside one, so a narrow window breaks there.
              <Fragment key={line}>
                <span>{line}</span>{' '}
              </Fragment>
            ))}
          </p>
        </div>
        <IdentitySketch />
      </div>

      <dl className="dc-about-principles">
        {PRODUCT.principles.map((principle) => (
          <div key={principle.name}>
            <dt>{principle.name}</dt>
            <dd>{principle.detail}</dd>
          </div>
        ))}
      </dl>

      <div className="dc-about-installed">
        <div className="dc-about-installed-version">
          <InstalledVersion version={installed} channel={channel} />
          <NewerVersion channel={channel} />
        </div>
        <button type="button" className="dc-about-textlink dc-about-whats-new" onClick={onWhatsNew}>
          {unread && <span className="dc-release-dot" aria-hidden="true" />}
          <span>
            {latest ? `What’s new in ${versionFace(latest.version).number}` : 'What’s New'}
            {unread && <span className="dc-sr-only">, new</span>}
          </span>
          <span aria-hidden="true"> →</span>
        </button>
      </div>

      <nav className="dc-about-resources" aria-label="Draft Canvas elsewhere">
        {RESOURCES.map((resource) => (
          <OutLink key={resource.label} className="dc-about-resource" href={resource.href}>
            {resource.label}
          </OutLink>
        ))}
        <button type="button" className="dc-about-resource" onClick={onHistory}>
          Release notes
        </button>
      </nav>

      {support && <Support destination={support} />}

      <p className="dc-about-signature">
        <span className="dc-about-signature-by">Drawn by</span> <span className="dc-about-signature-name">{PRODUCT.author}</span>
        <svg className="dc-about-signature-line" viewBox="0 0 150 10" fill="none" aria-hidden="true" focusable="false" preserveAspectRatio="none">
          <path d="M2 6c20-4 44-3 66 0s46 3 80-3" />
        </svg>
      </p>
    </div>
  );
}
