import type { SettingsUpdate } from '../shared/ipc';

/**
 * Reads the keys out of a pasted .env block (e.g. from `vercel env pull` or the Vercel dashboard).
 * Accepts the names Vercel's Neon and Blob integrations create.
 */
export function parseEnv(text: string): SettingsUpdate {
  const env: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*(?:export\s+)?([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m) env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  const update: SettingsUpdate = {};
  const database = env.DATABASE_URL || env.POSTGRES_URL;
  if (database) update.databaseUrl = database;
  if (env.BLOB_READ_WRITE_TOKEN) update.blobToken = env.BLOB_READ_WRITE_TOKEN;
  if (env.BLOB_ACCESS === 'public' || env.BLOB_ACCESS === 'private') update.blobAccess = env.BLOB_ACCESS;
  const openai = env.OPENAI_API_KEY || env.OPEN_API_KEY;
  if (openai) update.openaiKey = openai;
  if (env.OPENAI_MODEL) update.visionModel = env.OPENAI_MODEL;
  if (env.OPENAI_SEARCH_MODEL) update.searchModel = env.OPENAI_SEARCH_MODEL;
  return update;
}
