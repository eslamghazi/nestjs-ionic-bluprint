import { useFooter } from './useFooter';

/** Who built it, with the maker's wordmark (one file per theme; an <img> cannot follow the theme by itself). Styled by landing.css (.bp-foot). */
export function SiteFooter() {
  const f = useFooter();
  return (
    <footer className="bp-foot" data-testid="site-footer">
      <div className="bp-page bp-foot-in">
        <span>{f.builtBy}</span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem' }}>
          {f.poweredBy}
          <img className="bp-mark-light" src={f.markLight} alt={f.brand} />
          <img className="bp-mark-dark" src={f.markDark} alt="" aria-hidden="true" />
        </span>
      </div>
    </footer>
  );
}
