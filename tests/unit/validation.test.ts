import { describe, expect, it } from 'vitest';
import { validateDisplayName, validateRoomTitle, validateNote, validateCharacter, validatePreset } from '../../src/shared/validation';
import type { CharacterInput } from '../../src/shared/contracts';

const sheet: CharacterInput = { name: 'Mira', ancestry: 'Elf', className: 'Rogue', level: 3, hp: 19, maxHp: 23, ac: 15, speed: 30, modifiers: { dexterity: 3, stealth: 5 } };

describe('preset validation', () => {
  const validStep = { name: 'Check', expression: 'd20', mode: 'normal' };
  it.each([null, undefined, 2, [], {}, { name: 'Action' }, { steps: [validStep] }, { name: 'Action', steps: [] }, { name: 'Action', steps: [validStep, validStep, validStep] }, { name: 'Action', steps: 'd20' }, { name: 'Action', steps: new Array(1) }, { name: 'Action', steps: [null] }])('rejects invalid preset shape', (input) => {
    expect(() => validatePreset(input)).toThrowError(expect.objectContaining({ statusCode: 400, code: 'VALIDATION_ERROR' }));
  });
  it.each(['id', 'version', 'ownerId'])('rejects preset metadata field %s', (field) => {
    expect(() => validatePreset({ name: 'Action', steps: [validStep], [field]: 'forged' })).toThrowError(expect.objectContaining({ statusCode: 400, code: 'VALIDATION_ERROR' }));
  });
  it.each(['name', 'expression', 'mode'])('requires explicit step field %s', (field) => {
    const step: Record<string, unknown> = { ...validStep };
    delete step[field];
    expect(() => validatePreset({ name: 'Action', steps: [step] })).toThrowError(expect.objectContaining({ statusCode: 400, code: 'VALIDATION_ERROR' }));
  });
  it.each([null, 'super', 'ADVANTAGE', ''])('rejects unsupported step mode %j', (mode) => {
    expect(() => validatePreset({ name: 'Action', steps: [{ ...validStep, mode }] })).toThrowError(expect.objectContaining({ statusCode: 400, code: 'VALIDATION_ERROR' }));
  });
  it.each(['d', '101d6', 'd20+1000001', '2*d6', 'just text', '42'])('rejects invalid base expression %s', (expression) => {
    expect(() => validatePreset({ name: 'Action', steps: [{ ...validStep, expression }] })).toThrowError(expect.objectContaining({ statusCode: 400, code: 'VALIDATION_ERROR' }));
  });
  it.each(['2d20', '-d20', 'd6', 'd20+d6'])('rejects advantage for incompatible base expression %s', (expression) => {
    expect(() => validatePreset({ name: 'Action', steps: [{ ...validStep, expression, mode: 'advantage' }] })).toThrowError(expect.objectContaining({ statusCode: 400, code: 'VALIDATION_ERROR' }));
  });
  it.each(['__proto__', 'constructor', 'prototype', '', ' '])('rejects unsafe modifier reference %s', (modifierKey) => {
    expect(() => validatePreset({ name: 'Action', steps: [{ ...validStep, modifierKey }] })).toThrowError(expect.objectContaining({ statusCode: 400, code: 'VALIDATION_ERROR' }));
  });
  it.each([-1000001, 1000001, 0.5, NaN, Infinity, '3', null])('rejects invalid flat bonus %s', (bonus) => {
    expect(() => validatePreset({ name: 'Action', steps: [{ ...validStep, bonus }] })).toThrowError(expect.objectContaining({ statusCode: 400, code: 'VALIDATION_ERROR' }));
  });
  it('accepts inclusive flat bonus boundaries', () => {
    for (const bonus of [-1000000, 1000000]) expect(validatePreset({ name: 'Action', steps: [{ ...validStep, bonus }] }).steps[0].bonus).toBe(bonus);
  });
  it('rejects unexpected step fields', () => {
    expect(() => validatePreset({ name: 'Action', steps: [{ ...validStep, total: 20 }] })).toThrowError(expect.objectContaining({ statusCode: 400, code: 'VALIDATION_ERROR' }));
  });
  it('copies a named one-step preset without adding optional defaults', () => {
    const step = Object.freeze({ name: ' Check ', expression: ' d20 + 2 ', mode: 'normal' });
    const input = Object.freeze({ name: ' Stealth ', steps: Object.freeze([step]) });
    expect(validatePreset(input)).toEqual({ name: 'Stealth', steps: [{ name: 'Check', expression: ' d20 + 2 ', mode: 'normal' }] });
    expect(validatePreset(input).steps[0]).not.toBe(step);
  });
  it('accepts explicitly separate attack and damage steps', () => {
    const input = { name: 'Rapier', steps: [
      { name: 'Attack', expression: 'd20', modifierKey: 'dexterity', bonus: 1, mode: 'advantage' },
      { name: 'Damage', expression: '1d8', modifierKey: 'dexterity', mode: 'normal' },
    ] };
    expect(validatePreset(input)).toEqual(input);
  });
});

