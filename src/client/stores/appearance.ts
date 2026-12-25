import { create } from 'zustand';

/** DISP-04 / DISP-05: how the app itself looks in this browser. Never part of a book. */
export const APPEARANCE_KEY = 'novelstudio:appearance';
export const INTERFACE_FONT_KEY = 'novelstudio:interfaceFont';

export const APPEARANCES = ['light', 'dark', 'system'] as const;
export type Appearance = (typeof APPEARANCES)[number];
/** Only fonts already on the computer (DISP-03); the stacks are in `styles/tokens.css`. */
export const INTERFACE_FONTS = ['default', 'sans', 'serif', 'kaiti'] as const;
export type InterfaceFont = (typeof INTERFACE_FONTS)[number];
export type AppTheme = 'light' | 'dark';

const DARK_QUERY = '(prefers-color-scheme: dark)';

export function parseAppearance(stored: string | null | undefined): Appearance {
  return APPEARANCES.find((value) => value === stored) ?? 'light';
}

export function parseInterfaceFont(stored: string | null | undefined): InterfaceFont {
  return INTERFACE_FONTS.find((value) => value === stored) ?? 'default';
}

export function resolveTheme(appearance: Appearance, systemDark: boolean): AppTheme {
  if (appearance === 'system') return systemDark ? 'dark' : 'light';
  return appearance;
}

/** What the store needs from the browser; tests pass their own. */
export interface AppearanceEnvironment {
  storage: Pick<Storage, 'getItem' | 'setItem'> | null;
  media: {
    matches: boolean;
    addEventListener: (type: 'change', listener: () => void) => void;
  } | null;
  root: { dataset: Record<string, string | undefined> } | null;
}

interface AppearanceState {
  appearance: Appearance;
  font: InterfaceFont;
  /** The theme in effect: the choice, or the operating system's when the choice is System. */
  theme: AppTheme;
  setAppearance: (appearance: Appearance) => void;
  setFont: (font: InterfaceFont) => void;
}

export function createAppearanceStore(env: AppearanceEnvironment) {
  const read = (key: string): string | null => {
    try {
      return env.storage?.getItem(key) ?? null;
    } catch {
      // An unreadable value counts as unset.
      return null;
    }
  };
  const write = (key: string, value: string) => {
    try {
      env.storage?.setItem(key, value);
    } catch {
      // The choice is a convenience only; ignore storage failures.
    }
  };
  const apply = (theme: AppTheme, font: InterfaceFont) => {
    if (!env.root) return;
    env.root.dataset.appTheme = theme;
    env.root.dataset.appFont = font;
  };
  const themeFor = (appearance: Appearance) =>
    resolveTheme(appearance, env.media?.matches ?? false);

  return create<AppearanceState>((set, get) => {
    const appearance = parseAppearance(read(APPEARANCE_KEY));
    const font = parseInterfaceFont(read(INTERFACE_FONT_KEY));
    const theme = themeFor(appearance);
    apply(theme, font);
    env.media?.addEventListener('change', () => {
      const next = themeFor(get().appearance);
      apply(next, get().font);
      set({ theme: next });
    });
    return {
      appearance,
      font,
      theme,
      setAppearance: (value) => {
        write(APPEARANCE_KEY, value);
        const next = themeFor(value);
        apply(next, get().font);
        set({ appearance: value, theme: next });
      },
      setFont: (value) => {
        write(INTERFACE_FONT_KEY, value);
        apply(get().theme, value);
        set({ font: value });
      },
    };
  });
}

function browserStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export const useAppearanceStore = createAppearanceStore({
  storage: browserStorage(),
  media: typeof window === 'undefined' || !window.matchMedia ? null : window.matchMedia(DARK_QUERY),
  root: typeof document === 'undefined' ? null : document.documentElement,
});
