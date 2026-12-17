import { useFooter } from './useFooter';

/** Who built it, with the maker's wordmark (one file per theme; an <img> cannot follow the theme by itself). Styled by landing.css (.lp-foot). */
export function SiteFooter() {
  const f = useFooter();
  return (
    <footer className="lp-foot" data-testid="site-footer">
      <div className="lp-wrap lp-foot-in">
        <span>{f.builtBy}</span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem' }}>
          {f.poweredBy}
          <img className="lp-mark-light" src={f.markLight} alt={f.brand} />
          <img className="lp-mark-dark" src={f.markDark} alt="" aria-hidden="true" />
        </span>
      </div>
    </footer>
  );
}
