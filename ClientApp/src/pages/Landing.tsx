import { useTranslation } from 'react-i18next';
import { AppPage } from '../components/AppPage';
import { SiteFooter } from '../components/SiteFooter';
import { usePreferences } from '../components/usePreferences';
import './landing.css';

export interface LandingFeature {
  title: string;
  body: string;
}

export const LANDING_STACK = ['NestJS 12', 'PostgreSQL + Drizzle', 'Zod', 'Ionic React 9', 'TanStack Query', 'Tailwind v4', 'Capacitor 8', 'PWA', 'Vitest'];
export const LANDING_QUICK_START = ['cd server && npm i && cp .env.example .env', 'npm run db:migrate && npm run start:dev', 'cd ClientApp && npm i && npm run dev'];

/** Everything the landing page says, ready for a UI to render. */
export function useLanding() {
  const { t } = useTranslation();
  return {
    name: t('app.name'),
    badge: t('landing.badge'),
    title: t('landing.title'),
    subtitle: t('landing.subtitle'),
    includedHeading: t('landing.included'),
    stackHeading: t('landing.stack'),
    quickStartHeading: t('landing.quickStart'),
    features: t('landing.features', { returnObjects: true }) as LandingFeature[],
    stack: LANDING_STACK,
    quickStart: LANDING_QUICK_START,
  };
}

/** The only page: what this blueprint is, what is in it, how to start. */
const Landing: React.FC = () => {
  const l = useLanding();
  const p = usePreferences();
  const { t } = useTranslation();
  const d = (s: number) => ({ '--d': `${s}s` }) as React.CSSProperties;

  return (
    <AppPage>
      <div className="lp">
        <header className="lp-bar">
          <div className="lp-wrap lp-bar-in">
            <span className="lp-name">{l.name}</span>
            <nav className="lp-prefs" aria-label={t('landing.preferences')}>
              <button type="button" className="lp-pill" onClick={p.toggleLanguage}>
                {t('home.language')}
              </button>
              <button type="button" className="lp-pill" aria-pressed={p.theme === 'dark'} onClick={p.toggleTheme}>
                {p.theme === 'dark' ? t('landing.light') : t('landing.dark')}
              </button>
            </nav>
          </div>
        </header>

        <main>
          <section className="lp-wrap lp-hero">
            <p className="lp-badge lp-in" style={d(0)}>
              {l.badge}
            </p>
            <h1 className="lp-title lp-in" style={d(0.1)}>
              {l.title}
            </h1>
            <p className="lp-sub lp-in" style={d(0.2)}>
              {l.subtitle}
            </p>
            <div className="lp-term lp-in" style={d(0.35)} aria-label={l.quickStartHeading}>
              <div className="lp-term-head" aria-hidden="true">
                <i />
                <i />
                <i />
              </div>
              <pre>
                {l.quickStart.map((c) => (
                  <div key={c}>
                    <span className="p">$ </span>
                    {c}
                  </div>
                ))}
              </pre>
            </div>
          </section>

          <section className="lp-wrap lp-section" aria-labelledby="inc">
            <h2 id="inc" className="lp-h2">
              {l.includedHeading}
            </h2>
            <ul className="lp-grid">
              {l.features.map((f) => (
                <li key={f.title}>
                  <div className="lp-card">
                    <span className="lp-dot" aria-hidden="true" />
                    <h3>{f.title}</h3>
                    <p>{f.body}</p>
                  </div>
                </li>
              ))}
            </ul>
          </section>

          <section className="lp-wrap lp-section" aria-labelledby="stack" style={{ paddingBottom: '4.5rem' }}>
            <h2 id="stack" className="lp-h2">
              {l.stackHeading}
            </h2>
            <ul className="lp-chips">
              {l.stack.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ul>
          </section>
        </main>
        <SiteFooter />
      </div>
    </AppPage>
  );
};

export default Landing;
