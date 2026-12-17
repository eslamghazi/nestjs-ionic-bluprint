import { IonButton, IonButtons, IonHeader, IonTitle, IonToolbar } from '@ionic/react';
import { useTranslation } from 'react-i18next';

import { tokensControllerLogout, useUsersControllerMe } from '../api/generated';
import { clearSession } from '../auth/session';
import { AppPage } from '../components/AppPage';
import { PreferencesBar } from '../components/PreferencesBar';

const Home: React.FC = () => {
  const { t } = useTranslation();
  const me = useUsersControllerMe();

  const logout = async () => {
    // Server-side revoke is best effort: the local session must end either way.
    await tokensControllerLogout().catch(() => undefined);
    clearSession(); // clears cached data and RequireAuth redirects to /login
  };

  return (
    <AppPage
      header={
        <IonHeader>
          <IonToolbar>
            <IonTitle>{t('app.name')}</IonTitle>
            <IonButtons slot="end">
              <PreferencesBar />
              <IonButton onClick={logout}>{t('home.logout')}</IonButton>
            </IonButtons>
          </IonToolbar>
        </IonHeader>
      }
    >
      <div className="p-4">{me.data && <h2 className="text-xl font-semibold">{t('home.hello', { name: me.data.fullName })}</h2>}</div>
    </AppPage>
  );
};

export default Home;
