import type { ReactElement } from 'react';
import { IonSpinner } from '@ionic/react';
import { useUsersControllerMe } from '../api/generated';
import { ForbiddenPage } from '../pages/ErrorPages';

/**
 * Route -> permission. The route guard and the menu both read this one map, so hiding a menu item
 * and blocking its page can never disagree. Add a line when you add a page (and one in PAGE_TITLES).
 */
export const ROUTE_PERMISSIONS: Record<string, string> = {
  '/home': 'page.dashboard',
};

/** What the signed-in user may do; `ready` is false until /users/me has answered. */
export function usePermissions() {
  const me = useUsersControllerMe();
  const granted = new Set(me.data?.permissions ?? []);
  return { ready: !me.isPending, can: (permission: string) => granted.has(permission), user: me.data };
}

export const useCan = (permission: string) => usePermissions().can(permission);

/** Renders the 403 page instead of `children` when the user lacks the permission. Put it inside RequireAuth. */
export function RequirePermission({ permission, children }: { permission: string; children: ReactElement }) {
  const { ready, can } = usePermissions();
  if (!ready) return <IonSpinner />;
  return can(permission) ? children : <ForbiddenPage />;
}
