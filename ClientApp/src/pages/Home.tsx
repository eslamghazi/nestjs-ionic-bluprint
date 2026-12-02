import { IonButton, IonButtons, IonContent, IonHeader, IonPage, IonTitle, IonToolbar } from '@ionic/react';
import { useTranslation } from 'react-i18next';

import { tokensControllerLogout, useUsersControllerMe } from '../api/generated';
import { clearSession } from '../auth/session';

const Home: React.FC = () => {
  const { t, i18n } = useTranslation();
  const me = useUsersControllerMe();

  const logout = async () => {
    // Server-side revoke is best effort: the local session must end either way.
    await tokensControllerLogout().catch(() => undefined);
    clearSession(); // clears cached data and RequireAuth redirects to /login
  };

  return (
    <IonPage>
      <IonHeader>
        <IonToolbar>
          <IonTitle>{t('app.name')}</IonTitle>
          <IonButtons slot="end">
            <IonButton onClick={() => i18n.changeLanguage(i18n.language === 'ar' ? 'en' : 'ar')}>{t('home.language')}</IonButton>
            <IonButton onClick={logout}>{t('home.logout')}</IonButton>
          </IonButtons>
        </IonToolbar>
      </IonHeader>
      <IonContent className="ion-padding">{me.data && <h2>{t('home.hello', { name: me.data.fullName })}</h2>}</IonContent>
    </IonPage>
  );
};

export default Home;
