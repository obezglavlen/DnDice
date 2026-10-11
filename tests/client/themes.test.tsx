// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ThemePicker, usePersonalPreferences } from '../../src/client/components/ThemePicker.js';

function Probe() {
  const prefs = usePersonalPreferences();
  return <><ThemePicker theme={prefs.theme} onTheme={prefs.setTheme} enabled={prefs.enabled} onAnimation={prefs.setEnabled} reducedMotion={prefs.reducedMotion} /><output>{prefs.theme}</output></>;
}
afterEach(() => { cleanup(); localStorage.clear(); vi.unstubAllGlobals(); });
it('shows five themes, persists selection and rejects unknown themes', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  render(<Probe />);
  expect(screen.getAllByRole('option').map(option => option.getAttribute('value')))
    .toEqual(['parchment', 'obsidian', 'verdant', 'arcane', 'frost']);
  fireEvent.change(screen.getByTestId('theme-select'), { target: { value: 'frost' } });
  expect(document.documentElement.dataset.theme).toBe('frost');
  expect(localStorage.getItem('dndice.theme')).toBe('frost');
  cleanup(); localStorage.setItem('dndice.theme', 'unknown'); render(<Probe />);
  expect(screen.getByTestId('theme-select')).toHaveValue('parchment');
});