describe('character validation', () => {
  it('rejects hidden unsafe modifier keys instead of silently dropping them', () => {
    const modifiers = Object.defineProperty({}, '__proto__', { value: 1 });
    expect(() => validateCharacter({ ...sheet, modifiers })).toThrowError(expect.objectContaining({ statusCode: 400, code: 'VALIDATION_ERROR' }));
  });
  it('rejects hidden unexpected character fields', () => {
    const input = Object.defineProperty({ ...sheet }, 'ownerId', { value: 'forged' });
    expect(() => validateCharacter(input)).toThrowError(expect.objectContaining({ statusCode: 400, code: 'VALIDATION_ERROR' }));
  });
  it('rejects symbol modifier keys', () => {
    expect(() => validateCharacter({ ...sheet, modifiers: { [Symbol('dexterity')]: 3 } })).toThrowError(expect.objectContaining({ statusCode: 400, code: 'VALIDATION_ERROR' }));
  });
  it('rejects accessor modifier fields without invoking them', () => {
    let calls = 0;
    const modifiers = Object.defineProperty({}, 'dexterity', { enumerable: true, get() { calls++; return 3; } });
    expect(() => validateCharacter({ ...sheet, modifiers })).toThrowError(expect.objectContaining({ statusCode: 400, code: 'VALIDATION_ERROR' }));
    expect(calls).toBe(0);
  });
  it.each([null, undefined, [], 3, {}])('rejects incomplete or non-object character input', (input) => {
    expect(() => validateCharacter(input)).toThrowError(expect.objectContaining({ statusCode: 400, code: 'VALIDATION_ERROR' }));
  });
  it.each(Object.keys(sheet))('requires explicit character field %s', (field) => {
    const input: Record<string, unknown> = { ...sheet };
    delete input[field];
    expect(() => validateCharacter(input)).toThrowError(expect.objectContaining({ statusCode: 400, code: 'VALIDATION_ERROR' }));
  });
  describe.each([['level', 1, 100], ['hp', 0, 1000000], ['maxHp', 0, 1000000], ['ac', 0, 100], ['speed', 0, 10000]] as const)('%s', (field, min, max) => {
    it.each([min - 1, max + 1, 1.5, NaN, Infinity, -Infinity, '3', null])('rejects invalid numeric value %s', (value) => {
      expect(() => validateCharacter({ ...sheet, [field]: value })).toThrowError(expect.objectContaining({ statusCode: 400, code: 'VALIDATION_ERROR' }));
    });
    it('accepts inclusive bounds', () => {
      expect(validateCharacter({ ...sheet, [field]: min })[field]).toBe(min);
      expect(validateCharacter({ ...sheet, [field]: max })[field]).toBe(max);
    });
  });
  it.each(['id', 'ownerId', 'version', 'presets', 'role'])('rejects unexpected field %s', (field) => {
    expect(() => validateCharacter({ ...sheet, [field]: 'forged' })).toThrowError(expect.objectContaining({ statusCode: 400, code: 'VALIDATION_ERROR' }));
  });
  it.each([undefined, null, 3, 'dexterity', []])('requires an explicit modifier map', (modifiers) => {
    expect(() => validateCharacter({ ...sheet, modifiers })).toThrowError(expect.objectContaining({ statusCode: 400, code: 'VALIDATION_ERROR' }));
  });
  it.each([-1001, 1001, 0.5, NaN, Infinity, '5', null])('rejects invalid modifier value %s', (value) => {
    expect(() => validateCharacter({ ...sheet, modifiers: { dexterity: value } })).toThrowError(expect.objectContaining({ statusCode: 400, code: 'VALIDATION_ERROR' }));
  });
  it.each(['__proto__', 'constructor', 'prototype', '', ' ', '<script>', 'x'.repeat(81)])('rejects unsafe modifier key %s', (key) => {
    const modifiers = JSON.parse(JSON.stringify({ [key]: 1 }));
    expect(() => validateCharacter({ ...sheet, modifiers })).toThrowError(expect.objectContaining({ statusCode: 400, code: 'VALIDATION_ERROR' }));
  });
  it('rejects inherited modifier fields', () => {
    expect(() => validateCharacter({ ...sheet, modifiers: Object.create({ dexterity: 3 }) })).toThrowError(expect.objectContaining({ statusCode: 400, code: 'VALIDATION_ERROR' }));
  });
  it('accepts own null-prototype maps and exact modifier boundaries', () => {
    const modifiers = Object.assign(Object.create(null), { 'wis.save': -1000, stealth: 1000 });
    expect(validateCharacter({ ...sheet, modifiers }).modifiers).toEqual({ 'wis.save': -1000, stealth: 1000 });
  });
  it('copies a complete manual sheet without mutating the input or inferring rules', () => {
    const input = { ...sheet, name: ' Mira ', ancestry: '', className: '', hp: 30, modifiers: { ...sheet.modifiers } };
    Object.freeze(input.modifiers);
    Object.freeze(input);
    const result = validateCharacter(input);
    expect(result).toEqual({ ...input, name: 'Mira' });
    expect(result).not.toBe(input);
    expect(result.modifiers).not.toBe(input.modifiers);
    expect(input.name).toBe(' Mira ');
  });
});

