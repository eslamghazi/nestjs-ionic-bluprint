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

/** The system as a drawing. Strokes are pathLength=1 so one dash rule draws them all; `--d` staggers them. */
function Diagram() {
  const d = (s: number) => ({ '--d': `${s}s` }) as React.CSSProperties;
  return (
    <svg className="bp-diagram" viewBox="0 0 380 320" role="img" aria-label="Ionic client, NestJS API, PostgreSQL">
      <rect className="box" x="110" y="12" width="160" height="52" rx="4" />
      <text className="label" style={d(0.9)} x="190" y="43" textAnchor="middle">Ionic React</text>

      <path className="draw" pathLength={1} style={d(0.3)} d="M190 64 V112" />
      <path className="draw" pathLength={1} style={d(0.5)} d="M184 104 L190 114 L196 104" />

      <rect className="box hot" x="70" y="114" width="240" height="96" rx="4" />
      <text className="label" style={d(1.1)} x="190" y="140" textAnchor="middle">NestJS API</text>
      {['Auth', 'Files', 'Alerts', 'Jobs'].map((m, i) => (
        <g key={m}>
          <rect className="box" x={84 + i * 56} y="156" width="48" height="40" rx="3" />
          <text className="label" style={d(1.3 + i * 0.12)} x={108 + i * 56} y="180" textAnchor="middle">{m}</text>
        </g>
      ))}

      <path className="draw" pathLength={1} style={d(0.7)} d="M190 210 V258" />
      <path className="draw" pathLength={1} style={d(0.9)} d="M184 250 L190 260 L196 250" />

      <rect className="box" x="110" y="260" width="160" height="48" rx="4" />
      <text className="label" style={d(1.5)} x="190" y="289" textAnchor="middle">PostgreSQL</text>

      {/* dimension line along the API block */}
      <path className="draw" pathLength={1} style={d(1.7)} d="M70 226 H310 M70 220 V232 M310 220 V232" />
      <text className="label dim" style={d(2.1)} x="190" y="244" textAnchor="middle">one contract</text>
    </svg>
  );
}

/** The only page: what this blueprint is, what is in it, how to start. */
const Landing: React.FC = () => {
  const l = useLanding();
  const p = usePreferences();
  const { t } = useTranslation();

  return (
    <AppPage>
      <div className="bp">
        <header className="bp-page" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingBlock: '1rem' }}>
          <strong>{l.name}</strong>
          <nav aria-label={t('landing.preferences')} style={{ display: 'flex', gap: '1.25rem' }}>
            <button type="button" className="bp-tool" onClick={p.toggleLanguage}>
              {t('home.language')}
            </button>
            <button type="button" className="bp-tool" aria-pressed={p.theme === 'dark'} onClick={p.toggleTheme}>
              {p.theme === 'dark' ? t('landing.light') : t('landing.dark')}
            </button>
          </nav>
        </header>

        <main>
          <section className="bp-page bp-hero">
            <div>
              <h1 className="bp-title">{l.title}</h1>
              <p className="bp-sub">{l.subtitle}</p>
            </div>
            <Diagram />
          </section>

          <section className="bp-page bp-section" aria-labelledby="inc">
            <h2 id="inc" className="bp-h2">
              {l.includedHeading}
            </h2>
            <ul className="bp-list">
              {l.features.map((f) => (
                <li key={f.title}>
                  <h3>{f.title}</h3>
                  <p>{f.body}</p>
                </li>
              ))}
            </ul>
          </section>

          <section className="bp-page bp-section" aria-labelledby="stack">
            <h2 id="stack" className="bp-h2">
              {l.stackHeading}
            </h2>
            <p className="bp-stack">
              {l.stack.map((s) => (
                <span key={s}>{s}</span>
              ))}
            </p>
          </section>

          <section className="bp-page bp-section" aria-labelledby="start" style={{ paddingBottom: '4rem' }}>
            <h2 id="start" className="bp-h2">
              {l.quickStartHeading}
            </h2>
            <ol className="bp-steps">
              {l.quickStart.map((c) => (
                <li key={c}>
                  <code>{c}</code>
                </li>
              ))}
            </ol>
          </section>
        </main>
        <SiteFooter />
      </div>
    </AppPage>
  );
};

export default Landing;
