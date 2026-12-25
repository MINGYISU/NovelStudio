import { z } from 'zod';

/** The interface languages (I18N-11), sorted by code; the picker lists them in this order. */
export const LOCALES = ['en', 'fr', 'ja', 'ko', 'zh-CN', 'zh-TW'] as const;
export const localeSchema = z.enum(LOCALES);
export type Locale = z.infer<typeof localeSchema>;

export const DEFAULT_LOCALE: Locale = 'en';

/** Both Chinese languages start a new book with the Chinese numbering preset (NUM-04). */
export const usesChinesePreset = (locale: Locale): boolean =>
  locale === 'zh-CN' || locale === 'zh-TW';

/** Body of the endpoints that create text for the user: the interface language of that moment (I18N-06). */
export const localeBodySchema = z.object({ locale: localeSchema.optional() });
