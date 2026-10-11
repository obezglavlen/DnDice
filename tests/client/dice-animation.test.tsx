// @vitest-environment jsdom
import React, { StrictMode } from 'react';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Scene } from 'three';
import { DiceTray } from '../../src/client/components/DiceTray';
import { readAnimationPreference, writeAnimationPreference } from '../../src/client/dice/preferences';
import { createDiceModel } from '../../src/client/dice/models';
import { CAMERA_DIRECTION, CAMERA_UP } from '../../src/client/dice/orientations';
import type { RollReceipt } from '../../src/shared/contracts';

// Only replace the GPU boundary; scene, meshes, quaternions and queue run for real.
const gpu = vi.hoisted(() => ({ creates: 0, fail: false, render: vi.fn(), dispose: vi.fn(), loss: vi.fn(), ratio: vi.fn() }));
vi.mock('three', async importOriginal => {
  const actual = await importOriginal<typeof import('three')>();
  return { ...actual, WebGLRenderer: class {
    domElement: HTMLCanvasElement;
    info = { render: { calls: 0 } };
    debug = { onShaderError: null };
    shadowMap = { enabled: false };
    constructor(options: { canvas: HTMLCanvasElement }) { if (gpu.fail) throw new Error('No WebGL2'); gpu.creates++; this.domElement = options.canvas; }
    setPixelRatio = gpu.ratio;
    setSize = vi.fn();
    setClearColor = vi.fn();
    render = gpu.render;
    dispose = gpu.dispose;
    forceContextLoss = gpu.loss;
  } };
});

const makeReceipt = (id = 'one', dice: RollReceipt['dice'] = [{ sides: 20, value: 17, kept: true, sign: 1, termIndex: 0 }]): RollReceipt => ({ id, roomId: 'room', sequence: 1, authorId: 'a', authorName: 'A', label: 'Attack', visibility: 'public', createdAt: '', originalExpression: 'd20', expression: '1d20', mode: 'normal', dice, flatModifier: 3, total: dice[0].value + 3 });
let frames: Map<number, FrameRequestCallback>;
let nextFrame: number;
let clock: number;
let reduced: boolean;
let hidden: boolean;
let mediaListeners: Set<() => void>;
let observerDisconnect: ReturnType<typeof vi.fn>;
const canvasLabels: string[] = [];
const rim = vi.fn();
function frame(time: number): void {
  clock = time;
  act(() => { const work = [...frames.values()]; frames.clear(); work.forEach(callback => callback(time)); });
}
function hide(value: boolean): void { hidden = value; act(() => document.dispatchEvent(new Event('visibilitychange'))); }
const tray = () => screen.getByTestId('dice-tray');
const renderedDice = (): import('three').Mesh[] => {
  const scene = gpu.render.mock.calls.at(-1)?.[0] as Scene | undefined;
  return scene?.children.filter(child => child.userData.isDie) as import('three').Mesh[] ?? [];
};

