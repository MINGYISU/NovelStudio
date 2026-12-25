import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CLIENT_ERROR_CODES, ERROR_CODES } from '../../shared/error-codes.ts';
import { ApiRequestError } from '../api/http.ts';
import { LOCALES, type Locale } from '../../shared/schemas/locale.ts';
import { imagePlaceholder, untitledLabel } from '../../shared/seed-text.ts';
import { LOCALE_KEY, resolveInitialLocale, useLocaleStore } from '../stores/locale.ts';
import { MESSAGE_AREAS } from './areas.ts';
import { en, type MessageKey } from './en.ts';
import { fr } from './fr.ts';
import {
  apiErrorMessage,
  formatDate,
  formatDateTime,
  formatNumber,
  formatWords,
  t,
  translate,
} from './index.ts';
import { ja } from './ja.ts';
import { ko } from './ko.ts';
import { zhCN } from './zh-CN.ts';
import { zhTW } from './zh-TW.ts';

const placeholders = (message: string): string[] =>
  [...message.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!).sort();

const keys = Object.keys(en) as MessageKey[];

const DICTIONARIES: Record<Locale, Record<MessageKey, string>> = {
  en,
  fr,
  ja,
  ko,
  'zh-CN': zhCN,
  'zh-TW': zhTW,
};

/** The messages that stay in Latin letters or keep another language's characters on purpose. */
const SAME_EVERYWHERE: MessageKey[] = [
  'app.name',
  'language.en',
  'language.fr',
  'language.zh-CN',
  'editor.find.matchCaseButton',
  'settings.cold.folderPlaceholder',
  'settings.export.folderPlaceholder',
];

describe('dictionaries (I18N-09, I18N-11)', () => {
  it('has one dictionary for every offered language', () => {
    expect(Object.keys(DICTIONARIES).sort()).toEqual([...LOCALES].sort());
  });

  it.each(LOCALES)('%s has a non-empty value for every en key, and no extra keys', (locale) => {
    const dictionary = DICTIONARIES[locale];
    expect(Object.keys(dictionary).sort()).toEqual([...keys].sort());
    expect(keys.filter((key) => dictionary[key].trim() === '')).toEqual([]);
  });

  it.each(LOCALES)('%s uses the same {placeholders} as en', (locale) => {
    for (const key of keys) {
      expect(placeholders(DICTIONARIES[locale][key]), key).toEqual(placeholders(en[key]));
    }
  });

  it.each(['ja', 'ko', 'zh-CN', 'zh-TW'] as const)(
    '%s has no message left in English',
    (locale) => {
      const untranslated = keys.filter((key) => {
        const text = DICTIONARIES[locale][key].replace(/\{\w+\}/g, '');
        return (
          !SAME_EVERYWHERE.includes(key) &&
          /[A-Za-z]{2}/.test(text) &&
          !/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(text)
        );
      });
      expect(untranslated).toEqual([]);
    },
  );

  it('writes zh-TW in Traditional characters', () => {
    const simplifiedOnly =
      /[设书库标题删创载发现这个为无开关导进对话时间级动选项页图编辑显隐备错误网络务节场简类条数规则还没请让从给将会过应记录说读写单线笔实认证验终结构预览组织侧栏宽颜链连历缩击键盘样头试见观计订议评识词语调达运远适辑遗钮长门闭问阅队际随难顶顺领风马龙]/;
    const found = keys.filter(
      (key) => !SAME_EVERYWHERE.includes(key) && simplifiedOnly.test(zhTW[key]),
    );
    expect(found).toEqual([]);
  });

  it('keeps French punctuation on the same line as its word', () => {
    expect(keys.filter((key) => / [:?!»]|« /.test(fr[key]))).toEqual([]);
  });

  it.each(LOCALES)('%s names placeholders as the server writes them', (locale) => {
    expect(translate(locale, 'common.untitled')).toBe(untitledLabel(locale));
    expect(translate(locale, 'images.placeholder')).toBe(imagePlaceholder('', locale));
    expect(translate(locale, 'images.placeholderCaption', { caption: 'x' })).toBe(
      imagePlaceholder('x', locale),
    );
  });

  it('titles the language setting in the current language, and names each language in its own', () => {
    expect(LOCALES.map((locale) => DICTIONARIES[locale]['language.title'])).toEqual([
      'Language',
      'Langue',
      '言語',
      '언어',
      '语言',
      '語言',
    ]);
    for (const locale of LOCALES) {
      for (const option of LOCALES) {
        expect(DICTIONARIES[locale][`language.${option}`]).toBe(en[`language.${option}`]);
      }
    }
  });

  it('defines no key twice across the message files', () => {
    const seen = new Map<string, string>();
    for (const [area, module] of Object.entries(MESSAGE_AREAS)) {
      for (const key of Object.keys(module.en)) {
        expect(seen.get(key), `${key} is in ${seen.get(key)} and ${area}`).toBeUndefined();
        seen.set(key, area);
      }
    }
  });

  it('has .one and .other together, each with {count}', () => {
    for (const key of keys) {
      const match = /^(.*)\.(one|other)$/.exec(key);
      if (!match) continue;
      const sibling = `${match[1]}.${match[2] === 'one' ? 'other' : 'one'}` as MessageKey;
      expect(keys, `${key} needs ${sibling}`).toContain(sibling);
      for (const locale of LOCALES) {
        expect(placeholders(DICTIONARIES[locale][key]), `${locale} ${key}`).toContain('count');
      }
    }
  });

  it('has a translation of every API error code in every language', () => {
    for (const code of [...ERROR_CODES, ...CLIENT_ERROR_CODES]) {
      const key = `errors.${code}` as MessageKey;
      for (const locale of LOCALES) {
        expect(DICTIONARIES[locale][key], `${locale} ${key}`).toBeTruthy();
      }
    }
  });
});

