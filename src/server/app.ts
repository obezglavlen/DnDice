import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import { existsSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { Repository } from './repository.js';
import { sessionRoutes } from './routes/session.js';
import { roomRoutes } from './routes/rooms.js';
import { characterRoutes } from './routes/characters.js';
import { DEFAULT_ORIGIN, validateOrigin } from './config.js';
import { RateLimiter } from './rate-limit.js';
import { fail } from './permissions.js';
import { rollRoutes } from './routes/rolls.js';
import { toolRoutes } from './routes/session-tools.js';
import { createRealtime } from './realtime.js';
export interface AppOptions { dbPath?: string; repository?: Repository; appOrigin?: string; rollDie?: (sides: number) => number; production?: boolean; staticDir?: string; now?: () => number }
export async function buildApp(options: AppOptions = {}) {
  const origin = validateOrigin(options.appOrigin ?? DEFAULT_ORIGIN, options.production ?? false);
  const staticDir = options.staticDir ? resolve(options.staticDir) : undefined;
  if (staticDir && !existsSync(join(staticDir, 'index.html'))) throw new Error('Built client index.html is missing; run npm run build');
  const app = Fastify({ bodyLimit: 100_000, logger: false });
  const limits = new RateLimiter(options.now);
  app.addHook('onRequest', async request => {
    if (request.headers.origin && request.headers.origin !== origin) fail(403, 'ORIGIN', 'Origin is not allowed');
    const path = request.url.split('?')[0];
    if (request.method === 'POST' && path === '/api/rooms') limits.check(`create:${request.ip}`, 5, 20);
    if (request.method === 'POST' && path === '/api/rooms/join') limits.check(`join:${request.ip}`, 20, 60);
    if (request.method === 'POST' && path === '/api/session') limits.check(`session:${request.ip}`, 30, 60);
  });
  app.get('/api/health', async () => ({ status: 'ok' }));
  app.addHook('onSend', async (_request, reply, payload) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('X-Frame-Options', 'DENY');
    reply.header('Cache-Control', 'no-store');
    return payload;
  });
  if (staticDir) await app.register(fastifyStatic, { root: staticDir, wildcard: false });
  app.setNotFoundHandler((request, reply) => {
    const path = request.url.split('?')[0] ?? '';
    if (staticDir && (request.method === 'GET' || request.method === 'HEAD') && !/^\/(api|socket\.io|assets)(\/|$)/.test(path) && !path.includes('.') && request.headers.accept?.includes('text/html')) return reply.sendFile('index.html');
    return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Resource not found' } });
  });
  const repository = options.repository ?? new Repository(options.dbPath ?? ':memory:');
  await app.register(cookie);
  app.setErrorHandler((error, _request, reply) => {
    const value = error as Error & { statusCode?: number; code?: string };
    const status = value.statusCode && value.statusCode >= 400 && value.statusCode < 600 ? value.statusCode : 500;
    reply.code(status).send({ error: { code: status === 500 ? 'INTERNAL' : value.code ?? 'VALIDATION', message: status === 500 ? 'An internal error occurred' : value.message } });
  });
  const realtime = createRealtime(app, repository, origin);
  app.addHook('onClose', async () => { if (!options.repository) repository.close(); });
  sessionRoutes(app, repository, options.production ?? false, realtime.roomChanged);
  roomRoutes(app, repository, origin, realtime.roomChanged, realtime.roomDeleted);
  characterRoutes(app, repository, realtime.roomChanged);
  rollRoutes(app, repository, limits, receipt => realtime.publish({ kind: 'roll', roomId: receipt.roomId, receipt }), options.rollDie);
  toolRoutes(app, repository, realtime.publish);
  return app;
}
