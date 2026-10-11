import { pathToFileURL } from 'node:url';
import { buildApp } from './app.js';
import { loadConfig } from './config.js';
export async function startServer(env: NodeJS.ProcessEnv = process.env, serveClient = false) {
  const config = loadConfig(env);
  const appOrigin = serveClient && !config.production && env.APP_ORIGIN === undefined ? `http://127.0.0.1:${config.port}` : config.appOrigin;
  const app = await buildApp({ dbPath: config.dbPath, appOrigin, production: config.production, ...(config.production || serveClient ? { staticDir: config.staticDir } : {}) });
  try { await app.listen({ host: config.host, port: config.port }); }
  catch (error) { await app.close(); throw error; }
  return app;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startServer(process.env, process.argv.includes('--serve-client')).then(app => {
    let stopping = false;
    const stop = async () => { if (stopping) return; stopping = true; await app.close(); };
    process.once('SIGINT', () => { void stop(); });
    process.once('SIGTERM', () => { void stop(); });
    console.info('DNDice server ready');
  }).catch((error: unknown) => {
    // Startup diagnostics contain no request/cookie/note payloads.
    console.error('DNDice startup failed:', error instanceof Error ? error.message : 'Unknown startup failure');
    process.exitCode = 1;
  });
}
