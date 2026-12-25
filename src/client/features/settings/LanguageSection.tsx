import { LOCALES, type Locale } from '../../../shared/schemas/locale.ts';
import { useT } from '../../i18n/index.ts';
import { useLocaleStore } from '../../stores/locale.ts';
import styles from './settings.module.css';

/** A character from each language's script, to find a tile at a glance. Not translated. */
const SAMPLES: Record<Locale, string> = {
  en: 'Aa',
  fr: 'Éé',
  ja: 'あ',
  ko: '한',
  'zh-CN': '文',
  'zh-TW': '文',
};

/** I18N-02: the interface language. */
export function LanguageSection() {
  const t = useT();
  const locale = useLocaleStore((state) => state.locale);
  const setLocale = useLocaleStore((state) => state.setLocale);
  return (
    <section className={styles.section} aria-labelledby="language-heading">
      <h2 id="language-heading">{t('language.title')}</h2>
      <div className={styles.tiles} role="radiogroup" aria-labelledby="language-heading">
        {LOCALES.map((option) => (
          <label key={option} className={styles.tile}>
            <span className={styles.sample} lang={option} aria-hidden="true">
              {SAMPLES[option]}
            </span>
            <span className={styles.option}>
              <input
                type="radio"
                name="interface-language"
                checked={locale === option}
                onChange={() => setLocale(option)}
              />
              <span lang={option}>{t(`language.${option}`)}</span>
            </span>
          </label>
        ))}
      </div>
    </section>
  );
}
