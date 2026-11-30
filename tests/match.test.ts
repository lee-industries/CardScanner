import assert from 'node:assert/strict';
import { test } from 'node:test';
import { toCardInput } from '../src/core/draft';
import { findMatches, normalizeNumber, similarity, verdict } from '../src/core/match';
import type { ScannedCard, VaultCard } from '../src/shared/cards';

const scan = (patch: Partial<ScannedCard>): ScannedCard => ({
  found: true, category: 'Pokemon', matchesType: true, name: '', set: '', number: '', year: '', variant: '', language: 'English',
  condition: 'Raw', grade: '', cert: '', serial: '', unnumbered: false, traits: [], confidence: 'high', notes: '', ...patch,
});

let n = 0;
const card = (patch: Partial<VaultCard>): VaultCard => ({
  id: `card-${++n}`, category: 'Pokemon', name: '', set: '', number: '', condition: 'Raw', grade: '', cert: '',
  parallel: '', serial: '', photos: [], marketValue: null, availability: 'Available',
  purchaseId: 'PUR-1', cost: 0, unnumbered: false, traits: [], sales: [], createdAt: '2026-01-01T00:00:00.000Z', ...patch,
});

const vault: VaultCard[] = [
  card({ name: 'Charizard ex', set: 'Scarlet & Violet — 151', number: '199/165', condition: 'Graded', grade: 'PSA 10', cert: '87654321' }),
  card({ name: 'Charizard ex', set: 'Scarlet & Violet — 151', number: '199/165' }),
  card({ name: 'Umbreon VMAX', set: 'Evolving Skies', number: '215/203' }),
  card({ category: 'Football', name: 'Patrick Mahomes II', set: '2017 Panini Prizm', number: '269', parallel: 'Silver' }),
  card({ category: 'Football', name: 'Patrick Mahomes II', set: '2017 Panini Prizm', number: '269' }),
  card({ category: 'Want List', name: 'Pikachu Illustrator', set: 'CoroCoro Promo', number: '' }),
];

test('normalizers', () => {
  assert.equal(normalizeNumber('#006/165'), '6/165');
  assert.equal(normalizeNumber('SV049'), 'sv49');
  assert.equal(normalizeNumber('10/100'), '10/100');
  assert.equal(similarity('Pokémon Charizard-EX', 'pokemon charizard ex'), 1);
  assert.ok(similarity('Charizard ex', 'Charizard ex ') === 1);
  assert.ok(similarity('Umbreon VMAX', 'Umbreon V') > 0.6);
});

test('same cert number means this exact slab is already saved', () => {
  const v = verdict(findMatches(scan({ name: 'Charizard', set: '151', condition: 'Graded', grade: 'PSA 10', cert: '87654321' }), vault));
  assert.equal(v.kind, 'same-slab');
});

test('a raw copy of an owned card is in the vault, ranked above the slab', () => {
  const matches = findMatches(scan({ name: 'Charizard ex', set: 'Scarlet & Violet 151', number: '199/165' }), vault);
  const v = verdict(matches);
  assert.equal(v.kind, 'in-vault');
  assert.equal(v.kind === 'in-vault' && v.copies.length, 2);
  assert.equal(matches[0].card.condition, 'Raw');
});

test('small misreads still match', () => {
  const v = verdict(findMatches(scan({ name: 'Umbreon VMAX', set: 'Evolving Skys', number: '215/203' }), vault));
  assert.equal(v.kind, 'in-vault');
});

test('a different card number in the same set is not a match', () => {
  const v = verdict(findMatches(scan({ name: 'Charizard ex', set: 'Scarlet & Violet — 151', number: '006/165' }), vault));
  assert.notEqual(v.kind, 'in-vault');
});

test('sports: the parallel matters', () => {
  const silver = verdict(findMatches(scan({ category: 'Football', name: 'Patrick Mahomes II', set: '2017 Panini Prizm', number: '269', variant: 'Silver' }), vault));
  assert.equal(silver.kind, 'in-vault');
  assert.equal(silver.kind === 'in-vault' && silver.copies[0].card.parallel, 'Silver');
  assert.equal(silver.kind === 'in-vault' && silver.copies.length, 1);
});

test('categories never cross (a football card is not a Pokémon match)', () => {
  const v = verdict(findMatches(scan({ category: 'Basketball', name: 'Charizard ex', set: 'Scarlet & Violet — 151', number: '199/165' }), vault));
  assert.equal(v.kind, 'new');
});

test('Want List cards are reported as wanted', () => {
  const v = verdict(findMatches(scan({ name: 'Pikachu Illustrator', set: 'CoroCoro Promo' }), vault));
  assert.equal(v.kind, 'wanted');
});

test('an unknown card is new', () => {
  assert.equal(verdict(findMatches(scan({ name: 'Mew ex', set: 'Paldean Fates', number: '232/091' }), vault)).kind, 'new');
});

test('drafts follow Cardfolio rules: Pokémon carry no sports fields, raw cards no grade', () => {
  const p = toCardInput(scan({ name: 'Mew ex', set: 'Paldean Fates', variant: 'Special Illustration Rare', serial: '1/1', grade: 'PSA 9' }), []);
  assert.equal(p.parallel, '');
  assert.equal(p.serial, '');
  assert.equal(p.grade, '');
  const s = toCardInput(scan({ category: 'Football', name: 'Mahomes', set: '2017 Prizm', variant: 'Silver', serial: '37/50', traits: ['Rookie'], condition: 'Graded', grade: 'PSA 10', cert: '123' }), ['a.jpg']);
  assert.deepEqual([s.parallel, s.serial, s.traits, s.grade, s.cert, s.photos], ['Silver', '37/50', ['Rookie'], 'PSA 10', '123', ['a.jpg']]);
});

test('the session type wins over the AI read, and Want List keeps the session rules', () => {
  // AI says Pokémon, but this is a Football session: sports fields are kept, category is Football.
  const misread = scan({ category: 'Pokemon', name: 'Mahomes', set: '2017 Prizm', variant: 'Silver', serial: '37/50' });
  const d = toCardInput(misread, [], 'Football');
  assert.deepEqual([d.category, d.parallel, d.serial], ['Football', 'Silver', '37/50']);
  // A Pokémon session saving to the Want List still drops sports fields.
  const w = toCardInput(scan({ category: 'Football', name: 'Mew', set: '151', serial: '1/1' }), [], 'Pokemon', 'Want List');
  assert.deepEqual([w.category, w.serial], ['Want List', '']);
});
