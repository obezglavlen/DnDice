import { defineConfig } from '@playwright/test';
import { homedir } from 'node:os';
import { join } from 'node:path';
const scratch = process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'hermes', 'cache', 'scratch') : join(homedir(), '.cache', 'hermes', 'scratch');
export default defineConfig({ testDir: './tests/e2e', fullyParallel: false, workers: 1, retries: 0, timeout: 30000, use: { baseURL: 'http://127.0.0.1:5173', headless: true, screenshot: 'only-on-failure', trace: 'retain-on-failure', launchOptions: { args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] } }, webServer: { command: 'npm run dev', url: 'http://127.0.0.1:5173', reuseExistingServer: false, timeout: 120000, env: { DATA_DIR: join(scratch, 'dndice-e2e-data'), APP_ORIGIN: 'http://127.0.0.1:5173' } }, reporter: [['list'], ['html', { open: 'never' }]] });
