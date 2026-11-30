/**
 * Pokémon workflow. Identity is card name + expansion + collector number (+ printing: holo, reverse, 1st edition);
 * value is driven by grade. Verified sales come from PriceCharting's sold tables, split by grade, and official
 * scans plus the exact set name come from TCGdex (free, no key).
 */
import { collectorNumber } from '../../core/price-guide';
import { fetchJson } from '../net';
import { CONFIDENCE_RULE, PAGES_AND_IMAGES, PHOTO_CONTEXT, SALE_FIELDS, SLAB_RULES, type CardWorkflow, type OfficialMatch, type ResearchQuery } from './types';

const tokens = (s: string) => new Set(s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean));
export const overlap = (a: string, b: string) => { const t = tokens(b); let n = 0; for (const w of tokens(a)) if (t.has(w)) n++; return n; };
/** True when two set names share no words, e.g. "Chilling Reign" vs "Evolving Skies" (not "Scarlet & Violet — 151" vs "151"). */
export const differentSet = (a: string, b: string) => Boolean(a.trim() && b.trim()) && overlap(a, b) === 0;

const describe = (q: ResearchQuery) => ['Pokémon TCG card', q.name, q.set && `from ${q.set}`, q.number && `#${q.number}`, q.year && `(${q.year})`, q.variant,
  q.language && q.language !== 'English' ? `${q.language} version` : ''].filter(Boolean).join(' ');

export const pokemon: CardWorkflow = {
  id: 'pokemon',
  priceGuide: { origin: 'https://www.pricecharting.com', name: 'PriceCharting' },

  identifyPrompt: () => `You identify Pokémon TCG cards. ${PHOTO_CONTEXT}
The user says this is a Pokémon card. Return:
- matchesType: false only if this is clearly not a Pokémon TCG card (e.g. a sports card); otherwise true.
- name: the card name exactly as printed, including suffixes: "Charizard ex", "Umbreon VMAX", "Pikachu V", "Mewtwo GX", "Dark Charizard".
- set: the English expansion name, e.g. "Scarlet & Violet — 151", "Evolving Skies", "Base Set", "Crown Zenith". Use the set symbol and the number's total (the "/165") to tell sets apart. Japanese cards: the Japanese set name in English, e.g. "VSTAR Universe".
- number: the collector number as printed: "199/165", "TG30/TG30", "SWSH050", "GG56/GG70" (no leading "#").
- year: the 4-digit copyright year if readable.
- variant: the printing or rarity that changes price, e.g. "Holo", "Reverse Holo", "1st Edition", "Shadowless", "Full Art", "Illustration Rare", "Special Illustration Rare", "Alternate Art", "Gold". Empty for a regular non-holo card.
- language: "English", "Japanese", etc.
${SLAB_RULES}
- serial and traits: always empty (sports only).
${CONFIDENCE_RULE}
- notes: one short sentence on anything uncertain (e.g. "Set symbol unreadable; number suggests 151."). Empty if nothing.
Set found=false only if no trading card is visible. Use empty strings for anything unknown; never invent a card number.`,

  researchPrompt: q => {
    const graded = q.condition === 'Graded' && q.grade;
    return `Card: ${describe(q)}.
Condition wanted: ${graded ? `graded ${q.grade}${q.cert ? ` (cert ${q.cert})` : ''}` : 'raw / ungraded (near mint)'}.

1) Find recent SOLD sales of this exact Pokémon card: same set, same collector number, same printing (holo vs reverse holo vs 1st edition are different prices), ${graded ? `in the same grade (${q.grade}; a PSA 9 is not a PSA 10)` : 'raw / ungraded only (not graded slabs)'}.
Good sources: PriceCharting sold listings, eBay sold listings, 130point, PSA Auction Prices Realized${graded ? '' : ', TCGplayer sales history'}.
${SALE_FIELDS}

${PAGES_AND_IMAGES('PriceCharting')}`;
  },

  async official(q): Promise<OfficialMatch> {
    const none = { imageUrls: [], setName: '' };
    if (!q.name || !q.number || (q.language && q.language !== 'English')) return none;
    const number = collectorNumber(q.number);
    const name = q.name.replace(/\s*\(.*?\)\s*/g, ' ').trim();
    try {
      const list = await fetchJson(`https://api.tcgdex.net/v2/en/cards?name=${encodeURIComponent(name)}&localId=${encodeURIComponent(number)}`) as { id: string; localId: string; name: string; image?: string }[];
      const matches = (Array.isArray(list) ? list : []).filter(c => c.image && collectorNumber(c.localId) === number).slice(0, 6);
      if (!matches.length) return none;
      // Several printings can share a name and number; rank them by how well the set name matches.
      const details = await Promise.all(matches.map(c => fetchJson(`https://api.tcgdex.net/v2/en/cards/${encodeURIComponent(c.id)}`).catch(() => null))) as ({ set?: { name?: string } } | null)[];
      const setOf = (i: number) => details[i]?.set?.name ?? '';
      const score = (i: number) => overlap(q.set, setOf(i)) * 2 + overlap(q.name, matches[i].name);
      const order = matches.map((_, i) => i).sort((a, b) => score(b) - score(a));
      return {
        imageUrls: order.map(i => ({ url: `${matches[i].image}/high.png`, label: matches.length > 1 && setOf(i) ? `Official · ${setOf(i)}` : 'Official scan' })),
        // Only a single unambiguous printing is trusted enough to correct the set name.
        setName: matches.length === 1 ? setOf(0) : '',
      };
    } catch {
      return none;
    }
  },
};
