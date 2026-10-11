export const ANIMATION_PREFERENCE_KEY = 'dndice.3d-animation';
export const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(REDUCED_MOTION_QUERY).matches;
}
export function readAnimationPreference(): boolean {
  try {
    const saved = localStorage.getItem(ANIMATION_PREFERENCE_KEY);
    if (saved === 'true' || saved === 'false') return saved === 'true';
  } catch { /* Storage is optional (private browsing / sandboxed embeds). */ }
  return !prefersReducedMotion();
}
export function writeAnimationPreference(enabled: boolean): void {
  try { localStorage.setItem(ANIMATION_PREFERENCE_KEY, String(enabled)); } catch { /* Text receipts remain usable without storage. */ }
}
