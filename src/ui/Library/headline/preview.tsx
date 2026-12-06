/**
 * Development only: every headline and every mark, as Home sets them, on one page.
 * `?theme=dark|light` picks the palette, `?k=0.7` the hero's scale, `?only=<id>` one headline,
 * `?still` shows the marks without drawing them in. Nothing imports this and no build includes it.
 */
import type { CSSProperties } from 'react';
import { createRoot } from 'react-dom/client';
import '../../../styles/tokens.css';
import '../../../styles/app.css';
import '../library-theme.css';
import '../living-canvas.css';
import { Headline } from './Headline';
import { THOUGHTS } from './thoughts';

const query = new URLSearchParams(location.search);
const theme = query.get('theme') === 'light' ? 'light' : 'dark';
const scale = Number(query.get('k') ?? '1') || 1;
const only = query.get('only');
document.documentElement.dataset.theme = theme;

const shown = THOUGHTS.filter((thought) => !only || thought.id === only);

function Preview() {
  return (
    <div className="dc-desk" style={{ height: 'auto', minHeight: '100vh', padding: '28px 24px 60px' }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(820px, 1fr))', gap: '34px 12px' }}>
        {shown.map((thought) => (
          <section key={thought.id} className="dc-living" data-preview={thought.id} style={{ '--hero': scale, margin: 0 } as CSSProperties}>
            <header className="dc-living-heading">
              <p className="dc-living-eyebrow">
                {thought.no} · {thought.id} · {thought.lines.flat().find((segment) => segment.mark)?.mark ?? 'unadorned'}
              </p>
              <Headline thought={thought} />
              <p className="dc-living-subtitle">Give it a shape. See where it goes.</p>
            </header>
          </section>
        ))}
      </div>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<Preview />);
