import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { Repository } from '../repository.js';
import { objectBody } from '../permissions.js';
import { validateDisplayName } from '../../shared/validation.js';
import { hashToken, makeToken, requireSession, sessionFromCookie, SESSION_COOKIE, SESSION_SECONDS } from '../session.js';
export function sessionRoutes(app: FastifyInstance, repository: Repository, secure: boolean, changed: (roomId: string) => void = () => {}) {
  app.post('/api/session', async (request, reply) => {
    const body = objectBody(request.body, ['displayName']);
    const displayName = validateDisplayName(body.displayName);
    const current = sessionFromCookie(repository, request.headers.cookie);
    if (current) return current;
    const token = makeToken();
    const session = repository.createSession(randomUUID(), hashToken(token), displayName, Date.now() + SESSION_SECONDS * 1000);
    reply.setCookie(SESSION_COOKIE, token, { path: '/', httpOnly: true, sameSite: 'strict', secure, maxAge: SESSION_SECONDS });
    return session;
  });
  app.get('/api/session', async request => requireSession(repository, request));
  app.patch('/api/session', async request => {
    const session = requireSession(repository, request);
    const body = objectBody(request.body, ['displayName']);
    const result = repository.renameSession(session.id, validateDisplayName(body.displayName));
    repository.roomList(session.id).forEach(room => changed(room.id));
    return result;
  });
}
