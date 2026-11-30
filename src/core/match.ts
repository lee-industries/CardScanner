/**
 * Matches a scanned card against the Cardfolio vault.
 *
 * Cardfolio stores every physical card as its own record, so "in the vault" means "you already own copies of
 * this card". Only a slab's cert number proves it's the very same physical card.
 */
import { isSports, type ScannedCard, type VaultCard } from '../shared/cards';

export type Match = {
  card: VaultCard;
  /** 0..1 */
  score: number;
  /** Same grading cert number: this exact physical slab is already saved. */
  sameSlab: boolean;
  reasons: string[];
};

export type Verdict =
  | { kind: 'same-slab'; match: Match }
  | { kind: 'in-vault'; copies: Match[] }
  | { kind: 'wanted'; match: Match }
  | { kind: 'possible'; matches: Match[] }
  | { kind: 'new' };

export const STRONG = 0.82;
export const POSSIBLE = 0.6;

/** Lowercase, no accents or punctuation: "Pokémon: Charizard-EX" → "pokemon charizard ex". */
export function normalize(text: string) {
  return text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/&/g, ' and ').replace(/[^a-z0-9/]+/g, ' ').trim().replace(/\s+/g, ' ');
}

/** "#006/165" → "6/165"; "SV049" → "sv49". */
export function normalizeNumber(text: string) {
  return normalize(text).replace(/\s/g, '').replace(/^#/, '').replace(/(^|\/|[a-z])0+(\d)/g, '$1$2');
}

const bigrams = (s: string) => {
  const out = new Map<string, number>();
  const t = ` ${s} `;
  for (let i = 0; i < t.length - 1; i++) out.set(t.slice(i, i + 2), (out.get(t.slice(i, i + 2)) ?? 0) + 1);
  return out;
};

/** Sørensen–Dice similarity on character pairs, 0..1. Tolerant of small OCR-style misreads. */
export function similarity(a: string, b: string) {
  const x = normalize(a);
  const y = normalize(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  const A = bigrams(x);
  const B = bigrams(y);
  let overlap = 0;
  let total = 0;
  for (const [k, n] of A) { overlap += Math.min(n, B.get(k) ?? 0); total += n; }
  for (const n of B.values()) total += n;
  return (2 * overlap) / total;
}

const printRun = (serial: string) => Number(serial.match(/\/\s*(\d{1,6})\s*$/)?.[1] ?? NaN) || null;

function numberScore(a: string, b: string): number | null {
  const x = normalizeNumber(a);
  const y = normalizeNumber(b);
  if (!x || !y) return null; // unknown on one side: neither helps nor hurts
  if (x === y) return 1;
  // "199" vs "199/165": same card number, one side missing the set total.
  return x.split('/')[0] === y.split('/')[0] ? 0.85 : 0;
}

export function scoreMatch(scan: ScannedCard, card: VaultCard): Match | null {
  if (card.category !== scan.category && card.category !== 'Want List') return null;

  if (scan.cert && card.cert && normalizeNumber(scan.cert) === normalizeNumber(card.cert)) {
    return { card, score: 1, sameSlab: true, reasons: ['Same grading cert #'] };
  }

  const reasons: string[] = [];
  const name = similarity(scan.name, card.name);
  const set = similarity(scan.set, card.set);
  const num = numberScore(scan.number, card.number);

  let score = num === null ? (name * 0.62 + set * 0.38) : (name * 0.45 + set * 0.25 + num * 0.3);
  if (name > 0.9) reasons.push('Name matches');
  if (set > 0.85) reasons.push('Set matches');
  if (num === 1) reasons.push('Card # matches');
  if (num === 0) reasons.push('Different card #');

  if (isSports(scan.category)) {
    const scanParallel = normalize(scan.variant);
    const cardParallel = normalize(card.parallel);
    if (scanParallel !== cardParallel) {
      // Base vs Silver, or Silver vs Gold, is a different card for pricing: at most a "possible" match.
      score -= 0.3;
      reasons.push(`Parallel differs (${card.parallel || 'base'})`);
    }
    const a = printRun(scan.serial);
    const b = printRun(card.serial);
    if (a && b && a !== b) { score -= 0.2; reasons.push(`Print run differs (/${b})`); }
  }

  // Condition and grade don't change which card it is, but the closest copy should rank first.
  if (scan.condition !== card.condition) { score -= 0.03; reasons.push(card.condition === 'Graded' ? `Yours is graded (${card.grade || 'grade unknown'})` : 'Yours is raw'); }
  else if (scan.condition === 'Graded' && normalize(scan.grade) !== normalize(card.grade)) { score -= 0.02; reasons.push(`Different grade (${card.grade || 'unknown'})`); }

  return { card, score: Math.max(0, Math.min(1, score)), sameSlab: false, reasons };
}

export function findMatches(scan: ScannedCard, vault: readonly VaultCard[], limit = 6): Match[] {
  return vault
    .map(card => scoreMatch(scan, card))
    .filter((m): m is Match => m !== null && m.score >= POSSIBLE)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

export function verdict(matches: readonly Match[]): Verdict {
  const slab = matches.find(m => m.sameSlab);
  if (slab) return { kind: 'same-slab', match: slab };
  const strong = matches.filter(m => m.score >= STRONG);
  const owned = strong.filter(m => m.card.category !== 'Want List');
  if (owned.length) return { kind: 'in-vault', copies: owned };
  if (strong.length) return { kind: 'wanted', match: strong[0] };
  if (matches.length) return { kind: 'possible', matches: [...matches] };
  return { kind: 'new' };
}
