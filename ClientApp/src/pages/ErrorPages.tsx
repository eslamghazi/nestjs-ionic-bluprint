import { IonContent, IonPage } from '@ionic/react';
import { Component, type ErrorInfo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { SiteFooter } from '../components/SiteFooter';
import './landing.css';

export type ErrorKind = '404' | '403' | '500' | 'offline';

const GLYPH: Record<ErrorKind, string> = { '404': '404', '403': '403', '500': '500', offline: '⌁' };

/** One error screen for every kind (plain, unstyled). Pass `onAction` for a retry/reload button, or `href` for a link home. */
export function ErrorView({ kind, onAction, actionLabel, href }: { kind: ErrorKind; onAction?: () => void; actionLabel?: string; href?: string }) {
  const { t } = useTranslation();
  return (
    <div className="lp">
      <main role="alert" className="lp-wrap" style={{ flex: 1, display: 'grid', placeContent: 'center', gap: '0.75rem', textAlign: 'center', paddingBlock: '4rem' }}>
        <p aria-hidden="true" className="lp-title" style={{ fontSize: '5rem', margin: '0 auto' }}>
          {GLYPH[kind]}
        </p>
        <h1 className="lp-h2" style={{ marginBottom: 0 }}>{t(`errorPage.${kind}.title`)}</h1>
        <p className="lp-sub" style={{ margin: '0 auto' }}>{t(`errorPage.${kind}.text`)}</p>
        <div>
          {onAction && (
            <button type="button" className="lp-pill" onClick={onAction}>
              {actionLabel ?? t('errorPage.retry')}
            </button>
          )}
          {href && (
            <a className="lp-pill" href={href}>
              {t('errorPage.home')}
            </a>
          )}
        </div>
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
