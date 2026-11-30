/**
 * The shared Neon Postgres database (the same one the Cardfolio website uses).
 *
 * The website owns the schema: it creates and migrates the tables. The scanner never changes them; it checks the
 * columns it needs are there, then reads and writes rows in exactly the website's format (ids `PKM-<uuid>` for cards
 * and `PUR-<uuid>` for purchases, ISO timestamps, JSON photo/sales/trait lists, market_value = average sale).
 */
import { neon, type NeonQueryFunction } from '@neondatabase/serverless';
import { randomUUID } from 'node:crypto';
import { cardSchema, mergeSales, purchaseSchema, rowToCard, saleGrade, salesSchema, salesValue } from '../core/records';
import type { CardInput, FoundSale, SaleRecord, VaultCard } from '../shared/cards';
import { getSettings } from './settings';

export class DatabaseError extends Error {}

const REQUIRED: Record<string, string[]> = {
  purchases: ['id', 'source', 'purchased_at', 'notes', 'created_at'],
  cards: ['seq', 'id', 'purchase_id', 'name', 'set_name', 'number', 'condition', 'grade', 'cost', 'market_value', 'availability',
    'photos', 'sales', 'category', 'parallel', 'serial', 'traits', 'summary', 'cert', 'unnumbered', 'created_at'],
};

let client: { url: string; sql: NeonQueryFunction<false, false>; checked?: Promise<void> } | null = null;

function sql() {
  const url = getSettings().databaseUrl;
  if (!url) throw new DatabaseError('Add the database URL in Settings (DATABASE_URL from Vercel → Storage → Neon).');
  if (client?.url !== url) client = { url, sql: neon(url) };
  return client;
}

const friendly = (error: unknown): DatabaseError => {
  if (error instanceof DatabaseError) return error;
  const message = error instanceof Error ? error.message : String(error);
  if (/password authentication|authentication failed/i.test(message)) return new DatabaseError('The database rejected the login in the URL. Copy DATABASE_URL again from Vercel.');
  if (/fetch failed|ENOTFOUND|ECONNREFUSED|ETIMEDOUT|network/i.test(message)) return new DatabaseError('Could not reach the database. Check your internet connection.');
  return new DatabaseError(`Database error: ${message}`);
};

/** Confirms the website has set up the tables with every column the scanner writes. */
async function ensureSchema() {
  const c = sql();
  c.checked ??= (async () => {
    const rows = await c.sql.query(
      `SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name IN ('cards', 'purchases')`,
    ) as { table_name: string; column_name: string }[];
    const missing = Object.entries(REQUIRED).flatMap(([table, cols]) =>
      cols.filter(col => !rows.some(r => r.table_name === table && r.column_name === col)).map(col => `${table}.${col}`));
    if (missing.length === REQUIRED.cards.length + REQUIRED.purchases.length) {
      throw new DatabaseError('This database has no Cardfolio tables yet. Open the Cardfolio website once (it creates them), or check the URL points at the right database.');
    }
    if (missing.length) throw new DatabaseError(`The database is missing ${missing.join(', ')}. Open the Cardfolio website once so it updates the tables.`);
  })().catch(error => { c.checked = undefined; throw friendly(error); });
  return c.checked;
}

async function run<T>(fn: (q: NeonQueryFunction<false, false>) => Promise<T>): Promise<T> {
  await ensureSchema();
  try { return await fn(sql().sql); } catch (error) { throw friendly(error); }
}

export async function readVault(): Promise<VaultCard[]> {
  return run(async q => (await q.query('SELECT * FROM cards ORDER BY seq') as Record<string, unknown>[]).map(rowToCard));
}

export async function countCards(): Promise<number> {
  return run(async q => Number(((await q.query('SELECT count(*)::int AS n FROM cards')) as { n: number }[])[0].n));
}

/** One purchase and all of its cards, in one transaction: either everything is saved, or nothing is. */
export async function insertPurchase(
  purchase: { source: string; purchasedAt: string; notes: string },
  cards: { card: CardInput; photos: string[]; sales: SaleRecord[] }[],
): Promise<VaultCard[]> {
  const p = purchaseSchema.parse(purchase);
  if (!cards.length) throw new DatabaseError('Add at least one card.');
  if (cards.length > 100) throw new DatabaseError('Save at most 100 cards at a time.');
  const createdAt = new Date().toISOString();
  const purchaseId = `PUR-${randomUUID()}`;
  const rows = cards.map(({ card, photos, sales }) => {
    const c = cardSchema.parse({ ...card, photos });
    const s = salesSchema.parse(sales);
    return { ...c, sales: s, id: `PKM-${randomUUID()}`, marketValue: salesValue(s) };
  });
  return run(async q => {
    await q.transaction([
      q.query('INSERT INTO purchases (id, source, purchased_at, notes, created_at) VALUES ($1, $2, $3, $4, $5)', [purchaseId, p.source, p.purchasedAt, p.notes, createdAt]),
      ...rows.map(c => q.query(
        `INSERT INTO cards (id, purchase_id, name, set_name, number, condition, grade, cost, market_value, availability, photos, sales, category, parallel, serial, traits, summary, cert, unnumbered, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12::jsonb, $13, $14, $15, $16::jsonb, NULL, $17, $18, $19)`,
        [c.id, purchaseId, c.name, c.set, c.number, c.condition, c.grade, c.cost, c.marketValue, c.availability, JSON.stringify(c.photos), JSON.stringify(c.sales),
          c.category, c.parallel, c.serial, JSON.stringify(c.traits), c.cert, c.unnumbered, createdAt],
      )),
    ]);
    const saved = await q.query('SELECT * FROM cards WHERE purchase_id = $1 ORDER BY seq', [purchaseId]) as Record<string, unknown>[];
    return saved.map(rowToCard);
  });
}

/** Adds found sales to a saved card's history and updates its value, like "Add to sales history" on the website. */
export async function addSalesToCard(id: string, found: FoundSale[]): Promise<VaultCard> {
  return run(async q => {
    const [row] = await q.query('SELECT * FROM cards WHERE id = $1', [id]) as Record<string, unknown>[];
    if (!row) throw new DatabaseError('That card is no longer in the vault.');
    const card = rowToCard(row);
    const sales = salesSchema.parse(mergeSales(card.sales, found, saleGrade(card)));
    const [updated] = await q.query('UPDATE cards SET sales = $2::jsonb, market_value = $3::numeric WHERE id = $1 RETURNING *',
      [id, JSON.stringify(sales), salesValue(sales)]) as Record<string, unknown>[];
    return rowToCard(updated);
  });
}
