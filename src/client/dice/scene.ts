import {
  BoxGeometry, CanvasTexture, Color, CylinderGeometry, DirectionalLight,
  HemisphereLight, LinearFilter, Mesh, MeshPhysicalMaterial, OrthographicCamera,
  Quaternion, Scene, SRGBColorSpace, Vector3, WebGLRenderer,
} from 'three';
import type { RollReceipt, ThemeName } from '../../shared/contracts';
import { AnimationQueue, ANIMATION_MS, buildVisualDice, sampleTrajectory } from './animation';
import type { VisualDie } from './animation';
import { createDiceModel, STANDARD_SIDES } from './models';
import type { DiceModel } from './models';
import { CAMERA_DIRECTION, finalOrientation } from './orientations';

export type TrayPhase = 'idle' | 'rolling' | 'settled' | 'fallback' | 'disabled';
export interface SceneState { phase: TrayPhase; queued: number }
export interface DiceScene {
  play(receipt: RollReceipt): void;
  settle(receipt: RollReceipt): void;
  setTheme(theme: ThemeName): void;
  setEnabled(enabled: boolean): void;
  dispose(): void;
}
const PALETTES = {
  parchment: { die: '#fff3d8', ink: '#271b14', tray: 0x886044, background: 0xe8d4b0, edge: '#c7ae82' },
  obsidian: { die: '#242930', ink: '#ffe2a1', tray: 0x171b23, background: 0x101319, edge: '#a68757' },
  verdant: { die: '#f2f5dc', ink: '#253c25', tray: 0x61795b, background: 0xd4e2ca, edge: '#94a88d' },
  arcane: { die: '#503866', ink: '#fff3d9', tray: 0x32213f, background: 0x1d142d, edge: '#9e7bb5' },
  frost: { die: '#e9f8fc', ink: '#19455d', tray: 0x76a7bd, background: 0xcce4ed, edge: '#a3c8d4' },
};
const CELL = 128;
const DIE_SCALE = 1.12;
const DIE_PITCH = 2.8;

export function createFaceTexture(label: string, theme: ThemeName): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = CELL;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Dice label canvas unavailable');
  context.fillStyle = PALETTES[theme].die;
  context.fillRect(0, 0, CELL, CELL);
  context.strokeStyle = PALETTES[theme].edge;
  context.lineWidth = 4;
  context.strokeRect(5, 5, CELL - 10, CELL - 10);
  context.fillStyle = PALETTES[theme].ink;
  context.textAlign = 'center'; context.textBaseline = 'middle';
  const lines = label.split('\n');
  context.font = `bold ${lines.length > 1 ? 34 : label.length > 1 ? 42 : 52}px Georgia, serif`;
  lines.forEach((line, i) => context.fillText(line, CELL / 2, CELL / 2 + (i - (lines.length - 1) / 2) * 36));
  if (label === '6' || label === '9') context.fillRect(52, 96, 24, 3);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

// Each face is drawn from its own CanvasTexture. Pack those cells into one atlas
// so a numbered polyhedron is a single draw, not 20 material-group draws.
export function createLabelAtlas(model: DiceModel, theme: ThemeName): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = CELL * model.atlasCells; canvas.height = CELL;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Dice label atlas unavailable');
  context.fillStyle = PALETTES[theme].die;
  context.fillRect(0, 0, canvas.width, canvas.height);
  for (const face of model.faces) {
    const texture = createFaceTexture(face.label, theme);
    try { context.drawImage(texture.image as HTMLCanvasElement, face.atlasIndex * CELL, 0); }
    finally { texture.dispose(); }
  }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.magFilter = LinearFilter;
  return texture;
}

interface Resource { model: DiceModel; atlas: CanvasTexture; kept: MeshPhysicalMaterial; discarded: MeshPhysicalMaterial; standard: boolean }
interface MovingDie { mesh: Mesh; end: Vector3; target: Quaternion }

