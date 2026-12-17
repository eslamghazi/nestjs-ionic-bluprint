import { IonContent, IonPage } from '@ionic/react';
import type { ReactNode } from 'react';

/** The Ionic page frame (structure only, no styling): every screen is an IonPage with scrolling content. */
export function AppPage({ children, header }: { children?: ReactNode; header?: ReactNode }) {
  return (
    <IonPage>
      {header}
      <IonContent>{children}</IonContent>
    </IonPage>
  );
}
