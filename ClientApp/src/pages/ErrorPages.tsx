import { IonContent, IonPage } from '@ionic/react';
import { Component, type ErrorInfo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { SiteFooter } from '../components/SiteFooter';

export type ErrorKind = '404' | '403' | '500' | 'offline';

const GLYPH: Record<ErrorKind, string> = { '404': '404', '403': '403', '500': '500', offline: '⌁' };

/** One error screen for every kind. Pass `onAction` for a retry/reload button, or `href` for a link home. */
export function ErrorView({ kind, onAction, actionLabel, href }: { kind: ErrorKind; onAction?: () => void; actionLabel?: string; href?: string }) {
  const { t } = useTranslation();
  const btn =
    'inline-flex items-center justify-center rounded-xl bg-brand-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-brand-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500';
  return (
    <div className="flex min-h-full flex-col bg-surface text-fg">
      <main role="alert" className="flex flex-1 flex-col items-center justify-center gap-4 px-6 py-16 text-center">
        <div aria-hidden="true" className="text-7xl font-extrabold tracking-tight text-brand-500">
          {GLYPH[kind]}
        </div>
        <h1 className="text-2xl font-bold">{t(`errorPage.${kind}.title`)}</h1>
        <p className="max-w-md text-fg-muted">{t(`errorPage.${kind}.text`)}</p>
        {onAction && (
          <button type="button" className={btn} onClick={onAction}>
            {actionLabel ?? t('errorPage.retry')}
          </button>
        )}
        {href && (
          <a className={btn} href={href}>
            {t('errorPage.home')}
          </a>
        )}
      </main>
      <SiteFooter />
    </div>
  );
}

/** Route targets, inside the Ionic router. */
export const NotFoundPage = () => (
  <IonPage>
    <IonContent>
      <ErrorView kind="404" href="/" />
    </IonContent>
  </IonPage>
);

export const ForbiddenPage = () => (
  <IonPage>
    <IonContent>
      <ErrorView kind="403" href="/" />
    </IonContent>
  </IonPage>
);

/** Last line of defence: a render error shows the 500 screen instead of a white page. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(error, info.componentStack);
  }

  render() {
    return this.state.failed ? <ErrorView kind="500" onAction={() => window.location.reload()} /> : this.props.children;
  }
}
