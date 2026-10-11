import type { FastifyInstance } from 'fastify';
import { validateCharacter, validatePreset } from '../../shared/validation.js';
import type { CharacterInput, PresetInput } from '../../shared/contracts.js';
import type { Repository } from '../repository.js';
import { objectBody, version } from '../permissions.js';
import { requireSession } from '../session.js';
const characterFields = ['name', 'ancestry', 'className', 'level', 'hp', 'maxHp', 'ac', 'speed', 'modifiers'];
export function characterRoutes(app: FastifyInstance, repo: Repository, changed: (roomId: string) => void) {
  app.get('/api/characters', async request => repo.characters(requireSession(repo, request).id));
  app.post('/api/characters', async request => repo.createCharacter(requireSession(repo, request).id, validateCharacter(request.body)));
  app.get<{ Params: { id: string } }>('/api/characters/:id', async request => repo.character(request.params.id, requireSession(repo, request).id));
  app.patch<{ Params: { id: string } }>('/api/characters/:id', async request => {
    const body = objectBody(request.body, [...characterFields, 'version']);
    const character = repo.character(request.params.id, requireSession(repo, request).id);
    const fields = Object.fromEntries(characterFields.map(key => [key, body[key] === undefined ? character[key as keyof CharacterInput] : body[key]]));
    const result = repo.saveCharacter({ ...character, ...validateCharacter(fields) }, version(body.version));
    repo.characterRooms(character.id).forEach(changed);
    return result;
  });
  app.delete<{ Params: { id: string } }>('/api/characters/:id', async (request, reply) => {
    const rooms = repo.characterRooms(request.params.id);
    repo.deleteCharacter(request.params.id, requireSession(repo, request).id); rooms.forEach(changed);
    return reply.code(204).send();
  });
  app.post<{ Params: { id: string } }>('/api/characters/:id/presets', async request => repo.createPreset(request.params.id, requireSession(repo, request).id, validatePreset(request.body)));
  app.patch<{ Params: { id: string; presetId: string } }>('/api/characters/:id/presets/:presetId', async request => {
    const body = objectBody(request.body, ['name', 'steps', 'version']);
    const ownerId = requireSession(repo, request).id, old = repo.preset(request.params.id, ownerId, request.params.presetId);
    const input: PresetInput = validatePreset({ name: body.name === undefined ? old.name : body.name, steps: body.steps === undefined ? old.steps : body.steps });
    return repo.savePreset(request.params.id, ownerId, request.params.presetId, version(body.version), input);
  });
  app.delete<{ Params: { id: string; presetId: string }; Querystring: { version?: string } }>('/api/characters/:id/presets/:presetId', async (request, reply) => {
    const body = objectBody(request.body ?? {}, ['version']);
    const expected = body.version ?? (request.query.version && /^\d+$/.test(request.query.version) ? Number(request.query.version) : undefined);
    repo.savePreset(request.params.id, requireSession(repo, request).id, request.params.presetId, version(expected), null);
    return reply.code(204).send();
  });
}
