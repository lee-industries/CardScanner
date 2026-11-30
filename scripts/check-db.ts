/**
 * Read-only check of the shared database: npm run check:db
 * Needs DATABASE_URL in the environment (e.g. `$env:DATABASE_URL="postgresql://…"` in PowerShell).
 *
 * Confirms the tables have every column Card Scanner writes, that every saved card reads cleanly, and that the
 * scanner's INSERT/UPDATE statements are valid against the live schema (EXPLAIN plans them without running them).
 * Nothing is written.
 */
import { neon } from '@neondatabase/serverless';
import { cardSchema, rowToCard, salesSchema, salesValue, toSaleRecord } from '../src/core/records';

const REQUIRED: Record<string, string[]> = {
  purchases: ['id', 'source', 'purchased_at', 'notes', 'created_at'],
  cards: ['seq', 'id', 'purchase_id', 'name', 'set_name', 'number', 'condition', 'grade', 'cost', 'market_value', 'availability',
    'photos', 'sales', 'category', 'parallel', 'serial', 'traits', 'summary', 'cert', 'unnumbered', 'created_at'],
};

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('Set DATABASE_URL first.');
  const sql = neon(url);

  const cols = await sql.query(`SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name IN ('cards', 'purchases')`) as { table_name: string; column_name: string }[];
  const missing = Object.entries(REQUIRED).flatMap(([t, cs]) => cs.filter(c => !cols.some(r => r.table_name === t && r.column_name === c)).map(c => `${t}.${c}`));
  console.log('Missing columns:', missing.length ? missing.join(', ') : 'none');

  const rows = await sql.query('SELECT * FROM cards ORDER BY seq') as Record<string, unknown>[];
  const cards = rows.map(rowToCard);
  const byCategory = cards.reduce<Record<string, number>>((n, c) => ({ ...n, [c.category]: (n[c.category] ?? 0) + 1 }), {});
  console.log(`Cards read: ${cards.length}`, byCategory, `| with sales: ${cards.filter(c => c.sales.length).length} | with photos: ${cards.filter(c => c.photos.length).length}`);
  const unreadable = cards.filter(c => !salesSchema.safeParse(c.sales).success);
  console.log('Cards whose stored sales history fails validation:', unreadable.length ? unreadable.map(c => c.id).join(', ') : 'none');

  const card = cardSchema.parse({
    category: 'Football', name: 'Check', set: '2017 Panini Prizm', number: '269', condition: 'Graded', grade: 'PSA 10', cert: '123', cost: 1.5,
    availability: 'Available', photos: ['0b0e6a9c-1111-2222-3333-444455556666.jpg'], parallel: 'Silver', serial: '37/50', unnumbered: false, traits: ['Rookie'],
  });
  const sales = [toSaleRecord({ date: '2026-10-01', price: 10, grade: 'PSA 10', source: 'eBay', saleType: '', seenOn: 'PriceCharting', url: '', title: '', verified: true }, 'PSA 10')];
  const now = new Date().toISOString();
  const plans = await Promise.all([
    sql.query('EXPLAIN INSERT INTO purchases (id, source, purchased_at, notes, created_at) VALUES ($1, $2, $3, $4, $5)', ['PUR-check', 'Check', '2026-11-29', '', now]),
    sql.query(`EXPLAIN INSERT INTO cards (id, purchase_id, name, set_name, number, condition, grade, cost, market_value, availability, photos, sales, category, parallel, serial, traits, summary, cert, unnumbered, created_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12::jsonb, $13, $14, $15, $16::jsonb, NULL, $17, $18, $19)`,
    ['PKM-check', 'PUR-check', card.name, card.set, card.number, card.condition, card.grade, card.cost, salesValue(sales), card.availability, JSON.stringify(card.photos),
      JSON.stringify(sales), card.category, card.parallel, card.serial, JSON.stringify(card.traits), card.cert, card.unnumbered, now]),
    sql.query('EXPLAIN UPDATE cards SET sales = $2::jsonb, market_value = $3::numeric WHERE id = $1', ['PKM-check', JSON.stringify(sales), 10]),
  ]);
  console.log('Write statements valid against the live schema:', plans.map(p => String((p as Record<string, unknown>[])[0]['QUERY PLAN']).split(' ')[0]).join(', '));

  const [after] = await sql.query('SELECT count(*)::int AS n FROM cards') as { n: number }[];
  console.log('Nothing written:', after.n === rows.length ? `yes (${after.n} cards)` : `NO: ${rows.length} → ${after.n}`);
}

main().catch(error => { console.error('Check failed:', error instanceof Error ? error.message : error); process.exit(1); });
