import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { matchPath, useLocation } from 'react-router-dom';

/**
 * Every page's title lives here: path pattern -> locale key. Add a line when you add a route.
 * The tab title becomes "Page · App" and follows the language.
 */
export const PAGE_TITLES: Record<string, string> = {
  '/': 'titles.landing',
  '/login': 'titles.login',
  '/home': 'titles.home',
};
const NOT_FOUND = 'titles.notFound';

export const titleKeyFor = (pathname: string) => Object.keys(PAGE_TITLES).find((p) => matchPath(p, pathname)) ?? null;

export const formatTitle = (page: string | null, app: string) => (page ? `${page} · ${app}` : app);

/** Mount once inside the router; sets document.title on every navigation and language change. */
export function useRouteTitle() {
  const { pathname } = useLocation();
  const { t, i18n } = useTranslation();
  useEffect(() => {
    const pattern = titleKeyFor(pathname);
    const key = pattern ? PAGE_TITLES[pattern] : pathname === '/' ? null : NOT_FOUND;
    document.title = formatTitle(key ? t(key) : null, t('app.name'));
  }, [pathname, t, i18n.language]);
}

/** For a page whose title depends on data (a user's name): `usePageTitle(user?.fullName)`. */
export function usePageTitle(title: string | undefined) {
  const { t, i18n } = useTranslation();
  useEffect(() => {
    if (title) document.title = formatTitle(title, t('app.name'));
  }, [title, t, i18n.language]);
}
