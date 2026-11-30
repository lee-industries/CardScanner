import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseEnv } from '../src/core/env';
import { cardProblem, cardSchema, mergeSales, priceSummary, rowToCard, salesSchema, salesValue, toSaleRecord } from '../src/core/records';
import type { CardInput, FoundSale, SaleRecord } from '../src/shared/cards';

const entry = (patch: Partial<CardInput>): CardInput => ({
  category: 'Pokemon', name: 'Charizard ex', set: '151', number: '199/165', condition: 'Raw', grade: '', cert: '',
  cost: 0, availability: 'Available', photos: [], parallel: '', serial: '', unnumbered: false, traits: [], ...patch,
});
const found = (patch: Partial<FoundSale>): FoundSale => ({
  date: '2026-10-01', price: 100, grade: 'PSA 10', source: 'eBay', saleType: '', seenOn: 'PriceCharting', url: '', title: '', verified: true, ...patch,
});

test('database rules: raw cards drop grade/cert, Pokémon drops sports fields, a serial stamp beats "not numbered"', () => {
  const raw = cardSchema.parse(entry({ grade: 'PSA 10', cert: '123', parallel: 'Silver', serial: '1/1', traits: ['Rookie'] }));
  assert.deepEqual([raw.grade, raw.cert, raw.parallel, raw.serial, raw.traits], ['', '', '', '', []]);
  const sports = cardSchema.parse(entry({ category: 'Football', condition: 'Graded', grade: 'PSA 9', cert: '42', parallel: 'Silver', serial: '37/50', unnumbered: true }));
  assert.deepEqual([sports.grade, sports.cert, sports.parallel, sports.serial, sports.unnumbered], ['PSA 9', '42', 'Silver', '37/50', false]);
});

test('cardProblem explains what blocks saving', () => {
  assert.equal(cardProblem(entry({ name: ' ' })), 'Add the card name.');
  assert.equal(cardProblem(entry({ set: '' })), 'Add the set.');
  assert.match(cardProblem(entry({ condition: 'Graded', cert: '12 34' }))!, /Cert numbers/);
  assert.equal(cardProblem(entry({})), null);
});

test('found sales become valid sales-history records with the website wording', () => {
  const r = toSaleRecord(found({ url: 'https://www.ebay.com/itm/Charizard-PSA-10/123456789012', seenOn: '130point', verified: false }), 'PSA 10');
  assert.equal(r.lot, '123456789012');
  assert.equal(r.notes, 'AI web search (unverified) via 130point');
  assert.doesNotThrow(() => salesSchema.parse([r]));
  const v = toSaleRecord(found({ grade: '', source: 'TCGplayer', url: 'http://not-https.example' }), 'Raw');
  assert.deepEqual([v.grade, v.url, v.lot, v.notes], ['Raw', '', '', 'Found online via PriceCharting']);
});

test('mergeSales skips sales the card already has and keeps newest first', () => {
  const history: SaleRecord[] = [toSaleRecord(found({ date: '2026-09-01', price: 90 }), 'PSA 10', 'old-1')];
  const merged = mergeSales(history, [found({ date: '2026-09-01', price: 90 }), found({ date: '2026-10-05', price: 120 }), found({ date: '2026-10-05', price: 120 })], 'PSA 10');
  assert.deepEqual(merged.map(s => [s.date, s.price]), [['2026-10-05', 120], ['2026-09-01', 90]]);
  assert.equal(merged[1].id, 'old-1');
});

test('value is the average of sales, null without', () => {
  assert.equal(salesValue([]), null);
  assert.equal(salesValue([{ price: 10 }, { price: 20.005 }]), 15);
  const s = priceSummary([found({ price: 50, date: '2026-01-01' }), found({ price: 150, date: '2026-03-01', verified: false })]);
  assert.deepEqual([s.count, s.verified, s.average, s.low, s.high, s.latest], [2, 1, 100, 50, 150, '2026-03-01']);
});

test('rowToCard reads database rows, including older rows without newer columns', () => {
  const card = rowToCard({
    id: 'PKM-1', purchase_id: 'PUR-1', name: 'Umbreon VMAX', set_name: 'Evolving Skies', number: '215/203', condition: 'Raw', grade: '',
    cost: '12.50', availability: 'Personal', photos: ['a1.jpg'], sales: [{ id: 's1', date: '2026-01-01', price: 300, grade: 'Raw', cert: '', source: 'eBay', saleType: '', lot: '' }],
    created_at: '2026-01-01T00:00:00.000Z',
  });
  assert.deepEqual([card.category, card.cost, card.sales[0].notes, card.sales[0].url, card.marketValue, card.traits, card.unnumbered], ['Pokemon', 12.5, '', '', 300, [], false]);
  assert.equal(rowToCard({ id: 'x', purchase_id: 'p', name: 'n', set_name: 's', condition: 'Raw', cost: 0, photos: '["b.png"]', traits: '["Rookie"]', category: 'Football' }).photos[0], 'b.png');
});

test('parseEnv reads Vercel-style .env text', () => {
  const update = parseEnv(`# from vercel
DATABASE_URL="postgresql://u:p@ep-x.neon.tech/neondb?sslmode=require"
BLOB_READ_WRITE_TOKEN=vercel_blob_rw_abc
OPEN_API_KEY='sk-test'
UNRELATED=1`);
  assert.deepEqual(update, { databaseUrl: 'postgresql://u:p@ep-x.neon.tech/neondb?sslmode=require', blobToken: 'vercel_blob_rw_abc', openaiKey: 'sk-test' });
  assert.equal(parseEnv('POSTGRES_URL=postgres://x').databaseUrl, 'postgres://x');
});
