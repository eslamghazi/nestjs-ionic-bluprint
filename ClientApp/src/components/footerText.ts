import i18n from '../i18n';

/** The maker's credit: shared by the on-screen footer and every exported/printed file (the server prints the same words). */
export const footerText = () => ({
  line: `${i18n.t('footer.builtBy')} · ${i18n.t('footer.poweredBy')} CalaixAI`,
  copyright: `© ${new Date().getFullYear()} ${i18n.t('app.name')}`,
});