export function createDiceScene(host: HTMLElement, options: { theme: ThemeName; onState: (state: SceneState) => void }): DiceScene {
  const canvas = document.createElement('canvas');
  canvas.dataset.renderer = 'three-webgl2';
  canvas.setAttribute('aria-hidden', 'true');
  canvas.style.cssText = 'display:block;width:100%;height:100%;';
  // Three.js itself requests WebGL2 and throws if unavailable; do not create a
  // second probe context, or downgrade silently to a pretend renderer.
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'low-power' });
  const scene = new Scene();
  const camera = new OrthographicCamera(-8, 8, 4, -4, 0.1, 100);
  camera.position.copy(CAMERA_DIRECTION).multiplyScalar(25).add(new Vector3(0, 0.5, 0));
  camera.lookAt(0, 0.5, 0);
  const resources = new Map<string, Resource>();
  const queue = new AnimationQueue<RollReceipt>();
  let theme = options.theme;
  let dead = false;
  let enabled = true;
  let raf: number | null = null;
  let latest: RollReceipt | null = null;
  let shown: RollReceipt | null = null;
  let moving: MovingDie[] = [];
  let active: { receipt: RollReceipt; started: number } | null = null;
  let phase: TrayPhase = 'idle';
  let observer: ResizeObserver | undefined;
  let floor: Mesh | undefined;
  let width = 640, height = 260;

  function notify(next: TrayPhase): void { phase = next; options.onState({ phase, queued: queue.size }); }
  function stop(): void { if (raf !== null) cancelAnimationFrame(raf); raf = null; }
  function release(resource: Resource): void {
    resource.model.geometry.dispose(); resource.atlas.dispose(); resource.kept.dispose(); resource.discarded.dispose();
  }
  function clearResources(): void { resources.forEach(release); resources.clear(); }
  function dispose(): void {
    if (dead) return;
    dead = true; stop(); queue.clear(); active = null;
    document.removeEventListener('visibilitychange', visibility);
    window.removeEventListener('resize', resize);
    canvas.removeEventListener('webglcontextlost', contextLost);
    observer?.disconnect();
    clearResources();
    if (floor) { floor.geometry.dispose(); (floor.material as MeshPhysicalMaterial).dispose(); }
    scene.clear(); moving = [];
    renderer.dispose();
    // Lose this owned context after removing listeners, so its loss cannot
    // accidentally recreate/dispose the already-cleaned StrictMode instance.
    renderer.forceContextLoss();
    canvas.remove();
  }
  function fail(): void { dispose(); notify('fallback'); }
  function safeRender(): void {
    if (dead || document.hidden) return;
    try { renderer.render(scene, camera); } catch { fail(); }
  }
  function resourceFor(die: VisualDie): { key: string; resource: Resource } {
    const standard = (STANDARD_SIDES as readonly number[]).includes(die.modelSides);
    const key = `${die.modelSides}:${die.labels?.join(',') ?? ''}:${standard ? '' : die.faceValue}`;
    let resource = resources.get(key);
    if (!resource) {
      const model = createDiceModel(die.modelSides, { value: die.faceValue, labels: die.labels });
      let atlas: CanvasTexture;
      try { atlas = createLabelAtlas(model, theme); } catch (error) { model.geometry.dispose(); throw error; }
      resource = {
        model, atlas, standard,
        kept: new MeshPhysicalMaterial({ map: atlas, roughness: 0.3, metalness: 0.08, clearcoat: 0.55, clearcoatRoughness: 0.19 }),
        discarded: new MeshPhysicalMaterial({ map: atlas, color: 0x777777, roughness: 0.7, clearcoat: 0.12 }),
      };
      resources.set(key, resource);
    }
    return { key, resource };
  }
  function updateLayout(): void {
    const count = moving.length;
    const columns = Math.min(width < 480 ? 4 : 7, Math.max(1, Math.ceil(Math.sqrt(count || 1) * (width < 480 ? 0.85 : 1.4))));
    const rows = Math.ceil(count / columns) || 1;
    moving.forEach((die, i) => {
      const inRow = Math.min(columns, count - Math.floor(i / columns) * columns);
      die.end.x = (i % columns - (inRow - 1) / 2) * DIE_PITCH;
      die.end.z = (Math.floor(i / columns) - (rows - 1) / 2) * DIE_PITCH;
    });
    const floorWidth = Math.max(4, columns * DIE_PITCH + 1.2);
    const floorDepth = Math.max(3.8, rows * DIE_PITCH + 1.2);
    floor?.scale.set(floorWidth, 1, floorDepth);
    const aspect = width / height;
    const halfHeight = Math.max(2.8, floorDepth * 0.48 + 1.3, floorWidth / (aspect * 2) + 1.3);
    camera.left = -halfHeight * aspect; camera.right = halfHeight * aspect;
    camera.top = halfHeight; camera.bottom = -halfHeight; camera.updateProjectionMatrix();
  }
  function display(receipt: RollReceipt, animate: boolean): void {
    for (const die of moving) scene.remove(die.mesh);
    moving = []; shown = receipt;
    const used = new Set<string>();
    for (const die of buildVisualDice(receipt).dice) {
      const { key, resource } = resourceFor(die); used.add(key);
      const mesh = new Mesh(resource.model.geometry, die.kept ? resource.kept : resource.discarded);
      mesh.scale.setScalar(DIE_SCALE);
      mesh.castShadow = true;
      mesh.name = `d${die.sides}:${die.value}${die.part ? `:${die.part}` : ''}`;
      const target = finalOrientation(resource.model, die.faceValue);
      mesh.userData = { isDie: true, receiptId: receipt.id, sides: die.sides, value: die.value, faceValue: die.faceValue, part: die.part, kept: die.kept, sign: die.sign, termIndex: die.termIndex };
      const position = resource.model.geometry.getAttribute('position');
      let lowest = 0;
      for (let i = 0; i < position.count; i++) lowest = Math.min(lowest, new Vector3().fromBufferAttribute(position, i).multiplyScalar(DIE_SCALE).applyQuaternion(target).y);
      moving.push({ mesh, target, end: new Vector3(0, -lowest + 0.02, 0) }); scene.add(mesh);
    }
    // Standard meshes/atlases are reusable; custom numbered tokens are bounded
    // to the currently visible batch instead of accumulating 1000 label assets.
    for (const [key, resource] of resources) if (!resource.standard && !used.has(key)) { release(resource); resources.delete(key); }
    updateLayout();
    moving.forEach((die, index) => {
      const pose = sampleTrajectory(animate ? 0 : ANIMATION_MS, index, die.end, die.target);
      die.mesh.position.copy(pose.position); die.mesh.quaternion.copy(pose.rotation);
    });
    safeRender();
  }
  function schedule(): void { if (!dead && enabled && active && !document.hidden && raf === null) raf = requestAnimationFrame(tick); }
  function start(receipt: RollReceipt): void {
    active = { receipt, started: performance.now() };
    display(receipt, true);
    if (dead) return;
    if (!moving.length) { active = null; notify('settled'); return; }
    notify('rolling'); schedule();
  }
  function settleLatest(): void {
    stop(); active = null; queue.clear();
    if (latest) display(latest, false);
    if (!dead) notify(enabled ? latest ? 'settled' : 'idle' : 'disabled');
  }
  function tick(now: number): void {
    raf = null;
    if (dead || !enabled || document.hidden || !active) return;
    try {
      const elapsed = now - active.started;
      moving.forEach((die, index) => {
        const pose = sampleTrajectory(elapsed, index, die.end, die.target);
        die.mesh.position.copy(pose.position); die.mesh.quaternion.copy(pose.rotation);
      });
      safeRender();
      if (dead) return;
      if (elapsed >= ANIMATION_MS) {
        active = null;
        const next = queue.shift(now);
        if (next) start(next);
        else { if (latest && latest.id !== shown?.id) display(latest, false); if (!dead) notify('settled'); }
      } else schedule();
    } catch { fail(); }
  }
  function visibility(): void {
    if (document.hidden) stop();
    else {
      try {
        // Do not replay an old tumble after switching tabs for minutes.
        if (active && performance.now() - active.started >= ANIMATION_MS) settleLatest();
        else if (active) schedule();
        else safeRender();
      } catch { fail(); }
    }
  }
  function resize(): void {
    if (dead) return;
    try {
      const bounds = host.getBoundingClientRect();
      width = Math.max(1, bounds.width || host.clientWidth || 640);
      height = Math.max(1, bounds.height || host.clientHeight || 260);
      renderer.setSize(width, height, false); updateLayout();
      if (!active) { moving.forEach(die => die.mesh.position.copy(die.end)); safeRender(); }
    } catch { fail(); }
  }
  function contextLost(event: Event): void { event.preventDefault(); fail(); }
  function makeFloor(): void {
    if (floor) { scene.remove(floor); floor.geometry.dispose(); (floor.material as MeshPhysicalMaterial).dispose(); }
    const segments = theme === 'arcane' ? 6 : theme === 'frost' ? 8 : 48;
    const geometry = theme === 'obsidian'
      ? new BoxGeometry(1, 0.22, 1)
      : new CylinderGeometry(0.65, 0.67, 0.22, segments);
    floor = new Mesh(geometry, new MeshPhysicalMaterial({ color: PALETTES[theme].tray, roughness: 0.95 }));
    floor.receiveShadow = true;
    floor.position.y = -0.12; scene.add(floor); scene.background = new Color(PALETTES[theme].background);
  }
  try {
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    renderer.outputColorSpace = SRGBColorSpace;
    renderer.shadowMap.enabled = true;
    renderer.debug.onShaderError = () => { throw new Error('Dice shader unavailable'); };
    scene.add(new HemisphereLight(0xfff4dc, 0x333645, 2.2));
    const light = new DirectionalLight(0xffffff, 2.5); light.position.set(-3, 9, 6);
    light.castShadow = true; light.shadow.mapSize.set(512, 512); scene.add(light);
    makeFloor(); host.appendChild(canvas);
    canvas.addEventListener('webglcontextlost', contextLost);
    document.addEventListener('visibilitychange', visibility);
    if (typeof ResizeObserver !== 'undefined') { observer = new ResizeObserver(resize); observer.observe(host); }
    else window.addEventListener('resize', resize);
    resize();
  } catch (error) { dispose(); throw error; }
  return {
    play(receipt) {
      if (dead) return;
      latest = receipt;
      try {
        if (!enabled || document.hidden) { settleLatest(); return; }
        if (active) { queue.push(receipt, performance.now()); notify('rolling'); }
        else start(receipt);
      } catch { fail(); }
    },
    settle(receipt) {
      if (dead) return;
      latest = receipt;
      try { settleLatest(); } catch { fail(); }
    },
    setTheme(next) {
      if (dead || next === theme) return;
      try { theme = next; stop(); active = null; queue.clear(); clearResources(); makeFloor(); settleLatest(); }
      catch { fail(); }
    },
    setEnabled(next) {
      if (dead || next === enabled) return;
      enabled = next;
      try { if (!enabled) settleLatest(); else notify(latest ? 'settled' : 'idle'); }
      catch { fail(); }
    },
    dispose,
  };
}
