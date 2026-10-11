import { createHash, randomBytes } from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import type { GuestSession } from '../shared/contracts.js';
import type { Repository } from './repository.js';
import { fail } from './permissions.js';
export const SESSION_COOKIE = 'dndice_session';
export const SESSION_SECONDS = 180 * 24 * 60 * 60;
export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
export const makeToken = () => randomBytes(32).toString('base64url');
export function sessionFromCookie(repository: Repository, cookie: string | undefined): GuestSession | undefined {
  const token = cookie?.split(';').map(part => part.trim()).find(part => part.startsWith(`${SESSION_COOKIE}=`))?.slice(SESSION_COOKIE.length + 1);
  return token && /^[A-Za-z0-9_-]{43}$/.test(token) ? repository.session(hashToken(token)) : undefined;
}
export function requireSession(repository: Repository, request: FastifyRequest): GuestSession {
  return sessionFromCookie(repository, request.headers.cookie) ?? fail(401, 'UNAUTHENTICATED', 'A valid guest session is required');
}
