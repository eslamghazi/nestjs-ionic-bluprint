import { IonButton, IonInput, IonText } from '@ionic/react';
import { useMutation } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate, useNavigate } from 'react-router-dom';

import { ApiError } from '../api/fetcher';
import { tokensControllerIssue } from '../api/generated';
import { isSignedIn, setTokens } from '../auth/session';
import { AppPage } from '../components/AppPage';
import { PreferencesBar } from '../components/PreferencesBar';

const Login: React.FC = () => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');

  const signIn = useMutation({
    mutationFn: () => tokensControllerIssue({ email, password, code: code.trim() || undefined }),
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
  const failCode = failure instanceof ApiError ? failure.code : undefined;
  // The server asks for the authenticator code only after the password was right.
  const needsCode = failCode === 'MFA_REQUIRED' || failCode === 'MFA_BAD_CODE' || code !== '';
  const message = failure
    ? failure instanceof ApiError && failure.status === 429
      ? t('login.tooMany')
      : failCode === 'MFA_REQUIRED'
        ? t('login.codeHint')
        : failCode === 'MFA_BAD_CODE'
          ? t('login.badCode')
          : t('login.error')
    : null;

  return (
    <AppPage>
      <div className="mx-auto flex max-w-md justify-end px-4 pt-4">
        <PreferencesBar />
      </div>
      <main className="mx-auto flex w-full max-w-md flex-col px-4 py-10">
        <h1 className="mb-1 text-center text-2xl font-bold">{t('app.name')}</h1>
        <p className="mb-6 text-center text-fg-muted">{t('login.title')}</p>
        <form onSubmit={onSubmit} className="rounded-2xl border border-line bg-surface-2 p-5 shadow-sm">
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
          {needsCode && (
            <IonInput
              className="ion-margin-top"
              inputmode="numeric"
              autocomplete="one-time-code"
              label={t('login.code')}
              labelPlacement="floating"
              fill="outline"
              value={code}
              onIonInput={(e) => setCode(String(e.detail.value ?? ''))}
            />
          )}
          {message && (
            <IonText color="danger" role="alert">
              <p>{message}</p>
            </IonText>
          )}
          <IonButton className="ion-margin-top" type="submit" expand="block" disabled={signIn.isPending}>
            {t('login.submit')}
          </IonButton>
        </form>
      </main>
    </AppPage>
  );
};

export default Login;
