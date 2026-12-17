import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { AppPage } from '../components/AppPage';
import { PreferencesBar } from '../components/PreferencesBar';

interface Feature {
  title: string;
  body: string;
}

const STACK = ['NestJS 12', 'PostgreSQL + Drizzle', 'Zod', 'Ionic React 9', 'TanStack Query', 'Tailwind v4', 'Capacitor 8', 'PWA', 'Vitest'];
const QUICK_START = ['cd server && npm i && cp .env.example .env', 'npm run db:migrate && npm run start:dev', 'cd ClientApp && npm i && npm run dev'];

const btn = 'rounded-lg px-4 py-2 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500';

/** The public front door: says what this blueprint is, what is in it and how to start. Not part of the app itself: delete or replace it in a real project. */
const Landing: React.FC = () => {
  const { t } = useTranslation();
  const features = t('landing.features', { returnObjects: true }) as Feature[];

  return (
    <AppPage>
        <div>
          <header className="mx-auto flex max-w-5xl items-center justify-between px-4 py-4">
            <span className="font-semibold">{t('app.name')}</span>
<PreferencesBar />
          </header>

          <main>
            <section className="mx-auto max-w-5xl px-4 py-16 text-center">
              <p className="mb-3 inline-block rounded-full border border-line bg-surface-2 px-3 py-1 text-xs text-fg-muted">{t('landing.badge')}</p>
              <h1 className="mx-auto max-w-3xl text-4xl font-bold leading-tight md:text-5xl">{t('landing.title')}</h1>
              <p className="mx-auto mt-4 max-w-2xl text-lg text-fg-muted">{t('landing.subtitle')}</p>
              <div className="mt-8 flex flex-wrap justify-center gap-3">
                <Link to="/login" className={`${btn} bg-brand-600 text-white hover:bg-brand-700`}>
                  {t('landing.signIn')}
                </Link>
                <a href="/api/docs" className={`${btn} border border-line hover:bg-surface-2`}>
                  {t('landing.apiDocs')}
                </a>
              </div>
            </section>

            <section className="mx-auto max-w-5xl px-4 pb-12" aria-labelledby="inc">
              <h2 id="inc" className="mb-6 text-2xl font-semibold">
                {t('landing.included')}
              </h2>
              <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {features.map((f) => (
                  <li key={f.title} className="rounded-xl border border-line bg-surface-2 p-4">
                    <h3 className="font-medium">{f.title}</h3>
                    <p className="mt-1 text-sm text-fg-muted">{f.body}</p>
                  </li>
                ))}
              </ul>
            </section>

            <section className="mx-auto max-w-5xl px-4 pb-12" aria-labelledby="stack">
              <h2 id="stack" className="mb-4 text-2xl font-semibold">
                {t('landing.stack')}
              </h2>
              <ul className="flex flex-wrap gap-2">
                {STACK.map((s) => (
                  <li key={s} className="rounded-full border border-line px-3 py-1 text-sm">
                    {s}
                  </li>
                ))}
              </ul>
            </section>

            <section className="mx-auto max-w-5xl px-4 pb-16" aria-labelledby="start">
              <h2 id="start" className="mb-4 text-2xl font-semibold">
                {t('landing.quickStart')}
              </h2>
              {/* Code stays left-to-right even in the Arabic layout. */}
              <pre dir="ltr" className="overflow-x-auto rounded-xl border border-line bg-surface-2 p-4 text-sm">
                {QUICK_START.join('\n')}
              </pre>
            </section>
          </main>
        </div>
    </AppPage>
  );
};

export default Landing;
