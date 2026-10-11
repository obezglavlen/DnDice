import { resolve } from 'node:path';
export const DEFAULT_ORIGIN = 'http://127.0.0.1:5173';
export function validateOrigin(input: string, production = false): string {
  let url: URL;
  try { url = new URL(input); } catch { throw new Error('APP_ORIGIN must be an HTTP(S) origin'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash || (url.pathname !== '/' && url.pathname !== '')) throw new Error('APP_ORIGIN must be a bare HTTP(S) origin');
  if (production && url.protocol !== 'https:') throw new Error('Production APP_ORIGIN must use HTTPS');
  return url.origin;
}
export function loadConfig(env: NodeJS.ProcessEnv = process.env) {
  const production = env.NODE_ENV === 'production';
  const appOrigin = validateOrigin(env.APP_ORIGIN ?? DEFAULT_ORIGIN, production);
  const rawPort = env.PORT ?? '3001';
  if (!/^\d+$/.test(rawPort) || Number(rawPort) < 1 || Number(rawPort) > 65535) throw new Error('PORT must be an integer between 1 and 65535');
  const host = env.HOST ?? '127.0.0.1';
  if (!host || /[\s/\\]/.test(host)) throw new Error('HOST must be a hostname or IP address');
  const dataDir = env.DATA_DIR ?? '.data';
  if (!dataDir.trim() || dataDir.includes('\0')) throw new Error('DATA_DIR must be a directory');
  return { production, appOrigin, port: Number(rawPort), host, dbPath: resolve(dataDir, 'dndice.sqlite'), staticDir: resolve('dist/client') };
}
