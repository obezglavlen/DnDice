import { randomInt } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { RollMode, RollReceipt, RollVisibility } from '../../shared/contracts.js';
import { evaluateRoll } from '../../shared/dice.js';
import type { Repository } from '../repository.js';
import { fail, objectBody, text } from '../permissions.js';
import { hashToken, requireSession } from '../session.js';
import type { RateLimiter } from '../rate-limit.js';
export const cryptoRollDie = (sides: number): number => randomInt(1, sides + 1);
export function rollRoutes(app: FastifyInstance, repo: Repository, limits: RateLimiter, publish: (receipt: RollReceipt) => void, rollDie = cryptoRollDie) {
  app.get<{ Params: { id: string }; Querystring: { before?: string } }>('/api/rooms/:id/rolls', async request => {
    const before = request.query.before;
    if (before !== undefined && (!/^\d+$/.test(before) || !Number.isSafeInteger(Number(before)) || Number(before) < 1)) fail(400, 'VALIDATION', 'Invalid history cursor');
    return repo.rollHistory(request.params.id, requireSession(repo, request).id, before === undefined ? undefined : Number(before));
  });
  app.post<{ Params: { id: string } }>('/api/rooms/:id/rolls', async request => {
    const session = requireSession(repo, request), roomId = request.params.id;
    repo.requireMember(roomId, session.id);
    const body = objectBody(request.body, ['expression', 'presetId', 'stepIndex', 'characterId', 'mode', 'visibility', 'requestId', 'label']);
    if (typeof body.requestId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.requestId)) fail(400, 'VALIDATION', 'requestId must be a UUID');
    if ((body.expression === undefined) === (body.presetId === undefined)) fail(400, 'VALIDATION', 'Provide an expression or preset, not both');
    if (body.expression !== undefined && typeof body.expression !== 'string') fail(400, 'VALIDATION', 'Invalid expression');
    if (body.presetId !== undefined && typeof body.presetId !== 'string') fail(400, 'VALIDATION', 'Invalid preset ID');
    if (body.characterId !== undefined && typeof body.characterId !== 'string') fail(400, 'VALIDATION', 'Invalid character ID');
    if (body.stepIndex !== undefined && (!Number.isInteger(body.stepIndex) || (body.stepIndex as number) < 0 || (body.stepIndex as number) > 1 || body.presetId === undefined)) fail(400, 'VALIDATION', 'Invalid preset step');
    if (body.mode !== undefined && !['normal', 'advantage', 'disadvantage'].includes(body.mode as string)) fail(400, 'VALIDATION', 'Invalid roll mode');
    const visibility = (body.visibility ?? 'public') as RollVisibility;
    if (!['public', 'gm'].includes(visibility)) fail(400, 'VALIDATION', 'Invalid visibility');
    const label = body.label === undefined ? undefined : text(body.label, 'roll label');
    const payload = { expression: body.expression ?? null, presetId: body.presetId ?? null, stepIndex: body.stepIndex ?? 0, characterId: body.characterId ?? null, mode: body.mode ?? null, visibility, label: label ?? null };
    const hash = hashToken(JSON.stringify(payload)), requestId = body.requestId;
    const existing = repo.acceptedRoll(roomId, session.id, requestId, hash);
    if (existing) return existing;
    repo.requireMember(roomId, session.id, true);
    // Load the shared pure preset resolver only for a preset submission.
    const resolver = body.presetId === undefined ? undefined : (await import('../../shared/presets.js')).resolvePreset;
    const selected = repo.selectedCharacter(roomId, session.id), characterId = (body.characterId as string | undefined) ?? selected;
    if (body.characterId !== undefined && body.characterId !== selected) fail(400, 'VALIDATION', 'Character must be selected in this room');
    const character = characterId ? repo.character(characterId, session.id) : undefined;
    if (resolver && !character) fail(400, 'VALIDATION', 'Select an owned character to use a preset');
    const resolved = resolver && character ? resolver(character, body.presetId as string, (body.stepIndex ?? 0) as number, body.mode as RollMode | undefined) : undefined;
    const expression = resolved?.expression ?? body.expression as string;
    const mode = resolved?.mode ?? (body.mode ?? 'normal') as RollMode;
    const accepted = repo.storeRoll(roomId, session.id, requestId, hash, () => {
      limits.check(`roll:${session.id}`, 10, 60);
      const result = evaluateRoll({ expression, mode }, rollDie);
      if (resolved && character) result.originalExpression = repo.preset(character.id, session.id, body.presetId as string).steps[(body.stepIndex ?? 0) as number].expression;
      return { ...result, roomId, authorId: session.id, authorName: session.displayName, ...(character ? { characterName: character.name } : {}), label: label ?? resolved?.label ?? 'Quick roll', visibility };
    });
    if (accepted.created) publish(accepted.receipt);
    return accepted.receipt;
  });
}
