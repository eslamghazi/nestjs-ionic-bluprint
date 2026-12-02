import i18n from '../i18n';

/** The project's footer wording: shared by the on-screen footer and every exported/printed file. */
export const footerText = () => ({
  line: i18n.t('footer.line'),
  copyright: `© ${new Date().getFullYear()} ${i18n.t('app.name')}`,
});
