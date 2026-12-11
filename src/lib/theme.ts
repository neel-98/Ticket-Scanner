import { useCallback, useEffect, useState } from 'react';

export type ThemePreference = 'light' | 'dark' | 'system';
export type Theme = 'light' | 'dark';
const KEY = 'entrydesk-theme';
const darkQuery = () => window.matchMedia('(prefers-color-scheme: dark)');

export function readPreference(): ThemePreference {
  try {
    const stored = localStorage.getItem(KEY);
    if (stored === 'light' || stored === 'dark' || stored === 'system') return stored;
  } catch { /* Storage can be blocked; fall back to the device setting. */ }
  return 'system';
}
export function resolveTheme(preference: ThemePreference): Theme {
  return preference === 'system' ? (darkQuery().matches ? 'dark' : 'light') : preference;
}
/** Applies a theme to the document. index.html runs the same logic before first paint. */
export function applyTheme(theme: Theme) {
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#0f1512' : '#f6f7f4');
}

const listeners = new Set<(preference: ThemePreference) => void>();
export function setPreference(preference: ThemePreference) {
  try { localStorage.setItem(KEY, preference); } catch { /* The choice still applies for this visit. */ }
  applyTheme(resolveTheme(preference));
  listeners.forEach(listener => listener(preference));
}

/** The saved theme preference. Every component using it stays in step, as do other open tabs. */
export function useTheme() {
  const [preference, setState] = useState<ThemePreference>(readPreference);
  useEffect(() => {
    listeners.add(setState);
    const media = darkQuery();
    const onSystemChange = () => { if (readPreference() === 'system') applyTheme(resolveTheme('system')); };
    const onStorage = (e: StorageEvent) => { if (e.key === KEY) { const next = readPreference(); applyTheme(resolveTheme(next)); setState(next); } };
    media.addEventListener('change', onSystemChange);
    window.addEventListener('storage', onStorage);
    return () => { listeners.delete(setState); media.removeEventListener('change', onSystemChange); window.removeEventListener('storage', onStorage); };
  }, []);
  return { preference, setPreference: useCallback((next: ThemePreference) => setPreference(next), []) };
}
