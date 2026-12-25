import { create } from 'zustand';
import { DEFAULT_LOCALE, localeSchema, type Locale } from '../../shared/schemas/locale.ts';
import { en } from '../i18n/en.ts';

export const LOCALE_KEY = 'novelstudio:locale';

/**
 * I18N-12: the language for a browser language tag. For Chinese the script decides, then the
 * region. Other languages match by their base language; anything else is English.
 */
export function matchBrowserLocale(tag: string | null | undefined): Locale {
  let parsed: Intl.Locale;
  try {
    parsed = new Intl.Locale(tag ?? '');
  } catch {
    return DEFAULT_LOCALE;
  }
  switch (parsed.language) {
    case 'zh':
      if (parsed.script === 'Hant') return 'zh-TW';
      if (parsed.script === 'Hans') return 'zh-CN';
      return ['TW', 'HK', 'MO'].includes(parsed.region ?? '') ? 'zh-TW' : 'zh-CN';
    case 'fr':
    case 'ja':
    case 'ko':
      return parsed.language;
    default:
      return DEFAULT_LOCALE;
  }
}

/** I18N-12: a stored choice wins; otherwise the browser language decides. */
export function resolveInitialLocale(
  stored: string | null | undefined,
  browserLanguage: string | null | undefined,
): Locale {
  const parsed = localeSchema.safeParse(stored);
  return parsed.success ? parsed.data : matchBrowserLocale(browserLanguage);
}

function readInitialLocale(): Locale {
  let stored: string | null = null;
  try {
    stored = localStorage.getItem(LOCALE_KEY);
  } catch {
    // An unreadable value counts as unset.
  }
  const language = typeof navigator === 'undefined' ? null : navigator.language;
  return resolveInitialLocale(stored, language);
}

/** I18N-08: the page language drives the glyph forms of Chinese, Japanese and Korean text. */
function applyLocale(locale: Locale): void {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = locale;
  document.title = en['app.name'];
}

interface LocaleState {
  locale: Locale;
  setLocale: (locale: Locale) => void;
}

export const useLocaleStore = create<LocaleState>((set) => {
  const initial = readInitialLocale();
  applyLocale(initial);
  return {
    locale: initial,
    setLocale: (locale) => {
      try {
        localStorage.setItem(LOCALE_KEY, locale);
      } catch {
        // The choice is a convenience only; ignore storage failures.
      }
      applyLocale(locale);
      set({ locale });
    },
  };
});
