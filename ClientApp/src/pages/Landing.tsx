import { useTranslation } from 'react-i18next';
import { AppPage } from '../components/AppPage';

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

/** The only page. Logic only for now: put the markup and styling here, on top of `useLanding()`, `usePreferences()` and `useFooter()`. */
const Landing: React.FC = () => <AppPage />;

export default Landing;
