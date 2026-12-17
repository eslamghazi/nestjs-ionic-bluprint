import { IonApp, IonRouterOutlet, setupIonicReact } from '@ionic/react';
import { IonReactRouter } from '@ionic/react-router';
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client';
import { lazy, Suspense } from 'react';
import { Route, useLocation } from 'react-router-dom';

import './i18n';
import RequireAuth from './auth/RequireAuth';
import { RequirePermission, ROUTE_PERMISSIONS } from './auth/permissions';
import { useRouteTitle } from './pageTitle';
import { useUpdateSafePointOnNavigate } from './pwa';
import { persistOptions, queryClient } from './queryClient';
import { ErrorBoundary, NotFoundPage } from './pages/ErrorPages';
import { UpdateOverlay } from './components/UpdateOverlay';

/* Core CSS required for Ionic components to work properly */
import '@ionic/react/css/core.css';

/* Basic CSS for apps built with Ionic */
import '@ionic/react/css/normalize.css';
import '@ionic/react/css/structure.css';
import '@ionic/react/css/typography.css';

/* Optional CSS utils that can be commented out */
import '@ionic/react/css/padding.css';
import '@ionic/react/css/float-elements.css';
import '@ionic/react/css/text-alignment.css';
import '@ionic/react/css/text-transformation.css';
import '@ionic/react/css/flex-utils.css';
import '@ionic/react/css/display.css';

/**
 * Ionic Dark Mode
 * -----------------------------------------------------
 * For more info, please see:
 * https://ionicframework.com/docs/theming/dark-mode
 */

/* import '@ionic/react/css/palettes/dark.always.css'; */
import '@ionic/react/css/palettes/dark.class.css'; /* toggled by src/theme/theme.ts */

/* Theme variables */
import './theme/variables.css';
import './theme/tailwind.css';
import './theme/theme';
import './ui/swal.css';

// One chunk per page: the landing page doesn't download the signed-in app, and vice versa.
const Home = lazy(() => import('./pages/Home'));
const Landing = lazy(() => import('./pages/Landing'));
const Login = lazy(() => import('./pages/Login'));

setupIonicReact();

/** Lives inside the router so it can see the location. */
const RouteTitle = () => {
  useRouteTitle();
  useUpdateSafePointOnNavigate(useLocation().pathname);
  return null;
};

const App: React.FC = () => (
  <ErrorBoundary>
    <PersistQueryClientProvider client={queryClient} persistOptions={persistOptions}>
      <IonApp>
        <IonReactRouter>
          <RouteTitle />
          <UpdateOverlay />
          <Suspense fallback={null}>
          <IonRouterOutlet>
            <Route path="/login" element={<Login />} />
            <Route
              path="/home"
              element={
                <RequireAuth>
                  <RequirePermission permission={ROUTE_PERMISSIONS['/home']}>
                    <Home />
                  </RequirePermission>
                </RequireAuth>
              }
            />
            <Route path="/" element={<Landing />} />
            <Route path="*" element={<NotFoundPage />} />
          </IonRouterOutlet>
          </Suspense>
        </IonReactRouter>
      </IonApp>
    </PersistQueryClientProvider>
  </ErrorBoundary>
);

export default App;
