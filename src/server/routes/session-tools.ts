import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { InitiativeAction, InitiativeState, RoomEvent } from '../../shared/contracts.js';
import { advanceInitiative, removeInitiativeEntry, resetInitiative, sortEntries, startInitiative } from '../../shared/initiative.js';
import { validateNote } from '../../shared/validation.js';
import type { Repository } from '../repository.js';
import { fail, objectBody, text, version } from '../permissions.js';
import { requireSession } from '../session.js';
function actionInput(input: unknown): InitiativeAction {
  const raw = objectBody(input, ['type', 'name', 'initiative', 'id', 'ids']);
  switch (raw.type) {
    case 'add': case 'edit': {
      objectBody(raw, raw.type === 'add' ? ['type', 'name', 'initiative'] : ['type', 'id', 'name', 'initiative']);
      if (!Number.isSafeInteger(raw.initiative) || Math.abs(raw.initiative as number) > 1_000_000) fail(400, 'VALIDATION', 'Initiative must be a bounded integer');
      const name = text(raw.name, 'initiative name');
      return raw.type === 'add' ? { type: 'add', name, initiative: raw.initiative as number } : { type: 'edit', id: text(raw.id, 'entry ID'), name, initiative: raw.initiative as number };
    }
    case 'remove': objectBody(raw, ['type', 'id']); return { type: 'remove', id: text(raw.id, 'entry ID') };
    case 'start': case 'next': case 'reset': objectBody(raw, ['type']); return { type: raw.type };
    case 'reorder':
      objectBody(raw, ['type', 'ids']);
      if (!Array.isArray(raw.ids) || raw.ids.length > 100 || raw.ids.some(id => typeof id !== 'string')) fail(400, 'VALIDATION', 'Invalid initiative order');
      return { type: 'reorder', ids: raw.ids as string[] };
    default: return fail(400, 'VALIDATION', 'Unknown initiative action');
  }
}
function transition(state: InitiativeState, action: InitiativeAction): InitiativeState {
  switch (action.type) {
    case 'add':
      if (state.entries.length >= 100) fail(400, 'VALIDATION', 'Too many initiative entries');
      return { ...state, entries: sortEntries([...state.entries, { id: randomUUID(), name: action.name, initiative: action.initiative }]) };
    case 'edit':
      if (!state.entries.some(entry => entry.id === action.id)) fail(404, 'NOT_FOUND', 'Initiative entry not found');
      return { ...state, entries: sortEntries(state.entries.map(entry => entry.id === action.id ? { ...entry, name: action.name, initiative: action.initiative } : entry)) };
    case 'remove':
      if (!state.entries.some(entry => entry.id === action.id)) fail(404, 'NOT_FOUND', 'Initiative entry not found');
      return removeInitiativeEntry(state, action.id);
    case 'start': return startInitiative(state);
    case 'next': return advanceInitiative(state);
    case 'reset': return resetInitiative(state);
    case 'reorder': {
      if (action.ids.length !== state.entries.length || new Set(action.ids).size !== action.ids.length || action.ids.some(id => !state.entries.some(entry => entry.id === id))) fail(400, 'VALIDATION', 'Order must include each existing entry exactly once');
      return { ...state, entries: action.ids.map(id => state.entries.find(entry => entry.id === id)!) };
    }
  }
}
export function toolRoutes(app: FastifyInstance, repo: Repository, publish: (event: RoomEvent) => void) {
  app.patch<{ Params: { id: string } }>('/api/rooms/:id/initiative', async request => {
    const session = requireSession(repo, request); repo.requireMember(request.params.id, session.id, true, true);
    const body = objectBody(request.body, ['version', 'action']), action = actionInput(body.action);
    const initiative = repo.saveInitiative(request.params.id, session.id, version(body.version), state => transition(state, action));
    publish({ kind: 'initiative', roomId: request.params.id, initiative }); return initiative;
  });
  app.get<{ Params: { id: string } }>('/api/rooms/:id/notes/me', async request => repo.privateNote(request.params.id, requireSession(repo, request).id));
  for (const scope of ['me', 'shared']) {
    app.put<{ Params: { id: string } }>(`/api/rooms/:id/notes/${scope}`, async request => {
      const session = requireSession(repo, request); repo.requireMember(request.params.id, session.id, true, scope === 'shared');
      const body = objectBody(request.body, ['text', 'version']);
      const note = repo.saveNote(request.params.id, session.id, scope === 'shared', validateNote(body.text), version(body.version));
      if (scope === 'shared') publish({ kind: 'shared-note', roomId: request.params.id, note });
      return note;
    });
  }
}
