import { IonButton, IonContent, IonHeader, IonInput, IonPage, IonText, IonTitle, IonToolbar } from '@ionic/react';
import { useMutation } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate, useNavigate } from 'react-router-dom';

import { ApiError } from '../api/fetcher';
import { tokensControllerIssue } from '../api/generated';
import { isSignedIn, setTokens } from '../auth/session';

const Login: React.FC = () => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  const signIn = useMutation({
    mutationFn: () => tokensControllerIssue({ email, password }),
    meta: { silentError: true }, // the form shows its own message
    onSuccess: (tokens) => {
      setTokens(tokens);
      navigate('/home', { replace: true });
    },
  });

  if (isSignedIn() && !signIn.isPending) return <Navigate to="/home" replace />;

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    signIn.mutate();
  };

  const failure = signIn.error;
  const message = failure ? (failure instanceof ApiError && failure.status === 429 ? t('login.tooMany') : t('login.error')) : null;

  return (
    <IonPage>
      <IonHeader>
        <IonToolbar>
          <IonTitle>{t('login.title')}</IonTitle>
        </IonToolbar>
      </IonHeader>
      <IonContent className="ion-padding">
        <form onSubmit={onSubmit}>
          <IonInput
            type="email"
            autocomplete="username"
            label={t('login.email')}
            labelPlacement="floating"
            fill="outline"
            value={email}
            onIonInput={(e) => setEmail(String(e.detail.value ?? ''))}
            required
          />
          <IonInput
            className="ion-margin-top"
            type="password"
            autocomplete="current-password"
            label={t('login.password')}
            labelPlacement="floating"
            fill="outline"
            value={password}
            onIonInput={(e) => setPassword(String(e.detail.value ?? ''))}
            required
          />
          {message && (
            <IonText color="danger" role="alert">
              <p>{message}</p>
            </IonText>
          )}
          <IonButton className="ion-margin-top" type="submit" expand="block" disabled={signIn.isPending}>
            {t('login.submit')}
          </IonButton>
        </form>
      </IonContent>
    </IonPage>
  );
};

export default Login;
