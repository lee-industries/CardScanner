/**
 * Sports workflow (Baseball, Basketball, Football). Identity is player + year & product + card number + parallel;
 * value is driven by rarity: the parallel, the serial-number print run (/50), and rookie, autograph and patch.
 * Verified sales come from SportsCardsPro's sold tables (PriceCharting's sister site for sports cards).
 */
import { CONFIDENCE_RULE, PAGES_AND_IMAGES, PHOTO_CONTEXT, SALE_FIELDS, SLAB_RULES, type CardWorkflow, type ResearchQuery } from './types';

const LEAGUES: Record<string, string> = { Football: 'NFL or college football', Basketball: 'NBA, WNBA or college basketball', Baseball: 'MLB, minor-league or prospect baseball' };

/** "37/250" or "/250" → 250. */
export const printRun = (serial: string) => Number(serial.match(/\/\s*(\d{1,6})\s*$/)?.[1] ?? NaN) || null;

const describe = (q: ResearchQuery) => [`${q.category} card`, q.name, q.set && `from ${q.set}`, q.number && `#${q.number}`, q.variant && `${q.variant} parallel`,
  q.serial && `serial-numbered ${q.serial}`, ...q.traits.map(t => (t === 'Rookie' ? 'rookie card' : t === 'Auto' ? 'autograph' : t === 'Patch' ? 'patch/relic' : 'short print'))].filter(Boolean).join(', ');

export const sports: CardWorkflow = {
  id: 'sports',
  priceGuide: { origin: 'https://www.sportscardspro.com', name: 'SportsCardsPro' },

  identifyPrompt: category => `You identify ${category.toLowerCase()} trading cards (${LEAGUES[category]}). ${PHOTO_CONTEXT}
The user says this is a ${category} card. Return:
- matchesType: false only if this is clearly not a ${category} card (e.g. a Pokémon card, or a card from another sport); otherwise true.
- name: the player's name as printed, e.g. "Patrick Mahomes II", "Victor Wembanyama", "Shohei Ohtani".
- set: year + brand + product only, e.g. "2017 Panini Prizm", "2018 Topps Chrome", "2023 Bowman Chrome Draft". The parallel goes in variant, not here.
- number: the card number as printed, e.g. "269", "RC-12", "BCP-1" (no leading "#").
- year: the 4-digit year of the product.
- variant: the parallel or insert, e.g. "Silver", "Gold Wave", "Red Refractor", "Kaboom!", "Downtown". Read the color and pattern of the card's finish and any parallel name on the back. Empty for the base card.
- serial: the serial-number stamp exactly as printed, e.g. "37/250", "1/1". Empty if not numbered or unreadable. Never guess digits.
- traits: any that clearly apply: "Rookie" (RC logo or a rookie card), "Auto" (on-card or sticker autograph), "Patch" (memorabilia or relic swatch), "Short Print" (marked SP/SSP or a known short print).
- language: usually "English".
${SLAB_RULES}
${CONFIDENCE_RULE}
- notes: one short sentence on anything uncertain (e.g. "Parallel color unclear under glare."). Empty if nothing.
Set found=false only if no trading card is visible. Use empty strings for anything unknown; never invent a card number.`,

  researchPrompt: q => {
    const graded = q.condition === 'Graded' && q.grade;
    const run = printRun(q.serial);
    return `Card: ${describe(q)}.
Condition wanted: ${graded ? `graded ${q.grade}${q.cert ? ` (cert ${q.cert})` : ''}` : 'raw / ungraded'}.

1) Find recent SOLD sales of this exact card: same player, same year and product, same card number, and the same parallel (${q.variant ? `"${q.variant}"; the base card and other colors are different cards` : 'the base card, not a parallel'})${run ? `, numbered to /${run} (any copy number of the /${run} print run counts)` : ''}${q.traits.includes('Auto') ? ', with the autograph' : ''}, ${graded ? `in the same grade (${q.grade})` : 'raw / ungraded only'}.
Good sources: SportsCardsPro sold listings, eBay sold listings, 130point, Goldin, Fanatics Collect, PSA Auction Prices Realized, Card Ladder.
${SALE_FIELDS}

${PAGES_AND_IMAGES('SportsCardsPro')}`;
  },

  // No free official database for sports cards; pictures come from the pages the research finds.
  official: async () => ({ imageUrls: [], setName: '' }),
};