beforeEach(() => {
  vi.clearAllMocks(); rim.mockClear(); gpu.creates = 0; gpu.fail = false; frames = new Map(); nextFrame = 0; clock = 0; reduced = false; hidden = false; mediaListeners = new Set(); canvasLabels.length = 0;
  localStorage.clear();
  vi.spyOn(performance, 'now').mockImplementation(() => clock);
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { frames.set(++nextFrame, callback); return nextFrame; });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  vi.stubGlobal('matchMedia', () => ({ get matches() { return reduced; }, addEventListener: (_: string, callback: () => void) => mediaListeners.add(callback), removeEventListener: (_: string, callback: () => void) => mediaListeners.delete(callback) }));
  observerDisconnect = vi.fn();
  vi.stubGlobal('ResizeObserver', class { observe = vi.fn(); disconnect = observerDisconnect; });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((kind: string) => kind === '2d' ? ({ fillRect: vi.fn(), strokeRect: rim, drawImage: vi.fn(), fillText: (text: string) => canvasLabels.push(text), beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), stroke: vi.fn(), measureText: () => ({ width: 30 }) } as unknown as CanvasRenderingContext2D) : null);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('result-first real-scene tray with mocked GPU', () => {
  it('frames a single die closely enough to remain legible on narrow trays', async () => {
    render(<DiceTray receipt={makeReceipt('close')} theme="parchment" enabled />);
    await waitFor(() => expect(gpu.creates).toBe(1)); frame(1600);
    const camera = gpu.render.mock.calls.at(-1)?.[1] as import('three').OrthographicCamera;
    expect(camera.top).toBeLessThan(3.5);
    expect(renderedDice()[0].scale.x).toBeCloseTo(1.12);
  });
  it('physical dice finish has a rim, sheen and distinct discarded material', async () => {
    const dice = [
      { sides: 20, value: 17, kept: true, sign: 1 as const, termIndex: 0 },
      { sides: 20, value: 2, kept: false, sign: 1 as const, termIndex: 0 },
    ];
    const view = render(<DiceTray receipt={makeReceipt('finish', dice)} theme="parchment" enabled />);
    await waitFor(() => expect(gpu.creates).toBe(1)); frame(1600);
    expect((renderedDice()[0].material as import('three').MeshPhysicalMaterial).clearcoat).toBeGreaterThan(0);
    expect(renderedDice()[1].material).not.toBe(renderedDice()[0].material);
    expect(rim).toHaveBeenCalled();
    for (const theme of ['obsidian', 'verdant', 'arcane', 'frost'] as const) {
      view.rerender(<DiceTray receipt={makeReceipt('finish', dice)} theme={theme} enabled />);
      expect(tray()).toHaveAttribute('data-phase', 'settled');
    }
    expect(rim.mock.calls.length).toBeGreaterThan(20);
  });
  it('larger dice keep twenty meshes apart and percentile pairs atomic', async () => {
    const dice = Array.from({ length: 20 }, () => ({ sides: 6, value: 3, kept: true, sign: 1 as const, termIndex: 0 }));
    const view = render(<DiceTray receipt={makeReceipt('many', dice)} theme="parchment" enabled />);
    await waitFor(() => expect(gpu.creates).toBe(1)); frame(1600);
    const meshes = renderedDice();
    expect(meshes).toHaveLength(20);
    expect(meshes[0].scale.x).toBeCloseTo(1.12);
    for (let a = 0; a < meshes.length; a++) for (let b = a + 1; b < meshes.length; b++) {
      const dx = meshes[a].position.x - meshes[b].position.x;
      const dz = meshes[a].position.z - meshes[b].position.z;
      expect(Math.hypot(dx, dz)).toBeGreaterThan(2);
    }
    view.rerender(<DiceTray receipt={makeReceipt('percentile', [
      { sides: 100, value: 100, kept: true, sign: 1, termIndex: 0 },
    ])} theme="parchment" enabled />);
    frame(3200);
    expect(renderedDice()).toHaveLength(2);
  });
  it('themes change floor geometry without replacing the renderer', async () => {
    const view = render(<DiceTray receipt={makeReceipt()} theme="parchment" enabled />);
    await waitFor(() => expect(gpu.creates).toBe(1)); frame(1600);
    for (const [theme, segments] of [['verdant', 48], ['arcane', 6], ['frost', 8]] as const) {
      view.rerender(<DiceTray receipt={makeReceipt()} theme={theme} enabled />);
      expect(tray()).toHaveAttribute('data-phase', 'settled');
      const scene = gpu.render.mock.calls.at(-1)?.[0] as Scene;
      const floor = scene.children.find(child => child.type === 'Mesh' && !child.userData.isDie) as import('three').Mesh;
      expect(floor.geometry.type).toBe('CylinderGeometry');
      expect((floor.geometry as import('three').CylinderGeometry).parameters.radialSegments).toBe(segments);
      expect(gpu.creates).toBe(1);
    }
  });
  it('lazy-creates one renderer on the first enabled receipt, renders real numbered meshes, then stops idle', async () => {
    const view = render(<DiceTray receipt={null} theme="parchment" enabled />);
    expect(tray()).toHaveAttribute('data-phase', 'idle');
    expect(gpu.creates).toBe(0);
    view.rerender(<DiceTray receipt={makeReceipt()} theme="parchment" enabled />);
    expect(screen.getByText(/Total: 20/)).toBeVisible();
    expect(tray()).toHaveAttribute('data-faces', '[17]');
    await waitFor(() => expect(gpu.creates).toBe(1));
    expect(tray().querySelector('canvas')).toHaveAttribute('data-renderer', 'three-webgl2');
    expect(tray()).toHaveAttribute('data-phase', 'rolling');
    frame(300);
    expect(renderedDice()).toHaveLength(1);
    expect(renderedDice()[0].geometry.getAttribute('position').count).toBeGreaterThan(20);
    expect(canvasLabels).toContain('17');
    frame(1600);
    expect(tray()).toHaveAttribute('data-phase', 'settled');
    expect(frames.size).toBe(0);
    const previousCalls = gpu.render.mock.calls.length;
    frame(5000);
    expect(gpu.render).toHaveBeenCalledTimes(previousCalls);
  });

  it('deduplicates receipt IDs and explicit replay reuses the renderer without a network mutation', async () => {
    const fetch = vi.fn(); vi.stubGlobal('fetch', fetch);
    const view = render(<DiceTray receipt={makeReceipt()} theme="parchment" enabled />);
    await waitFor(() => expect(gpu.creates).toBe(1)); frame(1600);
    const calls = gpu.render.mock.calls.length;
    view.rerender(<DiceTray receipt={{ ...makeReceipt() }} theme="parchment" enabled />);
    expect(frames.size).toBe(0); expect(gpu.render).toHaveBeenCalledTimes(calls);
    view.rerender(<DiceTray receipt={makeReceipt()} theme="parchment" enabled replayKey={1} />);
    expect(tray()).toHaveAttribute('data-phase', 'rolling'); expect(frames.size).toBe(1);
    frame(3200);
    expect(gpu.creates).toBe(1); expect(fetch).not.toHaveBeenCalled();
  });

  it('skips reduced-motion even when enabled, immediately preserves all signed and discarded values', async () => {
    reduced = true;
    render(<DiceTray receipt={makeReceipt('reduced', [{ sides: 20, value: 17, kept: true, sign: 1, termIndex: 0 }, { sides: 20, value: 4, kept: false, sign: 1, termIndex: 0 }, { sides: 6, value: 2, kept: true, sign: -1, termIndex: 1 }])} theme="obsidian" enabled />);
    expect(tray()).toHaveAttribute('data-phase', 'disabled');
    expect(tray()).toHaveAttribute('data-faces', '[17,4,2]');
    expect(screen.getByText(/d20: 4.*discarded/)).toBeVisible();
    expect(screen.getByText(/−d6: 2/)).toBeVisible();
    expect(gpu.creates).toBe(0); expect(frames.size).toBe(0);
  });

  it('persists personal preference and handles inaccessible localStorage', () => {
    expect(readAnimationPreference()).toBe(true);
    writeAnimationPreference(false); expect(readAnimationPreference()).toBe(false);
    writeAnimationPreference(true); expect(readAnimationPreference()).toBe(true);
    reduced = true; localStorage.clear(); expect(readAnimationPreference()).toBe(false);
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('denied'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('denied'); });
    expect(() => writeAnimationPreference(false)).not.toThrow(); expect(readAnimationPreference()).toBe(false);
  });

  it('does not animate skipped receipts when toggled back on, but supports explicit replay', async () => {
    const view = render(<DiceTray receipt={makeReceipt()} theme="parchment" enabled={false} />);
    expect(gpu.creates).toBe(0);
    view.rerender(<DiceTray receipt={makeReceipt()} theme="parchment" enabled />);
    await act(async () => { await Promise.resolve(); });
    expect(gpu.creates).toBe(0);
    view.rerender(<DiceTray receipt={makeReceipt()} theme="parchment" enabled replayKey={1} />);
    await waitFor(() => expect(gpu.creates).toBe(1));
  });

  it('caps rendered meshes and queued cosmetics while latest accepted receipt text is never queued', async () => {
    const many = Array.from({ length: 100 }, () => ({ sides: 6, value: 6, kept: true, sign: 1 as const, termIndex: 0 }));
    const view = render(<DiceTray receipt={makeReceipt('many', many)} theme="parchment" enabled />);
    await waitFor(() => expect(gpu.creates).toBe(1)); frame(100);
    expect(renderedDice()).toHaveLength(20);
    expect(screen.getByText(/80 additional dice/)).toBeVisible();
    expect(JSON.parse(tray().getAttribute('data-faces')!)).toHaveLength(100);
    for (const id of ['two', 'three', 'four', 'five']) view.rerender(<DiceTray receipt={makeReceipt(id)} theme="parchment" enabled />);
    expect(tray()).toHaveAttribute('data-receipt-id', 'five');
    expect(Number(tray().getAttribute('data-queued'))).toBeLessThanOrEqual(2);
    frame(1600); frame(3200); frame(4800);
    expect(frames.size).toBe(0); expect(tray()).toHaveAttribute('data-phase', 'settled');
    expect(renderedDice()[0].userData.receiptId).toBe('five');
  });

  it('stops while hidden, skips stale cosmetics on return, then handles a new receipt', async () => {
    const view = render(<DiceTray receipt={makeReceipt()} theme="parchment" enabled />);
    await waitFor(() => expect(gpu.creates).toBe(1)); frame(300);
    hide(true); expect(frames.size).toBe(0);
    clock = 10000; hide(false); expect(frames.size).toBe(0);
    expect(tray()).toHaveAttribute('data-phase', 'settled');
    view.rerender(<DiceTray receipt={makeReceipt('next')} theme="parchment" enabled />);
    expect(frames.size).toBe(1);
  });

  it('falls back on renderer creation failure without losing the receipt or blocking subsequent text', async () => {
    gpu.fail = true;
    const view = render(<DiceTray receipt={makeReceipt()} theme="parchment" enabled />);
    await waitFor(() => expect(tray()).toHaveAttribute('data-phase', 'fallback'));
    expect(screen.getByText(/Total: 20/)).toBeVisible();
    view.rerender(<DiceTray receipt={makeReceipt('later')} theme="parchment" enabled />);
    expect(tray()).toHaveAttribute('data-receipt-id', 'later'); expect(frames.size).toBe(0);
  });

  it('falls back on context loss and disposes owned renderer, textures, geometry, observer and listeners', async () => {
    const dispose = vi.fn();
    const three = await import('three');
    const geometryDispose = vi.spyOn(three.BufferGeometry.prototype, 'dispose');
    const materialDispose = vi.spyOn(three.Material.prototype, 'dispose');
    const textureDispose = vi.spyOn(three.Texture.prototype, 'dispose');
    const view = render(<DiceTray receipt={makeReceipt()} theme="parchment" enabled />);
    await waitFor(() => expect(gpu.creates).toBe(1)); frame(300);
    renderedDice()[0].geometry.addEventListener('dispose', dispose);
    act(() => tray().querySelector('canvas')!.dispatchEvent(new Event('webglcontextlost', { cancelable: true })));
    expect(tray()).toHaveAttribute('data-phase', 'fallback'); expect(frames.size).toBe(0);
    expect(gpu.dispose).toHaveBeenCalledTimes(1); expect(observerDisconnect).toHaveBeenCalledTimes(1);
    expect(dispose).toHaveBeenCalled(); expect(geometryDispose).toHaveBeenCalled(); expect(materialDispose).toHaveBeenCalled(); expect(textureDispose).toHaveBeenCalled();
    view.unmount(); expect(gpu.dispose).toHaveBeenCalledTimes(1); expect(mediaListeners.size).toBe(0);
  });

  it('uses one renderer across themes and releases it once under StrictMode', async () => {
    const view = render(<StrictMode><DiceTray receipt={makeReceipt()} theme="parchment" enabled /></StrictMode>);
    await waitFor(() => expect(gpu.creates).toBe(1)); frame(1600);
    view.rerender(<StrictMode><DiceTray receipt={makeReceipt()} theme="obsidian" enabled /></StrictMode>);
    expect(gpu.creates).toBe(1); expect(tray()).toHaveAttribute('data-phase', 'settled');
    expect(renderedDice()[0].material).toHaveProperty('map');
    view.unmount(); expect(gpu.dispose).toHaveBeenCalledTimes(1); expect(frames.size).toBe(0);
  });

  it('settles actual numbered mesh faces toward the camera in both themes, preserving d4, percentile and custom dice', async () => {
    const dice = [4, 6, 8, 10, 12, 20, 100, 17].map(sides => ({ sides, value: sides, kept: true, sign: 1 as const, termIndex: 0 }));
    dice.push({ sides: 20, value: 2, kept: false, sign: 1, termIndex: 0 });
    const view = render(<DiceTray receipt={makeReceipt('mixed', dice)} theme="parchment" enabled />);
    await waitFor(() => expect(gpu.creates).toBe(1)); frame(1600);
    const verifyFaces = () => {
      const meshes = renderedDice();
      expect(meshes).toHaveLength(10);
      for (const mesh of meshes) {
        const model = createDiceModel(mesh.userData.sides === 100 ? 10 : mesh.userData.sides, { value: mesh.userData.faceValue });
        const face = model.faces.find(face => face.value === mesh.userData.faceValue)!;
        expect(face.normal.clone().applyQuaternion(mesh.quaternion).dot(CAMERA_DIRECTION)).toBeCloseTo(1, 6);
        expect(face.up.clone().applyQuaternion(mesh.quaternion).dot(CAMERA_UP)).toBeCloseTo(1, 6);
        expect(mesh.geometry.groups).toHaveLength(0);
        model.geometry.dispose();
      }
      const discarded = meshes.find(mesh => !mesh.userData.kept)!;
      expect(discarded.material).not.toBe(meshes[0].material);
      expect(meshes.filter(mesh => mesh.userData.sides === 100).map(mesh => mesh.userData.faceValue)).toEqual([1, 1]);
    };
    verifyFaces();
    view.rerender(<DiceTray receipt={makeReceipt('mixed', dice)} theme="obsidian" enabled />);
    verifyFaces();
    expect(gpu.creates).toBe(1);
  });

  it('does not animate a duplicate ID after another live receipt or null reconnect transition', async () => {
    const view = render(<DiceTray receipt={makeReceipt('first')} theme="parchment" enabled />);
    await waitFor(() => expect(gpu.creates).toBe(1)); frame(1600);
    view.rerender(<DiceTray receipt={makeReceipt('second', [{ sides: 6, value: 6, kept: true, sign: 1, termIndex: 0 }])} theme="parchment" enabled />); frame(3200);
    view.rerender(<DiceTray receipt={null} theme="parchment" enabled />);
    view.rerender(<DiceTray receipt={makeReceipt('first')} theme="parchment" enabled />);
    expect(frames.size).toBe(0);
    expect(renderedDice()[0].userData.receiptId).toBe('first');
    expect(renderedDice()[0].userData.value).toBe(17);
  });

  it('cancels lazy initialization when unmounted before the import resolves', async () => {
    const view = render(<DiceTray receipt={makeReceipt()} theme="parchment" enabled />);
    view.unmount();
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(gpu.creates).toBe(0); expect(frames.size).toBe(0); expect(mediaListeners.size).toBe(0);
  });

  it('catches a renderer exception during a tumble and disposes the failed scene', async () => {
    render(<DiceTray receipt={makeReceipt()} theme="parchment" enabled />);
    await waitFor(() => expect(gpu.creates).toBe(1)); frame(100);
    gpu.render.mockImplementationOnce(() => { throw new Error('GPU failure'); });
    frame(300);
    expect(tray()).toHaveAttribute('data-phase', 'fallback');
    expect(gpu.dispose).toHaveBeenCalledTimes(1); expect(frames.size).toBe(0);
    expect(screen.getByText(/Total: 20/)).toBeVisible();
  });

  it('falls back safely if face-label canvas resources cannot be allocated', async () => {
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue(null);
    render(<DiceTray receipt={makeReceipt()} theme="parchment" enabled />);
    await waitFor(() => expect(tray()).toHaveAttribute('data-phase', 'fallback'));
    expect(gpu.dispose).toHaveBeenCalledTimes(1); expect(frames.size).toBe(0);
  });

  it('keeps reduced-motion and listener cleanup working with the legacy MediaQueryList API', () => {
    const add = vi.fn(), remove = vi.fn();
    vi.stubGlobal('matchMedia', () => ({ matches: true, addListener: add, removeListener: remove }));
    const view = render(<DiceTray receipt={makeReceipt()} theme="parchment" enabled />);
    expect(tray()).toHaveAttribute('data-phase', 'disabled');
    expect(add).toHaveBeenCalledTimes(1);
    view.unmount(); expect(remove).toHaveBeenCalledTimes(1); expect(gpu.creates).toBe(0);
  });

  it('responds to changing reduced motion by stopping immediately and never auto-replaying on restore', async () => {
    render(<DiceTray receipt={makeReceipt()} theme="parchment" enabled />);
    await waitFor(() => expect(gpu.creates).toBe(1));
    reduced = true; act(() => mediaListeners.forEach(callback => callback()));
    expect(tray()).toHaveAttribute('data-phase', 'disabled'); expect(frames.size).toBe(0);
    reduced = false; act(() => mediaListeners.forEach(callback => callback()));
    expect(frames.size).toBe(0);
  });
});
