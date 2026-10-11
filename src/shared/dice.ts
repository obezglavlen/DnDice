import type { DiceValue, RollEvaluation, RollMode } from './contracts.js';
import { ValidationError } from './validation.js';

export type ExpressionTerm =
  | { kind: 'dice'; count: number; sides: number; sign: 1 | -1 }
  | { kind: 'constant'; value: number; sign: 1 | -1 };
export interface ParsedExpression {
  originalExpression: string;
  expression: string;
  terms: ExpressionTerm[];
  flatModifier: number;
  diceCount: number;
}

export function parseExpression(originalExpression: string): ParsedExpression {
  if (typeof originalExpression !== 'string' || originalExpression.length > 200) {
    throw new ValidationError('Expression must be a string of at most 200 characters');
  }
  const text = originalExpression.trim().toLowerCase();
  const terms: ExpressionTerm[] = [];
  let cursor = 0;
  while (cursor < text.length) {
    const match = /^\s*([+-]?)\s*(?:(\d*)\s*d\s*(\d+)|(\d+))/.exec(text.slice(cursor));
    if (!match || (terms.length > 0 && !match[1])) {
      throw new ValidationError('Expected a signed sum of dice and integer constants');
    }
    const sign = match[1] === '-' ? -1 : 1;
    if (match[3] !== undefined) {
      const count = Number(match[2] || 1);
      const sides = Number(match[3]);
      if (!Number.isSafeInteger(count) || count < 1 || count > 100 || !Number.isSafeInteger(sides) || sides < 2 || sides > 1000) {
        throw new ValidationError('Dice require 1–100 dice with 2–1000 sides');
      }
      terms.push({ kind: 'dice', count, sides, sign });
    } else {
      const value = Number(match[4]);
      if (!Number.isSafeInteger(value) || value > 1000000) {
        throw new ValidationError('Constants must be integers with an absolute value at most 1000000');
      }
      terms.push({ kind: 'constant', value, sign });
    }
    cursor += match[0].length;
  }
  const diceCount = terms.reduce((sum, term) => sum + (term.kind === 'dice' ? term.count : 0), 0);
  if (diceCount < 1 || diceCount > 100) throw new ValidationError('An expression must contain 1–100 dice');
  const expression = terms.map((term, index) => {
    const sign = term.sign === -1 ? '-' : index === 0 ? '' : '+';
    return sign + (term.kind === 'dice' ? `${term.count}d${term.sides}` : term.value);
  }).join('');
  return {
    originalExpression, expression, terms, diceCount,
    flatModifier: terms.reduce((sum, term) => sum + (term.kind === 'constant' ? term.sign * term.value : 0), 0),
  };
}

export function validateExpressionMode(parsed: ParsedExpression, mode: unknown): RollMode {
  if (mode !== 'normal' && mode !== 'advantage' && mode !== 'disadvantage') {
    throw new ValidationError('Roll mode must be normal, advantage or disadvantage');
  }
  if (mode !== 'normal') {
    const diceTerms = parsed.terms.filter((term) => term.kind === 'dice');
    if (diceTerms.length !== 1 || diceTerms[0].count !== 1 || diceTerms[0].sides !== 20 || diceTerms[0].sign !== 1) {
      throw new ValidationError('Advantage and disadvantage require one positive 1d20 plus constants');
    }
  }
  return mode;
}

export function evaluateRoll(input: { expression: string; mode: RollMode }, rollDie: (sides: number) => number): RollEvaluation {
  const parsed = parseExpression(input.expression);
  validateExpressionMode(parsed, input.mode);
  const dice: DiceValue[] = [];
  parsed.terms.forEach((term, termIndex) => {
    if (term.kind === 'dice') {
      const count = input.mode === 'normal' ? term.count : 2;
      for (let index = 0; index < count; index++) {
        const value = rollDie(term.sides);
        if (!Number.isInteger(value) || value < 1 || value > term.sides) {
          throw new ValidationError(`Die faces must be integers between 1 and ${term.sides}`);
        }
        dice.push({ sides: term.sides, value, kept: true, sign: term.sign, termIndex });
      }
    }
  });
  if (input.mode !== 'normal') {
    const keepFirst = input.mode === 'advantage' ? dice[0].value >= dice[1].value : dice[0].value <= dice[1].value;
    dice[0].kept = keepFirst;
    dice[1].kept = !keepFirst;
  }
  return { originalExpression: parsed.originalExpression, expression: parsed.expression, mode: input.mode, dice, flatModifier: parsed.flatModifier, total: dice.reduce((sum, die) => sum + (die.kept ? die.value * die.sign : 0), parsed.flatModifier) };
}
