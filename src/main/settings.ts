import { app, safeStorage } from 'electron';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Settings, SettingsUpdate } from '../shared/ipc';
import { parseEnv } from '../core/env';

/** Keys never leave the main process; the page only learns whether each one is set. */
type Secrets = { databaseUrl: string; blobToken: string; openaiKey: string };
type Stored = Omit<Settings, 'has'> & Secrets;

const DEFAULTS: Stored = {
  databaseUrl: '',
  blobToken: '',
  openaiKey: '',
  blobAccess: 'private',
  cameraId: '',
  captureBack: false,
  source: 'Scanner session',
  visionModel: 'gpt-5-mini',
  searchModel: 'gpt-5-mini',
};

const SECRET_KEYS = ['databaseUrl', 'blobToken', 'openaiKey'] as const;
const file = () => join(app.getPath('userData'), 'settings.json');

/** Encrypted with the OS account (DPAPI on Windows), so the file is useless on another PC or user account. */
const seal = (value: string) => (value && safeStorage.isEncryptionAvailable() ? `enc:${safeStorage.encryptString(value).toString('base64')}` : value);
const unseal = (value: string) => {
  if (!value.startsWith('enc:')) return value;
  try { return safeStorage.decryptString(Buffer.from(value.slice(4), 'base64')); } catch { return ''; }
};

let cache: Stored | null = null;

function load(): Stored {
  if (cache) return cache;
  let environment: SettingsUpdate = {};
  try {
    environment = parseEnv(readFileSync(join(app.getAppPath(), '.env'), 'utf8'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  try {
    const raw = JSON.parse(readFileSync(file(), 'utf8'));
    cache = { ...DEFAULTS, ...environment, ...raw };
    for (const k of SECRET_KEYS) cache![k] = unseal(String(raw[k] ?? '')) || environment[k] || '';
  } catch {
    cache = { ...DEFAULTS, ...environment };
  }
  return cache!;
}

export const getSettings = (): Readonly<Stored> => load();

export function publicSettings(): Settings {
  const { databaseUrl, blobToken, openaiKey, ...rest } = load();
  return { ...rest, has: { database: Boolean(databaseUrl), blob: Boolean(blobToken), openai: Boolean(openaiKey) } };
}

function checkDatabaseUrl(url: string) {
  if (!url) return;
  if (!/^postgres(ql)?:\/\/[^\s]+$/i.test(url)) throw new Error('The database URL should start with postgresql:// (copy DATABASE_URL from Vercel → Storage → Neon).');
}

export function saveSettings(update: SettingsUpdate): Settings {
  const next: Stored = { ...load() };
  for (const [key, value] of Object.entries(update)) {
    if (value === undefined) continue;
    (next as Record<string, unknown>)[key] = typeof value === 'string' ? value.trim() : value;
  }
  checkDatabaseUrl(next.databaseUrl);
  mkdirSync(dirname(file()), { recursive: true });
  const sealed: Record<string, unknown> = { ...next };
  for (const k of SECRET_KEYS) sealed[k] = seal(next[k]);
  writeFileSync(file(), JSON.stringify(sealed, null, 2));
  cache = next;
  return publicSettings();
}

export { parseEnv } from '../core/env';
