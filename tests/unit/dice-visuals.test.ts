import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { createDiceModel, STANDARD_SIDES } from '../../src/client/dice/models';
import { finalOrientation, CAMERA_DIRECTION, CAMERA_UP } from '../../src/client/dice/orientations';
import { buildVisualDice, percentilePair, percentileValue, sampleTrajectory, ANIMATION_MS, AnimationQueue } from '../../src/client/dice/animation';
import type { RollReceipt } from '../../src/shared/contracts';

const receipt = (dice: RollReceipt['dice']): RollReceipt => ({ id: 'roll', roomId: 'room', sequence: 1, authorId: 'a', authorName: 'A', label: 'Test', visibility: 'public', createdAt: '', originalExpression: 'd20', expression: '1d20', mode: 'normal', dice, flatModifier: 0, total: 1 });

describe('numbered mesh mapping', () => {
  it.each([4, 6, 8, 10, 12, 20])('maps every d%i label to its actual outward geometry and readable final quaternion', sides => {
    expect(STANDARD_SIDES).toContain(sides);
    const model = createDiceModel(sides);
    expect(model.faces).toHaveLength(sides);
    expect(model.faces.map(face => face.value).sort((a, b) => a - b)).toEqual(Array.from({ length: sides }, (_, i) => i + 1));
    const positions = model.geometry.getAttribute('position');
    const normals = model.geometry.getAttribute('normal');
    const uvs = model.geometry.getAttribute('uv');
    expect(model.geometry.groups).toHaveLength(0);
    expect(model.faces.flatMap(face => face.triangles).sort((a, b) => a - b)).toEqual(Array.from({ length: positions.count / 3 }, (_, i) => i));
    if (sides === 10) expect(model.faces.every(face => face.triangles.length === 2)).toBe(true);
    if (sides !== 4) for (const face of model.faces) {
      const opposite = model.faces.find(other => other.normal.dot(face.normal) < -0.99999)!;
      expect(face.value + opposite.value).toBe(sides + 1);
    }
    for (const face of model.faces) {
      expect(face.label).toBe(String(face.value));
      expect(face.normal.length()).toBeCloseTo(1);
      for (const triangle of face.triangles) {
        const a = new Vector3().fromBufferAttribute(positions, triangle * 3);
        const b = new Vector3().fromBufferAttribute(positions, triangle * 3 + 1);
        const c = new Vector3().fromBufferAttribute(positions, triangle * 3 + 2);
        const actual = b.sub(a).cross(c.sub(a)).normalize();
        expect(actual.dot(face.normal)).toBeCloseTo(1, 5);
        expect(a.dot(actual)).toBeGreaterThan(0);
        expect(new Vector3().fromBufferAttribute(normals, triangle * 3).dot(face.normal)).toBeCloseTo(1, 5);
        for (let corner = 0; corner < 3; corner++) {
          const u = uvs.getX(triangle * 3 + corner);
          expect(u).toBeGreaterThanOrEqual(face.atlasIndex / model.atlasCells - 0.00001);
          expect(u).toBeLessThanOrEqual((face.atlasIndex + 1) / model.atlasCells + 0.00001);
        }
      }
      const q = finalOrientation(model, face.value);
      expect(face.normal.clone().applyQuaternion(q).dot(CAMERA_DIRECTION)).toBeCloseTo(1, 6);
      expect(face.up.clone().applyQuaternion(q).dot(CAMERA_UP)).toBeCloseTo(1, 6);
    }
    model.geometry.dispose();
  });
});

it('uses an explicit truthful d4 convention and custom-side tokens, not invented standard faces', () => {
  const d4 = createDiceModel(4);
  expect(d4.convention).toMatch(/camera-facing.*not.*vertex/i);
  d4.geometry.dispose();
  for (const sides of [2, 3, 7, 17, 100, 1000]) {
    const model = createDiceModel(sides, { value: sides });
    expect(model.kind).toBe('token');
    expect(model.faces).toHaveLength(1);
    expect(model.faces[0].label).toBe(`${sides}\nd${sides}`);
    expect(model.faces[0].normal.clone().applyQuaternion(finalOrientation(model, sides)).dot(CAMERA_DIRECTION)).toBeCloseTo(1);
    model.geometry.dispose();
  }
  expect(() => createDiceModel(1)).toThrow(RangeError);
  expect(() => finalOrientation(createDiceModel(6), 7)).toThrow(RangeError);
});