describe('translate', () => {
  it('fills {placeholders} and leaves unknown ones visible', () => {
    expect(translate('en', 'app.health.ok', { data: 'dev data' })).toBe('Server OK · dev data');
    expect(translate('zh-CN', 'app.health.ok', { data: '开发数据' })).toBe('服务器正常 · 开发数据');
    expect(translate('en', 'app.health.ok')).toBe('Server OK · {data}');
  });

  it('picks plural variants with Intl.PluralRules and groups the count', () => {
    expect(translate('en', 'words', { count: 1 })).toBe('1 word');
    expect(translate('en', 'words', { count: 0 })).toBe('0 words');
    expect(translate('en', 'words', { count: 1234 })).toBe('1,234 words');
    expect(translate('zh-CN', 'words', { count: 1 })).toBe('1 字');
    expect(translate('zh-CN', 'words', { count: 1234 })).toBe('1,234 字');
  });

  it('picks the variant each new language needs', () => {
    expect(translate('fr', 'words', { count: 0 })).toBe('0 mot');
    expect(translate('fr', 'words', { count: 2 })).toBe('2 mots');
    // French has a "many" form for millions; the message falls back to `.other`.
    expect(translate('fr', 'words', { count: 1_000_000 })).toMatch(/ mots$/);
    expect(translate('ja', 'words', { count: 1 })).toBe('1 字');
    expect(translate('ko', 'words', { count: 1234 })).toBe('1,234자');
    expect(translate('zh-TW', 'words', { count: 1234 })).toBe('1,234 字');
  });

  it('falls back to English when a translation is empty', () => {
    const original = zhCN['common.cancel'];
    zhCN['common.cancel'] = '';
    try {
      expect(translate('zh-CN', 'common.cancel')).toBe('Cancel');
    } finally {
      zhCN['common.cancel'] = original;
    }
  });

  it('shows the key itself for an unknown key rather than failing', () => {
    expect(translate('en', 'no.such.key' as MessageKey)).toBe('no.such.key');
  });
});

describe('number, date and word formatting (I18N-03)', () => {
  it('formats words for each language', () => {
    expect(formatWords(1234, 'en')).toBe('1,234 words');
    expect(formatWords(1, 'en')).toBe('1 word');
    expect(formatWords(1234, 'zh-CN')).toBe('1,234 字');
    expect(formatWords(0, 'zh-CN')).toBe('0 字');
  });

  it('formats numbers and dates with the chosen language', () => {
    expect(formatNumber(1234567, 'en')).toBe('1,234,567');
    const iso = '2026-10-30T12:00:00Z';
    expect(formatDate(iso, 'en')).toContain('2026');
    expect(formatDate(iso, 'zh-CN')).toMatch(/2026年10月/);
    expect(formatDateTime(iso, 'zh-CN')).toMatch(/2026年10月/);
    expect(formatDate(iso, 'en')).not.toBe(formatDate(iso, 'zh-CN'));
  });

  it('follows each new language for numbers and dates (I18N-13)', () => {
    const iso = '2026-10-30T12:00:00Z';
    expect(formatNumber(1234567, 'fr')).toMatch(/^1\s234\s567$/);
    expect(formatDate(iso, 'fr')).toContain('oct.');
    expect(formatDate(iso, 'ja')).toBe('2026/10/30');
    expect(formatDate(iso, 'ko')).toContain('2026. 10. 30.');
    expect(formatDate(iso, 'zh-TW')).toMatch(/2026年10月30日/);
  });

  it('returns an empty string for an unreadable date', () => {
    expect(formatDate('not a date', 'en')).toBe('');
    expect(formatDateTime('not a date', 'zh-CN')).toBe('');
  });
});

