import { IonContent, IonPage } from '@ionic/react';
import type { ReactNode } from 'react';
import { SiteFooter } from './SiteFooter';

/**
 * The page frame every screen uses: the content, then the footer pinned to the foot of the viewport (not fixed: a long page
 * pushes it down, a short one leaves it at the bottom instead of floating mid-screen).
 */
export function AppPage({ children, header }: { children: ReactNode; header?: ReactNode }) {
  return (
    <IonPage>
      {header}
      <IonContent>
        <div className="flex min-h-full flex-col bg-surface text-fg">
          <div className="flex-1">{children}</div>
          <SiteFooter />
        </div>
      </IonContent>
    </IonPage>
  );
}
