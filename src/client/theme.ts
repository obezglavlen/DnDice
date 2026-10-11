import { THEME_NAMES, type ThemeName } from '../shared/contracts.js';

export const THEME_OPTIONS: readonly { value: ThemeName; label: string }[] = [
  { value: 'parchment', label: 'Parchment' },
  { value: 'obsidian', label: 'Obsidian' },
  { value: 'verdant', label: 'Verdant' },
  { value: 'arcane', label: 'Arcane' },
  { value: 'frost', label: 'Frost' },
];

export function readTheme(): ThemeName {
  try {
    const value = localStorage.getItem('dndice.theme');
    if (THEME_NAMES.includes(value as ThemeName)) return value as ThemeName;
  } catch { /* Storage is optional. */ }
  return 'parchment';
}
