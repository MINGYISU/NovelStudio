import { useT } from '../../i18n/index.ts';
import { APPEARANCES, INTERFACE_FONTS, useAppearanceStore } from '../../stores/appearance.ts';
import styles from './settings.module.css';

/** App appearance (DISP-05) and interface font (DISP-04). Both apply as soon as they are picked. */
export function AppearanceSection() {
  const t = useT();
  const { appearance, font, setAppearance, setFont } = useAppearanceStore();
  return (
    <>
      <section className={styles.section} aria-labelledby="appearance-heading">
        <h2 id="appearance-heading">{t('settings.appearance.title')}</h2>
        <p className={styles.hint}>{t('settings.appearance.hint')}</p>
        <div className={styles.tiles} role="radiogroup" aria-labelledby="appearance-heading">
          {APPEARANCES.map((option) => (
            <label key={option} className={styles.tile}>
              <span
                className={`${styles.sample} ${styles[`theme_${option}`]}`}
                aria-hidden="true"
              />
              <span className={styles.option}>
                <input
                  type="radio"
                  name="app-appearance"
                  checked={appearance === option}
                  onChange={() => setAppearance(option)}
                />
                {t(`appearance.${option}`)}
              </span>
            </label>
          ))}
        </div>
      </section>
      <section className={styles.section} aria-labelledby="font-heading">
        <h2 id="font-heading">{t('settings.font.title')}</h2>
        <p className={styles.hint}>{t('settings.font.hint')}</p>
        <div className={styles.tiles} role="radiogroup" aria-labelledby="font-heading">
          {INTERFACE_FONTS.map((option) => (
            <label key={option} className={styles.tile}>
              <span
                className={styles.sample}
                style={{ fontFamily: 'var(--font-ui)' }}
                data-app-font={option}
                aria-hidden="true"
              >
                {t('settings.font.sample')}
              </span>
              <span className={styles.option}>
                <input
                  type="radio"
                  name="interface-font"
                  checked={font === option}
                  onChange={() => setFont(option)}
                />
                {t(`interfaceFont.${option}`)}
              </span>
            </label>
          ))}
        </div>
      </section>
    </>
  );
}