describe('text validation', () => {
  it.each([null, undefined, 7, {}, [], '', '   ', 'x'.repeat(81), '<script>', 'bad\nname', 'bad\u0000name'])('rejects invalid display names %j', (input) => {
    expect(() => validateDisplayName(input)).toThrowError(expect.objectContaining({ statusCode: 400, code: 'VALIDATION_ERROR' }));
  });
  it.each([null, 7, '', '   ', 'x'.repeat(81), '<room>', 'bad\troom'])('rejects invalid room titles %j', (input) => {
    expect(() => validateRoomTitle(input)).toThrowError(expect.objectContaining({ statusCode: 400, code: 'VALIDATION_ERROR' }));
  });
  it.each([null, 7, {}, 'x'.repeat(10001)])('rejects invalid or oversized notes', (input) => {
    expect(() => validateNote(input)).toThrowError(expect.objectContaining({ statusCode: 400, code: 'VALIDATION_ERROR' }));
  });
  it('accepts the inclusive string length limits', () => {
    expect(validateDisplayName('x'.repeat(80))).toHaveLength(80);
    expect(validateRoomTitle('x'.repeat(80))).toHaveLength(80);
    expect(validateNote('x'.repeat(10000))).toHaveLength(10000);
  });
  it('trims display names without losing Unicode', () => {
    expect(validateDisplayName('  Éowyn 雪  ')).toBe('Éowyn 雪');
  });
  it('trims room titles', () => {
    expect(validateRoomTitle('  Friday game  ')).toBe('Friday game');
  });
  it('preserves private note whitespace and plain text literally', () => {
    const note = '  <b>Not HTML</b>\n\tNext clue\n';
    expect(validateNote(note)).toBe(note);
    expect(validateNote('')).toBe('');
  });
});
