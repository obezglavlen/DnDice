import type { ApiError } from '../shared/contracts.js';
export class ApiFailure extends Error implements ApiError {
  constructor(public code: string, message: string, public status = 0) { super(message); this.name = 'ApiFailure'; }
}
export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, { ...options, credentials: 'same-origin', headers: { Accept: 'application/json', ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...options.headers } });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new ApiFailure('NETWORK', 'Connection lost. Nothing is queued offline. You can retry when connected.');
  }
  if (response.status === 204) return undefined as T;
  let data: unknown;
  try { data = await response.json(); } catch { throw new ApiFailure('INVALID_RESPONSE', 'The server returned an unreadable response. Please try again.', response.status); }
  if (!response.ok) {
    const payload = data as Partial<ApiError> & { error?: Partial<ApiError> };
    const detail = payload.error ?? payload;
    throw new ApiFailure(detail.code ?? 'REQUEST_FAILED', detail.message ?? `Request failed (${response.status}).`, response.status);
  }
  return data as T;
}
export function json(method: string, body: unknown): RequestInit { return { method, body: JSON.stringify(body) }; }
export function errorMessage(error: unknown): string { return error instanceof Error ? error.message : 'Could not complete this request.'; }
export function conflictMessage(error: unknown): string { return error instanceof ApiFailure && error.status === 409 ? 'A newer version was saved elsewhere. Your draft is kept. Load the latest version before saving again.' : errorMessage(error); }
