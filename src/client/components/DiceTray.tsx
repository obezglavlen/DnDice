import { useEffect, useRef, useState } from 'react';
import type { RollReceipt, ThemeName } from '../../shared/contracts';
import type { DiceScene, SceneState } from '../dice/scene';
import { prefersReducedMotion, REDUCED_MOTION_QUERY } from '../dice/preferences';

export interface DiceTrayProps {
  receipt: RollReceipt | null;
  theme: ThemeName;
  enabled: boolean;
  replayKey?: number;
}

export function DiceTray({ receipt, theme, enabled, replayKey = 0 }: DiceTrayProps) {
  const host = useRef<HTMLDivElement>(null);
  const scene = useRef<DiceScene | null>(null);
  const alive = useRef(false);
  const generation = useRef(0);
  const loading = useRef<Promise<void> | null>(null);
  const failed = useRef(false);
  const seen = useRef(new Set<string>());
  const previousReplay = useRef(replayKey);
  const previousReceipt = useRef<string | null>(null);
  const pending = useRef<{ receipt: RollReceipt; at: number }[]>([]);
  const [reduced, setReduced] = useState(prefersReducedMotion);
  const [state, setState] = useState<SceneState>({ phase: 'idle', queued: 0 });
  const allowed = enabled && !reduced;
  const current = useRef({ receipt, theme, allowed });
  current.current = { receipt, theme, allowed };

  useEffect(() => {
    alive.current = true;
    const media = typeof window.matchMedia === 'function' ? window.matchMedia(REDUCED_MOTION_QUERY) : undefined;
    const change = () => setReduced(Boolean(media?.matches));
    if (typeof media?.addEventListener === 'function') media.addEventListener('change', change);
    else media?.addListener?.(change);
    change();
    return () => {
      alive.current = false; generation.current++;
      if (typeof media?.removeEventListener === 'function') media.removeEventListener('change', change);
      else media?.removeListener?.(change);
      scene.current?.dispose(); scene.current = null;
      loading.current = null;
    };
  }, []);

  useEffect(() => {
    const fresh = receipt && !seen.current.has(receipt.id);
    const changed = previousReceipt.current !== (receipt?.id ?? null);
    previousReceipt.current = receipt?.id ?? null;
    if (receipt) seen.current.add(receipt.id);
    const replay = previousReplay.current !== replayKey;
    previousReplay.current = replayKey;
    if (!allowed) {
      pending.current = [];
      scene.current?.setEnabled(false);
      if (receipt) scene.current?.settle(receipt);
      return;
    }
    scene.current?.setEnabled(true);
    if (failed.current) return;
    if ((fresh || replay) && receipt) {
      if (scene.current) scene.current.play(receipt);
      else if (pending.current.length < 2) pending.current.push({ receipt, at: performance.now() });
    } else if (changed && receipt) {
      // Dedup suppresses motion, not the final authoritative mesh presentation.
      if (scene.current) scene.current.settle(receipt);
      else if (pending.current.length) pending.current = [{ receipt, at: -Infinity }];
    }
    // StrictMode's second effect pass resumes the same pending accepted receipt
    // after the first import was canceled, rather than dropping it as a duplicate.
    if (scene.current || loading.current || !pending.current.length) return;
    const ticket = generation.current;
    const task = import('../dice/scene').then(module => {
      if (!alive.current || generation.current !== ticket || !current.current.allowed || !host.current || failed.current) return;
      const instance = module.createDiceScene(host.current, {
        theme: current.current.theme,
        onState: next => {
          if (!alive.current || generation.current !== ticket) return;
          if (next.phase === 'fallback') failed.current = true;
          setState(next);
        },
      });
      scene.current = instance;
      if (failed.current) { pending.current = []; return; }
      const work = pending.current; pending.current = [];
      const latest = current.current.receipt;
      const now = performance.now();
      const freshWork = work.filter(item => now - item.at <= 3500);
      if (!freshWork.length) { if (latest) instance.settle(latest); return; }
      freshWork.forEach(item => instance.play(item.receipt));
      // Excess cosmetics may be skipped, never the latest accepted receipt.
      if (latest && latest.id !== freshWork.at(-1)?.receipt.id) instance.play(latest);
    }).catch(() => {
      if (!alive.current || generation.current !== ticket) return;
      failed.current = true; pending.current = [];
      setState({ phase: 'fallback', queued: 0 });
    }).finally(() => { if (loading.current === task) loading.current = null; });
    loading.current = task;
  }, [receipt, replayKey, allowed]);

  useEffect(() => { scene.current?.setTheme(theme); }, [theme]);

  let visualCount = 0, represented = 0;
  for (const die of receipt?.dice ?? []) {
    const count = die.sides === 100 ? 2 : 1;
    if (visualCount + count <= 20) { visualCount += count; represented++; }
  }
  const extra = (receipt?.dice.length ?? 0) - represented;
  const phase = !allowed ? 'disabled' : failed.current ? 'fallback' : state.phase;
  return <section
    data-testid="dice-tray" data-phase={phase} data-theme={theme}
    data-receipt-id={receipt?.id ?? ''} data-faces={JSON.stringify(receipt?.dice.map(die => die.value) ?? [])}
    data-queued={state.queued} data-visible-dice={visualCount}
    aria-label="3D dice tray"
    style={{ border: `1px solid ${theme === 'parchment' ? '#9a7550' : '#6a5632'}`, borderRadius: theme === 'parchment' ? 14 : 2, overflow: 'hidden', marginBlock: 12 }}
  >
    <div ref={host} className="dice-tray-canvas" aria-hidden="true" style={{ width: '100%', display: allowed && phase !== 'fallback' ? 'block' : 'none' }} />
    <div style={{ padding: '8px 12px' }}>
      {receipt ? <>
        <p data-testid="dice-tray-result" style={{ margin: '0 0 6px' }}>Total: {receipt.total} · {receipt.mode} · {receipt.label}</p>
        <ol aria-label="Accepted die faces" style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 14px', padding: 0, margin: 0, listStyle: 'none', maxHeight: 120, overflowY: 'auto' }}>
          {receipt.dice.map((die, index) => <li key={index} data-face={die.value} data-kept={String(die.kept)} data-sign={die.sign}>
            {die.sign === -1 ? '−' : ''}d{die.sides}: {die.value} ({die.kept ? 'kept' : 'discarded'})
            {die.sides === 100 && ` [${String(Math.floor((die.value % 100) / 10) * 10).padStart(2, '0')} + ${die.value % 10} = ${die.value}]`}
          </li>)}
        </ol>
        {extra > 0 && <p style={{ margin: '6px 0 0' }}>{extra} additional dice shown in the receipt (20-mesh visual limit).</p>}
        {receipt.dice.some(die => die.sides === 4) && <small>d4: read the camera-facing numbered face, not the vertex tips.</small>}
        {receipt.dice.some(die => die.sides === 100) && <small> Percentile pair: 00 + 0 means 100.</small>}
      </> : <p style={{ margin: 0 }}>Live accepted rolls appear here.</p>}
      {phase === 'fallback' && <small>3D rendering unavailable; accepted results are unchanged.</small>}
      {!allowed && receipt && <small>3D motion is off; accepted results are unchanged.</small>}
    </div>
  </section>;
}

export default DiceTray;
