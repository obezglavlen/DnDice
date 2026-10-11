import { Euler, Quaternion, Vector3 } from 'three';
import type { DiceValue, RollReceipt } from '../../shared/contracts';

export const ANIMATION_MS = 1500;
export const MAX_VISUAL_DICE = 20;
export const MAX_QUEUE_AGE_MS = 3500;
export interface VisualDie extends DiceValue {
  dieIndex: number;
  modelSides: number;
  faceValue: number;
  labels?: readonly string[];
  part?: 'tens' | 'ones';
}
const TENS_LABELS = Array.from({ length: 10 }, (_, i) => String(i * 10).padStart(2, '0'));
const ONES_LABELS = Array.from({ length: 10 }, (_, i) => String(i));

export function percentilePair(value: number): { tens: string; ones: string } {
  if (!Number.isInteger(value) || value < 1 || value > 100) throw new RangeError('Percentile value must be 1..100');
  const face = value % 100;
  return { tens: String(Math.floor(face / 10) * 10).padStart(2, '0'), ones: String(face % 10) };
}
export function percentileValue(tens: string, ones: string): number {
  if (!/^[0-9]0$/.test(tens) || !/^[0-9]$/.test(ones)) throw new RangeError('Invalid percentile faces');
  return Number(tens) + Number(ones) || 100;
}

export function buildVisualDice(receipt: RollReceipt): { dice: VisualDie[]; extraDice: number } {
  const dice: VisualDie[] = [];
  let represented = 0;
  receipt.dice.forEach((die, dieIndex) => {
    const count = die.sides === 100 ? 2 : 1;
    if (dice.length + count > MAX_VISUAL_DICE) return;
    if (die.sides === 100) {
      const pair = percentilePair(die.value);
      dice.push({ ...die, dieIndex, modelSides: 10, faceValue: Number(pair.tens) / 10 + 1, labels: TENS_LABELS, part: 'tens' });
      dice.push({ ...die, dieIndex, modelSides: 10, faceValue: Number(pair.ones) + 1, labels: ONES_LABELS, part: 'ones' });
    } else dice.push({ ...die, dieIndex, modelSides: die.sides, faceValue: die.value });
    represented++;
  });
  return { dice, extraDice: receipt.dice.length - represented };
}

// Cosmetic only: inputs are accepted server faces, never a random outcome.
export function sampleTrajectory(elapsedMs: number, index: number, end: Vector3, target: Quaternion): { position: Vector3; rotation: Quaternion } {
  const t = Math.max(0, Math.min(1, elapsedMs / ANIMATION_MS));
  if (t === 1) return { position: end.clone(), rotation: target.clone() };
  const remaining = (1 - t) ** 3;
  const position = end.clone();
  position.x += Math.sin(index * 1.7 + 0.4) * 3.5 * remaining;
  position.z += Math.cos(index * 1.3) * 2 * remaining;
  position.y += 2.2 * remaining + Math.abs(Math.sin(t * Math.PI * 3)) * (1 - t) * 1.3;
  const spin = new Quaternion().setFromEuler(new Euler((10 + index * 0.3) * remaining, (13 + index * 0.2) * remaining, (8 + index * 0.1) * remaining));
  return { position, rotation: target.clone().multiply(spin) };
}

export class AnimationQueue<T> {
  private items: { value: T; at: number }[] = [];
  get size(): number { return this.items.length; }
  push(value: T, at: number): boolean {
    this.items = this.items.filter(item => at - item.at <= MAX_QUEUE_AGE_MS);
    if (this.items.length >= 2) return false;
    this.items.push({ value, at });
    return true;
  }
  shift(now: number): T | undefined {
    while (this.items.length) {
      const item = this.items.shift()!;
      if (now - item.at <= MAX_QUEUE_AGE_MS) return item.value;
    }
    return undefined;
  }
  clear(): void { this.items = []; }
}
