/**
 * Light, dark or follow the device. The inline script in index.html applies the
 * stored choice before the first paint, so the app never flashes the wrong theme.
 */

export type ThemeChoice = 'light' | 'dark' | 'system';

const THEME_KEY = 'sauda.theme';
const DARK_QUERY = '(prefers-color-scheme: dark)';

function isThemeChoice(value: string | null): value is ThemeChoice {
  return value === 'light' || value === 'dark' || value === 'system';
}

export function loadTheme(): ThemeChoice {
  if (typeof window === 'undefined') {
    return 'system';
  }

  try {
    const stored = window.localStorage.getItem(THEME_KEY);
    return isThemeChoice(stored) ? stored : 'system';
  } catch {
    return 'system';
  }
}

export function saveTheme(choice: ThemeChoice): void {
  if (typeof window === 'undefined') {
    return;
  }

  try {
    window.localStorage.setItem(THEME_KEY, choice);
  } catch {
    // A blocked storage write only costs the preference, not the session.
  }
}

export function prefersDark(): boolean {
  return typeof window !== 'undefined' && window.matchMedia(DARK_QUERY).matches;
}

export function applyTheme(choice: ThemeChoice): void {
  if (typeof document === 'undefined') {
    return;
  }

  const dark = choice === 'dark' || (choice === 'system' && prefersDark());
  document.documentElement.classList.toggle('dark', dark);
}
