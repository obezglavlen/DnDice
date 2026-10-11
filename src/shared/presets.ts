import type { Character, RollMode } from './contracts.js';
import { parseExpression, validateExpressionMode } from './dice.js';
import { ValidationError, validatePreset } from './validation.js';

export function resolvePreset(character: Character, presetId: string, stepIndex = 0, modeOverride?: RollMode): { expression: string; mode: RollMode; label: string } {
  const savedPreset = character.presets.find((item) => item.id === presetId);
  if (!savedPreset) throw new ValidationError('Preset not found');
  const preset = validatePreset({ name: savedPreset.name, steps: savedPreset.steps });
  if (!Number.isInteger(stepIndex) || stepIndex < 0 || stepIndex >= preset.steps.length) throw new ValidationError('Preset step index is invalid');
  const step = preset.steps[stepIndex];
  let expression = parseExpression(step.expression).expression;
  const signedConstant = (value: number) => value < 0 ? String(value) : `+${value}`;
  if (step.modifierKey !== undefined) {
    if (!Object.hasOwn(character.modifiers, step.modifierKey)) throw new ValidationError(`Modifier field "${step.modifierKey}" no longer exists`);
    const modifier = character.modifiers[step.modifierKey];
    if (!Number.isSafeInteger(modifier) || modifier < -1000 || modifier > 1000) throw new ValidationError(`Modifier field "${step.modifierKey}" is invalid`);
    expression += signedConstant(modifier);
  }
  if (step.bonus !== undefined) expression += signedConstant(step.bonus);
  const parsed = parseExpression(expression);
  const mode = validateExpressionMode(parsed, modeOverride === undefined ? step.mode : modeOverride);
  return { expression: parsed.expression, mode, label: preset.steps.length === 1 ? preset.name : `${preset.name}: ${step.name}` };
}
