import { describe, expect, it } from 'vitest';
import { resolvePreset } from '../../src/shared/presets';
import type { Character } from '../../src/shared/contracts';

const character: Character = {
  id: 'character', ownerId: 'guest', version: 1,
  name: 'Mira', ancestry: 'Elf', className: 'Rogue', level: 3, hp: 19, maxHp: 23, ac: 15, speed: 30,
  modifiers: { dexterity: 3, stealth: 5 },
  presets: [{ id: 'luck', version: 1, name: 'Luck', steps: [{ name: 'Check', expression: ' D20 + 2 ', mode: 'normal' }] }],
};

const linked: Character = { ...character, presets: [{ id: 'rapier', version: 1, name: 'Rapier', steps: [
  { name: 'Attack', expression: 'd20+2', modifierKey: 'dexterity', bonus: 1, mode: 'advantage' },
  { name: 'Damage', expression: 'd8', modifierKey: 'dexterity', mode: 'normal' },
] }] };

describe('resolvePreset', () => {
  it('rejects unknown presets with a useful validation error', () => {
    expect(() => resolvePreset(character, 'missing')).toThrowError(expect.objectContaining({ statusCode: 400, code: 'VALIDATION_ERROR' }));
  });
  it.each([-1, 2, 0.5, NaN, Infinity])('rejects invalid step index %s', (stepIndex) => {
    expect(() => resolvePreset(linked, 'rapier', stepIndex)).toThrowError(expect.objectContaining({ statusCode: 400, code: 'VALIDATION_ERROR' }));
  });
  it('disables a deleted modifier reference with its field name in the error', () => {
    const input = { ...linked, modifiers: {} };
    expect(() => resolvePreset(input, 'rapier')).toThrowError(/dexterity/);
    expect(() => resolvePreset(input, 'rapier')).toThrowError(expect.objectContaining({ statusCode: 400, code: 'VALIDATION_ERROR' }));
  });
  it('never resolves an inherited modifier field', () => {
    const input = { ...linked, modifiers: Object.create({ dexterity: 3 }) };
    expect(() => resolvePreset(input, 'rapier')).toThrowError(expect.objectContaining({ statusCode: 400, code: 'VALIDATION_ERROR' }));
  });
  it.each([-1001, 1001, 0.5, NaN, Infinity, '3'])('rejects invalid saved modifier %s', (value) => {
    const input = { ...linked, modifiers: { dexterity: value } } as Character;
    expect(() => resolvePreset(input, 'rapier')).toThrowError(expect.objectContaining({ statusCode: 400, code: 'VALIDATION_ERROR' }));
  });
  it.each(['super', '', null])('rejects unsupported mode override %j', (mode) => {
    expect(() => resolvePreset(linked, 'rapier', 0, mode as 'normal')).toThrowError(expect.objectContaining({ statusCode: 400, code: 'VALIDATION_ERROR' }));
  });
  it('rejects advantage override on the damage step', () => {
    expect(() => resolvePreset(linked, 'rapier', 1, 'advantage')).toThrowError(expect.objectContaining({ statusCode: 400, code: 'VALIDATION_ERROR' }));
  });
  it('validates stored preset structure before resolving it', () => {
    const input: Character = { ...character, presets: [{ id: 'bad', version: 1, name: 'Bad', steps: [{ name: 'Check', expression: 'd20', mode: 'super' as 'normal' }] }] };
    expect(() => resolvePreset(input, 'bad')).toThrowError(expect.objectContaining({ statusCode: 400, code: 'VALIDATION_ERROR' }));
  });
  it('revalidates the resolved expression length after linked constants are appended', () => {
    const input: Character = { ...character, modifiers: { dexterity: 1000 }, presets: [{ id: 'big', version: 1, name: 'Big', steps: [{ name: 'Check', expression: 'd20' + '+1'.repeat(95), mode: 'normal', modifierKey: 'dexterity', bonus: 1000000 }] }] };
    expect(() => resolvePreset(input, 'big')).toThrowError(expect.objectContaining({ statusCode: 400, code: 'VALIDATION_ERROR' }));
  });
  it('resolves named attack and damage steps separately', () => {
    expect(resolvePreset(linked, 'rapier')).toEqual({ expression: '1d20+2+3+1', mode: 'advantage', label: 'Rapier: Attack' });
    expect(resolvePreset(linked, 'rapier', 1)).toEqual({ expression: '1d8+3', mode: 'normal', label: 'Rapier: Damage' });
  });
  it('uses the latest saved modifier without changing a previously resolved snapshot', () => {
    const input = { ...linked, modifiers: { ...linked.modifiers } };
    const previous = resolvePreset(input, 'rapier');
    input.modifiers.dexterity = -2;
    expect(resolvePreset(input, 'rapier').expression).toBe('1d20+2-2+1');
    expect(previous.expression).toBe('1d20+2+3+1');
  });
  it.each([[-2, -3, '1d20-2-3'], [0, 0, '1d20+0+0'], [3, 4, '1d20+3+4']] as const)('preserves signed modifier %s and flat bonus %s as separate constants', (value, bonus, expression) => {
    const input: Character = { ...character, modifiers: Object.freeze({ dexterity: value }), presets: [{ id: 'check', version: 1, name: 'Check', steps: [{ name: 'Roll', expression: 'd20', modifierKey: 'dexterity', bonus, mode: 'normal' }] }] };
    Object.freeze(input);
    expect(resolvePreset(input, 'check')).toEqual({ expression, mode: 'normal', label: 'Check' });
    expect(input.modifiers.dexterity).toBe(value);
  });
  it('applies an explicit compatible mode override', () => {
    const result = resolvePreset(linked, 'rapier', 0, 'disadvantage');
    expect(result).toEqual({ expression: '1d20+2+3+1', mode: 'disadvantage', label: 'Rapier: Attack' });
    expect(linked.presets[0].steps[0].mode).toBe('advantage');
  });
  it('resolves a literal single-step preset into a validated canonical expression', () => {
    expect(resolvePreset(character, 'luck')).toEqual({ expression: '1d20+2', mode: 'normal', label: 'Luck' });
  });
});
