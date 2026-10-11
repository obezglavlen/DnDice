import { useEffect, useState } from 'react';
import type { ThemeName } from '../../shared/contracts.js';
import { prefersReducedMotion, readAnimationPreference, REDUCED_MOTION_QUERY, writeAnimationPreference } from '../dice/preferences.js';
export interface ThemePickerProps { theme: ThemeName; onTheme(theme: ThemeName): void; enabled: boolean; onAnimation(enabled: boolean): void; reducedMotion: boolean }
export function usePersonalPreferences() {
  const [theme, setTheme] = useState<ThemeName>(() => { try { return localStorage.getItem('dndice.theme') === 'obsidian' ? 'obsidian' : 'parchment'; } catch { return 'parchment'; } });
  const [enabled, setEnabled] = useState(readAnimationPreference);
  const [reducedMotion, setReducedMotion] = useState(prefersReducedMotion);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try { localStorage.setItem('dndice.theme', theme); } catch { /* Preference storage is optional. */ }
  }, [theme]);
  useEffect(() => {
    const media = typeof window.matchMedia === 'function' ? window.matchMedia(REDUCED_MOTION_QUERY) : null;
    const change = () => setReducedMotion(Boolean(media?.matches));
    media?.addEventListener('change', change);
    return () => media?.removeEventListener('change', change);
  }, []);
  return { theme, setTheme, enabled, setEnabled: (value: boolean) => { setEnabled(value); writeAnimationPreference(value); }, reducedMotion, effectiveAnimation: enabled && !reducedMotion };
}
export function ThemePicker({ theme, onTheme, enabled, onAnimation, reducedMotion }: ThemePickerProps) {
  return <div className="theme-picker"><label className="theme-label">Personal theme<select data-testid="theme-select" value={theme} onChange={event => onTheme(event.target.value as ThemeName)}><option value="parchment">Parchment</option><option value="obsidian">Obsidian</option></select></label><div><label className="checkbox-label"><input data-testid="animation-toggle" type="checkbox" checked={enabled && !reducedMotion} disabled={reducedMotion} onChange={event => onAnimation(event.target.checked)} />3D dice animation</label>{reducedMotion && <span className="small muted">Off: your device prefers reduced motion.</span>}</div></div>;
}
