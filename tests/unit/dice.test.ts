import { describe, expect, it } from 'vitest';
import { evaluateRoll, parseExpression } from '../../src/shared/dice';

describe('evaluateRoll', () => {
  it.each(['2d20', '-d20', 'd20+d6', 'd6', 'd20-d20', 'd20+d20'])('rejects advantage on %s before drawing faces', (expression) => {
    let calls = 0;
    expect(() => evaluateRoll({ expression, mode: 'advantage' }, () => { calls++; return 1; }))
      .toThrowError(expect.objectContaining({ statusCode: 400, code: 'VALIDATION_ERROR' }));
    expect(calls).toBe(0);
  });

  it('rejects unknown modes before drawing faces', () => {
    let calls = 0;
    expect(() => evaluateRoll({ expression: 'd20', mode: 'super' as 'normal' }, () => { calls++; return 1; }))
      .toThrowError(expect.objectContaining({ statusCode: 400, code: 'VALIDATION_ERROR' }));
    expect(calls).toBe(0);
  });

  it.each([0, -1, 21, 1.5, NaN, Infinity, -Infinity])('rejects impossible injected d20 face %s', (face) => {
    expect(() => evaluateRoll({ expression: 'd20', mode: 'normal' }, () => face))
      .toThrowError(expect.objectContaining({ statusCode: 400, code: 'VALIDATION_ERROR' }));
  });

  it('validates the discarded face as well as the retained face', () => {
    const faces = [20, 0];
    expect(() => evaluateRoll({ expression: 'd20', mode: 'advantage' }, () => faces.shift()!))
      .toThrowError(expect.objectContaining({ statusCode: 400, code: 'VALIDATION_ERROR' }));
  });
  it.each([
    ['advantage', [2, 18], [false, true], 22],
    ['advantage', [18, 2], [true, false], 22],
    ['disadvantage', [2, 18], [true, false], 6],
    ['disadvantage', [18, 2], [false, true], 6],
    ['advantage', [7, 7], [true, false], 11],
    ['disadvantage', [7, 7], [true, false], 11],
  ] as const)('retains exactly the correct face for %s with %j', (mode, faces, kept, total) => {
    let calls = 0;
    const result = evaluateRoll({ expression: '4+d20', mode }, (sides) => {
      expect(sides).toBe(20);
      return faces[calls++];
    });
    expect(calls).toBe(2);
    expect(result.mode).toBe(mode);
    expect(result.dice).toEqual(faces.map((value, index) => ({ sides: 20, value, kept: kept[index], sign: 1, termIndex: 1 })));
    expect(result.total).toBe(total);
    expect(result.flatModifier).toBe(4);
  });
  it.each([
    '', ' ', 'd', '0d6', 'd0', 'd1', 'd1001', '101d6', '50d6+51d6',
    'd20+1000001', 'd20-1000001', 'd20+9007199254740992', '9007199254740992d6',
    '2.5d6', 'd6.5', 'd20+0.5', '42', 'd20++3', 'd20+-3', 'd20--3',
    'd20+', 'd20d6', 'd20 3', '1 0d6', 'd2 0', '2*d6', '(d20)',
    'd20;globalThis.pwned=true', 'd20+NaN', 'd20+Infinity', 'd20' + ' '.repeat(198),
  ])('rejects malformed or out-of-bounds expressions %j with a validation error', (expression) => {
    expect(() => parseExpression(expression)).toThrowError(expect.objectContaining({ statusCode: 400, code: 'VALIDATION_ERROR' }));
  });

  it('accepts the inclusive dice, side and constant boundaries', () => {
    const result = evaluateRoll({ expression: '99d2+d1000-1000000', mode: 'normal' }, () => 1);
    expect(result.dice).toHaveLength(100);
    expect(result.flatModifier).toBe(-1000000);
    expect(result.total).toBe(-999900);
  });

  it('rejects non-string expressions at the runtime boundary', () => {
    expect(() => parseExpression(null as unknown as string)).toThrowError(expect.objectContaining({ statusCode: 400, code: 'VALIDATION_ERROR' }));
  });
  it.each([
    [' d20 ', '1d20', 20],
    ['2D6 + 1d4 - 3', '2d6+1d4-3', 13],
    [' 2 D 6 + d 4 - 3 ', '2d6+1d4-3', 13],
    ['-d6 + 7', '-1d6+7', 1],
    ['+D20-0002', '1d20-2', 18],
    ['3-d4+2d6', '3-1d4+2d6', 11],
  ])('normalizes and evaluates the signed grammar %s', (expression, canonical, total) => {
    const parsed = parseExpression(expression);
    expect(parsed.originalExpression).toBe(expression);
    expect(parsed.expression).toBe(canonical);
    const result = evaluateRoll({ expression, mode: 'normal' }, (sides) => sides);
    expect(result.originalExpression).toBe(expression);
    expect(result.expression).toBe(canonical);
    expect(result.total).toBe(total);
    expect(result.dice.every((die) => die.kept)).toBe(true);
  });

  it('keeps positive physical faces for negative contributions with source term indices', () => {
    const result = evaluateRoll({ expression: '3-d4+2d6', mode: 'normal' }, (sides) => sides);
    expect(result.dice).toEqual([
      { sides: 4, value: 4, kept: true, sign: -1, termIndex: 1 },
      { sides: 6, value: 6, kept: true, sign: 1, termIndex: 2 },
      { sides: 6, value: 6, kept: true, sign: 1, termIndex: 2 },
    ]);
    expect(result.flatModifier).toBe(3);
  });
  it('returns individual dice and the flat modifier for 2d6+3', () => {
    const faces = [2, 5];
    const result = evaluateRoll({ expression: '2d6+3', mode: 'normal' }, () => faces.shift()!);
    expect(result).toEqual({
      originalExpression: '2d6+3', expression: '2d6+3', mode: 'normal',
      dice: [
        { sides: 6, value: 2, kept: true, sign: 1, termIndex: 0 },
        { sides: 6, value: 5, kept: true, sign: 1, termIndex: 0 },
      ],
      flatModifier: 3, total: 10,
    });
  });
});
