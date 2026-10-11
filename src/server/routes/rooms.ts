import type { FastifyInstance } from 'fastify';
import type { Repository } from '../repository.js';
import { fail, objectBody } from '../permissions.js';
import { validateRoomTitle } from '../../shared/validation.js';
import { makeToken, requireSession } from '../session.js';
export function roomRoutes(app: FastifyInstance, repo: Repository, origin: string, changed: (roomId: string) => void, deleted: (roomId: string) => void) {
  const invite = (token: string) => `${origin}/#invite=${token}`;
  app.get('/api/rooms', async request => repo.roomList(requireSession(repo, request).id));
  app.post('/api/rooms', async request => {
    const session = requireSession(repo, request), body = objectBody(request.body, ['title']);
    const token = makeToken(), id = repo.createRoom(session.id, validateRoomTitle(body.title), token);
    return { snapshot: repo.snapshot(id, session.id), inviteUrl: invite(token) };
  });
  app.post('/api/rooms/join', async request => {
    const session = requireSession(repo, request), body = objectBody(request.body, ['token']);
    if (typeof body.token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(body.token)) fail(400, 'VALIDATION', 'Invalid invitation');
    const id = repo.joinRoom(session.id, body.token); changed(id);
    return repo.snapshot(id, session.id);
  });
  app.get<{ Params: { id: string } }>('/api/rooms/:id', async request => repo.snapshot(request.params.id, requireSession(repo, request).id));
  app.delete<{ Params: { id: string } }>('/api/rooms/:id', async (request, reply) => {
    const session = requireSession(repo, request);
    repo.deleteRoom(request.params.id, session.id);
    deleted(request.params.id);
    return reply.code(204).send();
  });
  app.patch<{ Params: { id: string } }>('/api/rooms/:id/character', async request => {
    const session = requireSession(repo, request), body = objectBody(request.body, ['characterId']);
    if (body.characterId !== null && typeof body.characterId !== 'string') fail(400, 'VALIDATION', 'Invalid character ID');
    repo.selectCharacter(request.params.id, session.id, body.characterId); changed(request.params.id);
    return repo.snapshot(request.params.id, session.id);
  });
  app.post<{ Params: { id: string } }>('/api/rooms/:id/invite/rotate', async request => {
    objectBody(request.body ?? {}, []);
    const token = makeToken(); repo.rotateInvite(request.params.id, requireSession(repo, request).id, token); changed(request.params.id);
    return { inviteUrl: invite(token) };
  });
  app.post<{ Params: { id: string } }>('/api/rooms/:id/archive', async request => {
    objectBody(request.body ?? {}, []);
    const session = requireSession(repo, request); repo.archiveRoom(request.params.id, session.id); changed(request.params.id);
    return repo.snapshot(request.params.id, session.id);
  });
}
