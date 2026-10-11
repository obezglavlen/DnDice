import type { CharacterInput, PresetInput, PresetStep } from './contracts.js';
import { parseExpression, validateExpressionMode } from './dice.js';

export function validatePreset(input: unknown): PresetInput {
  const value = record(input, 'Preset');
  onlyKeys(value, ['name', 'steps'], 'Preset');
  if (!Array.isArray(value.steps) || value.steps.length < 1 || value.steps.length > 2) {
    throw new ValidationError('Preset must contain one or two steps');
  }
  const steps = Array.from(value.steps, (input): PresetStep => {
    const step = record(input, 'Preset step');
    onlyKeys(step, ['name', 'expression', 'modifierKey', 'bonus', 'mode'], 'Preset step');
    const parsed = parseExpression(step.expression as string);
    const result: PresetStep = { name: shortText(step.name, 'Step name'), expression: parsed.originalExpression, mode: validateExpressionMode(parsed, step.mode) };
    if (Object.hasOwn(step, 'modifierKey')) result.modifierKey = modifierKey(step.modifierKey);
    if (Object.hasOwn(step, 'bonus')) result.bonus = integer(step.bonus, -1000000, 1000000, 'Flat bonus');
    return result;
  });
  return { name: shortText(value.name, 'Preset name'), steps };
}

function record(input: unknown, label: string): Record<string, unknown> {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) throw new ValidationError(`${label} must be an object`);
  const prototype = Object.getPrototypeOf(input);
  if (prototype !== Object.prototype && prototype !== null) throw new ValidationError(`${label} must contain own fields only`);
  for (const key of Reflect.ownKeys(input)) {
    const descriptor = Object.getOwnPropertyDescriptor(input, key)!;
    if (typeof key !== 'string' || !descriptor.enumerable || !('value' in descriptor)) {
      throw new ValidationError(`${label} must contain enumerable own data fields only`);
    }
  }
  return input as Record<string, unknown>;
}

function onlyKeys(input: Record<string, unknown>, allowed: readonly string[], label: string): void {
  if (Object.keys(input).some((key) => !allowed.includes(key))) throw new ValidationError(`${label} contains an unexpected field`);
}

function integer(input: unknown, min: number, max: number, label: string): number {
  if (typeof input !== 'number' || !Number.isSafeInteger(input) || input < min || input > max) {
    throw new ValidationError(`${label} must be an integer between ${min} and ${max}`);
  }
  return input;
}

function modifierKey(input: unknown): string {
  if (typeof input !== 'string' || !input.trim() || input !== input.trim() || input.length > 80 || hasUnsafeLabelCharacters(input) || ['__proto__', 'constructor', 'prototype'].includes(input)) {
    throw new ValidationError('Modifier key must be a safe, non-empty field name of at most 80 characters');
  }
  return input;
}

export function validateCharacter(input: unknown): CharacterInput {
  const value = record(input, 'Character');
  onlyKeys(value, ['name', 'ancestry', 'className', 'level', 'hp', 'maxHp', 'ac', 'speed', 'modifiers'], 'Character');
  const sourceModifiers = record(value.modifiers, 'Modifiers');
  const modifiers = Object.fromEntries(Object.entries(sourceModifiers).map(([key, value]) => [modifierKey(key), integer(value, -1000, 1000, `Modifier ${key}`)]));
  return {
    name: shortText(value.name, 'Character name'),
    ancestry: shortText(value.ancestry, 'Ancestry', true),
    className: shortText(value.className, 'Class', true),
    level: integer(value.level, 1, 100, 'Level'),
    hp: integer(value.hp, 0, 1000000, 'HP'),
    maxHp: integer(value.maxHp, 0, 1000000, 'Maximum HP'),
    ac: integer(value.ac, 0, 100, 'Armor class'),
    speed: integer(value.speed, 0, 10000, 'Speed'),
    modifiers,
  };
}

export class ValidationError extends Error {
  readonly statusCode = 400;
  readonly code = 'VALIDATION_ERROR';

  constructor(message: string) {
    super(message);
    this.name = 'ValidationError';
  }
}

function hasUnsafeLabelCharacters(value: string): boolean {
  return [...value].some((character) => {
    const code = character.charCodeAt(0);
    return code < 32 || code === 127 || character === '<' || character === '>';
  });
}

function shortText(input: unknown, label: string, allowEmpty = false): string {
  if (typeof input !== 'string' || input.length > 80 || hasUnsafeLabelCharacters(input)) {
    throw new ValidationError(`${label} must be plain text of at most 80 characters`);
  }
  const value = input.trim();
  if (!allowEmpty && !value) throw new ValidationError(`${label} is required`);
  return value;
}

export function validateDisplayName(input: unknown): string {
  return shortText(input, 'Display name');
}

export function validateRoomTitle(input: unknown): string {
  return shortText(input, 'Room title');
}

export function validateNote(input: unknown): string {
  if (typeof input !== 'string' || input.length > 10000) {
    throw new ValidationError('Note must be text of at most 10000 characters');
  }
  return input;
}
