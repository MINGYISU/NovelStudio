import { describe, expect, it } from 'vitest';
import {
  APPEARANCE_KEY,
  createAppearanceStore,
  INTERFACE_FONT_KEY,
  parseAppearance,
  parseInterfaceFont,
  resolveTheme,
  type AppearanceEnvironment,
} from './appearance.ts';

/** A stand-in browser: stored values, the operating system's appearance and the root element. */
function browser(stored: Record<string, string> = {}, systemDark = false) {
  const listeners: (() => void)[] = [];
  const media = {
    matches: systemDark,
    addEventListener: (_type: 'change', listener: () => void) => {
      listeners.push(listener);
    },
  };
  const env: AppearanceEnvironment = {
    storage: {
      getItem: (key) => stored[key] ?? null,
      setItem: (key, value) => {
        stored[key] = value;
      },
    },
    media,
    root: { dataset: {} },
  };
  const switchSystem = (dark: boolean) => {
    media.matches = dark;
    for (const listener of listeners) listener();
  };
  return { env, stored, switchSystem, dataset: env.root!.dataset };
}

describe('app appearance and interface font (DISP-04, DISP-05)', () => {
  it('starts light with the default font, whatever the operating system says', () => {
    const b = browser({}, true);
    const store = createAppearanceStore(b.env);
    expect(store.getState()).toMatchObject({
      appearance: 'light',
      font: 'default',
      theme: 'light',
    });
    expect(b.dataset).toEqual({ appTheme: 'light', appFont: 'default' });
  });

  it('reads unknown or unreadable stored values as unset', () => {
    expect(parseAppearance('sepia')).toBe('light');
    expect(parseAppearance(null)).toBe('light');
    expect(parseInterfaceFont('Comic Sans')).toBe('default');
    const b = browser();
    b.env.storage = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('full');
      },
    };
    const store = createAppearanceStore(b.env);
    expect(store.getState()).toMatchObject({ appearance: 'light', font: 'default' });
    store.getState().setAppearance('dark');
    expect(store.getState().theme).toBe('dark');
  });

  it('applies and remembers a choice', () => {
    const b = browser();
    const store = createAppearanceStore(b.env);
    store.getState().setAppearance('dark');
    store.getState().setFont('kaiti');
    expect(b.dataset).toEqual({ appTheme: 'dark', appFont: 'kaiti' });
    expect(b.stored).toEqual({ [APPEARANCE_KEY]: 'dark', [INTERFACE_FONT_KEY]: 'kaiti' });
    expect(createAppearanceStore(b.env).getState()).toMatchObject({
      appearance: 'dark',
      font: 'kaiti',
    });
    store.getState().setFont('default');
    expect(b.dataset.appFont).toBe('default');
  });

  it('follows the operating system while open, only when System is chosen', () => {
    const b = browser({}, true);
    const store = createAppearanceStore(b.env);
    b.switchSystem(false);
    b.switchSystem(true);
    expect(store.getState().theme).toBe('light');
    store.getState().setAppearance('system');
    expect(store.getState().theme).toBe('dark');
    b.switchSystem(false);
    expect(store.getState().theme).toBe('light');
    expect(b.dataset.appTheme).toBe('light');
    b.switchSystem(true);
    expect(b.dataset.appTheme).toBe('dark');
    expect(resolveTheme('light', true)).toBe('light');
  });
});