it('maps every percentile value onto actual tens/ones numbered d10 faces, including 00+0 = 100', () => {
  for (let value = 1; value <= 100; value++) {
    const pair = percentilePair(value);
    expect(percentileValue(pair.tens, pair.ones)).toBe(value);
    const plan = buildVisualDice(receipt([{ sides: 100, value, kept: true, sign: 1, termIndex: 0 }]));
    expect(plan.dice).toHaveLength(2);
    for (const die of plan.dice) {
      const model = createDiceModel(die.modelSides, { labels: die.labels });
      const face = model.faces.find(face => face.value === die.faceValue)!;
      expect(face.label).toBe(die.part === 'tens' ? pair.tens : pair.ones);
      expect(face.normal.clone().applyQuaternion(finalOrientation(model, die.faceValue)).dot(CAMERA_DIRECTION)).toBeCloseTo(1);
      model.geometry.dispose();
    }
  }
  expect(percentilePair(100)).toEqual({ tens: '00', ones: '0' });
  expect(percentilePair(10)).toEqual({ tens: '10', ones: '0' });
  expect(() => percentilePair(0)).toThrow(RangeError);
});

it('preserves sign, retention and term metadata without changing server values', () => {
  const accepted = receipt([
    { sides: 20, value: 19, kept: true, sign: 1, termIndex: 0 },
    { sides: 20, value: 3, kept: false, sign: 1, termIndex: 0 },
    { sides: 6, value: 4, kept: true, sign: -1, termIndex: 1 },
  ]);
  const before = JSON.stringify(accepted);
  const plan = buildVisualDice(accepted);
  expect(plan.dice.map(die => [die.value, die.faceValue, die.kept, die.sign, die.termIndex])).toEqual([[19, 19, true, 1, 0], [3, 3, false, 1, 0], [4, 4, true, -1, 1]]);
  expect(JSON.stringify(accepted)).toBe(before);
});

it('caps physical dice at 20 and does not split a percentile pair at the boundary', () => {
  const dice = Array.from({ length: 19 }, () => ({ sides: 6, value: 2, kept: true, sign: 1 as const, termIndex: 0 }));
  const plan = buildVisualDice(receipt([...dice, { ...dice[0], sides: 100, value: 100 }, dice[0]]));
  expect(plan.dice).toHaveLength(20);
  expect(plan.extraDice).toBe(1);
  expect(plan.dice.some(die => die.part)).toBe(false);
  const hundreds = buildVisualDice(receipt(Array.from({ length: 100 }, () => dice[0])));
  expect(hundreds.dice).toHaveLength(20);
  expect(hundreds.extraDice).toBe(80);
});

it('cosmetic trajectories converge exactly to the authoritative orientation in 1.5 seconds', () => {
  const model = createDiceModel(20);
  const target = finalOrientation(model, 20);
  const end = new Vector3(2, 1, -1);
  const start = sampleTrajectory(0, 3, end, target);
  const moving = sampleTrajectory(ANIMATION_MS / 2, 3, end, target);
  const settled = sampleTrajectory(ANIMATION_MS, 3, end, target);
  expect(start.position.distanceTo(end)).toBeGreaterThan(1);
  expect(moving.rotation.angleTo(target)).toBeGreaterThan(0.1);
  expect(settled.position.toArray()).toEqual(end.toArray());
  expect(settled.rotation.angleTo(target)).toBeLessThan(0.000001);
  expect(sampleTrajectory(ANIMATION_MS * 5, 3, end, target).position.toArray()).toEqual(end.toArray());
  model.geometry.dispose();
});

it('bounds pending cosmetics to two, discards excess and stale items without touching receipts', () => {
  const queue = new AnimationQueue<string>();
  expect(queue.push('one', 0)).toBe(true);
  expect(queue.push('two', 0)).toBe(true);
  expect(queue.push('three', 0)).toBe(false);
  expect(queue.size).toBe(2);
  expect(queue.shift(1)).toBe('one');
  expect(queue.shift(10000)).toBeUndefined();
  expect(queue.size).toBe(0);
});
