export class ApiFailure extends Error {
  constructor(public statusCode: number, public code: string, message: string) { super(message); }
}
export function fail(status: number, code: string, message: string): never { throw new ApiFailure(status, code, message); }
export function objectBody(input: unknown, allowed: string[]): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail(400, 'VALIDATION', 'Expected an object');
  const body = input as Record<string, unknown>;
  if (Object.keys(body).some(key => !allowed.includes(key))) fail(400, 'VALIDATION', 'Unexpected field');
  return body;
}
export function version(input: unknown): number {
  if (!Number.isSafeInteger(input) || (input as number) < 0) fail(400, 'VALIDATION', 'A non-negative version is required');
  return input as number;
}
export function text(input: unknown, name: string, max = 80): string {
  if (typeof input !== 'string' || !input.trim() || input.length > max || [...input].some(char => char === '<' || char === '>' || char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)) fail(400, 'VALIDATION', `Invalid ${name}`);
  return input.trim();
}