describe('apiErrorMessage (I18N-04)', () => {
  it('translates by code', () => {
    const error = new ApiRequestError(409, 'BOOK_TRASHED', 'This book is in the trash.');
    expect(apiErrorMessage(error, 'en')).toBe('This book is in the trash.');
    expect(apiErrorMessage(error, 'zh-CN')).toBe('此作品在回收站中。');
  });

  it('adds the server detail for codes that carry one', () => {
    const error = new ApiRequestError(400, 'VALIDATION_ERROR', 'title: Title is required.');
    expect(apiErrorMessage(error, 'en')).toBe('title: Title is required.');
    expect(apiErrorMessage(error, 'zh-CN')).toBe('输入内容无效。 title: Title is required.');
  });

  it('falls back to the server message for an unknown code', () => {
    const error = new ApiRequestError(418, 'BREWING_COFFEE', 'The pot is a teapot.');
    expect(apiErrorMessage(error, 'zh-CN')).toBe('The pot is a teapot.');
  });

  it('translates by code in each new language', () => {
    const error = new ApiRequestError(409, 'BOOK_TRASHED', 'This book is in the trash.');
    for (const locale of ['fr', 'ja', 'ko', 'zh-TW'] as const) {
      expect(apiErrorMessage(error, locale)).toBe(DICTIONARIES[locale]['errors.BOOK_TRASHED']);
      expect(apiErrorMessage(error, locale)).not.toBe(en['errors.BOOK_TRASHED']);
    }
  });

  it('translates client codes and plain errors', () => {
    expect(apiErrorMessage(new ApiRequestError(0, 'NETWORK', 'x'), 'zh-CN')).toBe(
      '无法连接到 NovelStudio 服务器。',
    );
    expect(apiErrorMessage(new ApiRequestError(502, 'UNKNOWN', 'x'), 'en')).toBe(
      'Request failed (502).',
    );
    expect(apiErrorMessage(new Error('disk full'), 'zh-CN')).toBe('disk full');
    expect(apiErrorMessage('boom', 'zh-CN')).toBe('出了点问题。');
  });
});

describe('first-start language (I18N-02, I18N-12)', () => {
  it.each([
    ['zh-CN', 'zh-CN'],
    ['zh', 'zh-CN'],
    ['zh-SG', 'zh-CN'],
    ['zh-Hans', 'zh-CN'],
    ['zh-Hans-TW', 'zh-CN'],
    ['zh-TW', 'zh-TW'],
    ['zh-HK', 'zh-TW'],
    ['zh-MO', 'zh-TW'],
    ['zh-Hant', 'zh-TW'],
    ['zh-Hant-CN', 'zh-TW'],
    ['ZH-tw', 'zh-TW'],
    ['ja', 'ja'],
    ['ja-JP', 'ja'],
    ['ko-KR', 'ko'],
    ['fr', 'fr'],
    ['fr-CA', 'fr'],
    ['en-US', 'en'],
    ['en-GB', 'en'],
    ['de-DE', 'en'],
    ['es', 'en'],
    ['not a language', 'en'],
    ['', 'en'],
  ])('a browser set to %j starts in %s', (tag, expected) => {
    expect(resolveInitialLocale(null, tag)).toBe(expected);
  });

  it('starts in English when the browser names no language', () => {
    expect(resolveInitialLocale(undefined, undefined)).toBe('en');
  });

  it('prefers a stored choice, and treats an unreadable stored value as unset', () => {
    expect(resolveInitialLocale('en', 'zh-CN')).toBe('en');
    expect(resolveInitialLocale('zh-CN', 'en-US')).toBe('zh-CN');
    for (const locale of LOCALES) expect(resolveInitialLocale(locale, 'de')).toBe(locale);
    expect(resolveInitialLocale('klingon', 'ko-KR')).toBe('ko');
    expect(resolveInitialLocale('', 'en-US')).toBe('en');
  });
});

describe('locale store (I18N-02, I18N-08)', () => {
  const stored = new Map<string, string>();
  const documentElement = { lang: '' };
  const fakeDocument = { documentElement, title: '' };

  beforeEach(() => {
    stored.clear();
    documentElement.lang = '';
    fakeDocument.title = '';
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => void stored.set(key, value),
    });
    vi.stubGlobal('document', fakeDocument);
  });
  afterEach(() => {
    useLocaleStore.getState().setLocale('en');
    vi.unstubAllGlobals();
  });

  it('remembers the choice, sets <html lang> and the page title, and changes t()', () => {
    useLocaleStore.getState().setLocale('zh-CN');
    expect(stored.get(LOCALE_KEY)).toBe('zh-CN');
    expect(documentElement.lang).toBe('zh-CN');
    expect(fakeDocument.title).toBe('NovelStudio');
    expect(t('common.cancel')).toBe('取消');
    useLocaleStore.getState().setLocale('en');
    expect(documentElement.lang).toBe('en');
    expect(t('common.cancel')).toBe('Cancel');
  });

  it('remembers every offered language and declares it on <html>', () => {
    for (const locale of LOCALES) {
      useLocaleStore.getState().setLocale(locale);
      expect(stored.get(LOCALE_KEY)).toBe(locale);
      expect(documentElement.lang).toBe(locale);
      expect(t('common.cancel')).toBe(DICTIONARIES[locale]['common.cancel']);
    }
  });

  it('still switches when storage is unavailable', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
    });
    expect(() => useLocaleStore.getState().setLocale('zh-CN')).not.toThrow();
    expect(useLocaleStore.getState().locale).toBe('zh-CN');
  });
});
