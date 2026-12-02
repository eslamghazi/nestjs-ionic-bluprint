import { useSyncExternalStore, type ReactElement } from 'react';
import { Navigate } from 'react-router-dom';
import { isSignedIn, subscribe } from './session';

/** Redirects to /login whenever there is no session, including when a 401 clears it mid-use. */
export default function RequireAuth({ children }: { children: ReactElement }) {
  const signedIn = useSyncExternalStore(subscribe, isSignedIn);
  return signedIn ? children : <Navigate to="/login" replace />;
}
