import type { ScannedCard, VaultCategory, Workflow } from '../../shared/cards';

/** What research needs to know about a card (the confirmed identification). */
export type ResearchQuery = Pick<ScannedCard, 'category' | 'name' | 'set' | 'number' | 'year' | 'variant' | 'language' | 'condition' | 'grade' | 'cert' | 'serial' | 'traits'>;

export type OfficialMatch = { imageUrls: { url: string; label: string }[]; setName: string };

/**
 * Everything that differs between identifying and researching a Pokémon card and a sports card.
 * Pokémon: card name, expansion and collector number; value driven by grade (PSA 10 vs raw) and printing.
 * Sports: player, year & product, parallel; value driven by rarity (print run, parallel, rookie/auto/patch).
 */
export interface CardWorkflow {
  id: Workflow;
  /** System prompt for reading the card from photos. The session's type is given, never guessed. */
  identifyPrompt(category: VaultCategory): string;
  /** Web-search prompt for recent sold listings and pictures. */
  researchPrompt(q: ResearchQuery): string;
  /** The price guide whose sold-listings table gives verified sales. */
  priceGuide: { origin: string; name: string };
  /** Official card data (pictures, and the exact set name) where a free source exists. */
  official(q: ResearchQuery): Promise<OfficialMatch>;
}

export const CONFIDENCE_RULE = '- confidence: high only if name, set and number are all clearly readable or certain.';
export const SLAB_RULES = `- condition: "Graded" only if the card is in a grading slab (PSA, BGS/Beckett, CGC, SGC, TAG); otherwise "Raw".
- grade: for slabs, the company and grade from the label, e.g. "PSA 10", "BGS 9.5", "CGC 9". Empty for raw cards.
- cert: for slabs, the certification number digits from the label. Empty otherwise. Never guess digits.`;
export const PHOTO_CONTEXT = 'Photos come from a fixed overhead camera over a black desk: the card is flat, possibly in a sleeve, toploader or graded slab, with possible glare.';
export const SALE_FIELDS = `Return up to 10 of the most recent individual sales, newest first, each with:
- date as YYYY-MM-DD (skip the sale if the day is unknown), price in USD as a number,
- grade as listed (e.g. "PSA 10", or "Raw"),
- source: the marketplace where it sold, e.g. "eBay", "Goldin", "Fanatics Collect" (just the name),
- saleType: "Auction", "Best Offer" or "Fixed Price" if known, else "",
- seenOn: the website where you saw the sale, e.g. "PriceCharting", "130point", "eBay",
- url: the page where you saw it (an eBay item URL if available), title: the listing title if shown.
Completed sales only, never active or unsold listings. Only include sales you actually saw on a page; never estimate or invent sales.`;
export const PAGES_AND_IMAGES = (guide: string) => `2) pages: up to 5 URLs of pages dedicated to this exact card that show a clear picture of it (its ${guide} page, a TCGplayer or eBay listing, a card database page).
3) imageUrls: direct image file URLs of the card front that you saw on those pages, if any. Empty if not seen; never make one up.
4) matchedTitle: the card's full name as the sources call it.`;
