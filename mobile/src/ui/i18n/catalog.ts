// The phone's active translation catalog, shared by non-React request code and the React language hook.
import type { TOptions } from 'i18next';
import { createMobileI18n } from '../../../vendor/orca/i18n/mobileI18n';
import en from './locales/en';

export type Locale = 'en' | 'zh-Hans';

/** Keys the shown language lacked, in order, for development to read. */
export const missingKeys: string[] = [];

const core = createMobileI18n<Locale>({
  defaultLocale: 'en',
  defaultCatalog: en,
  importCatalog: () => import('./locales/zh-Hans').then((module) => module.default),
  onMissingKey: (key, locale) => {
    missingKeys.push(`${locale}:${key}`);
    if ((globalThis as { __DEV__?: boolean }).__DEV__ === true) console.warn(`[i18n] missing ${locale}:${key}`);
  },
});

/** The text of a key in the shown language, `{{name}}` filled from `options` (a `count` picks the plural form). */
export const t = (key: string, options?: TOptions): string => core.translate(key, options);

/** Show a language now: the catalog is read once and subscribers draw again. */
export const showLocale = (locale: Locale): Promise<void> => core.activate(locale);
export const currentLocale = (): Locale => core.locale();
export const subscribeLanguage = core.subscribe;
export const languageRevision = core.revision;
export const setPseudoLocalization = core.setPseudoLocalization;
export const instance = core.instance;
