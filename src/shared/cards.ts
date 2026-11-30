/**
 * The card data model. CardScanner reads and writes the same Neon database and Blob photo store as the
 * Cardfolio web app, so these shapes follow that database exactly: one row per physical card (`cards`),
 * grouped into purchases (`purchases`), with sales history stored as JSON on the card.
 *
 * If the Cardfolio database gains columns, CardScanner keeps working (it names its columns explicitly);
 * if it renames or drops one, `checkSchema` in src/main/db.ts reports it at connect time.
 */

export const VAULT_CATEGORIES = ['Pokemon', 'Football', 'Basketball', 'Baseball'] as const;
export type VaultCategory = (typeof VAULT_CATEGORIES)[number];
export const CATEGORIES = [...VAULT_CATEGORIES, 'Want List'] as const;
export type Category = (typeof CATEGORIES)[number];
export const WANT_LIST = 'Want List' as const satisfies Category;
export const SPORTS: readonly Category[] = ['Football', 'Basketball', 'Baseball'];
export const isSports = (c: Category) => SPORTS.includes(c);
export const categoryLabel = (c: Category) => (c === 'Pokemon' ? 'Pokémon' : c);

/** Which research workflow a card type uses: Pokémon cards and sports cards are valued differently. */
export type Workflow = 'pokemon' | 'sports';
export const workflowFor = (c: VaultCategory): Workflow => (c === 'Pokemon' ? 'pokemon' : 'sports');

export const TRAITS = ['Rookie', 'Auto', 'Patch', 'Short Print'] as const;
export type Trait = (typeof TRAITS)[number];

export type Availability = 'Available' | 'Reserved' | 'Personal';

/** One entry in a card's sales history (the `sales` JSON column). */
export type SaleRecord = {
  id: string;
  date: string;
  price: number;
  grade: string;
  cert: string;
  source: string;
  saleType: string;
  /** eBay item number, when known. */
  lot: string;
  notes: string;
  /** Where the sale was seen, for citing it. */
  url: string;
};

/** What the AI read off the photos. Every field is a suggestion the user confirms. */
export type ScannedCard = {
  found: boolean;
  /** Always the session's type: the AI is told what it's looking at. */
  category: VaultCategory;
  /** False when the AI thinks the card isn't the session's type (e.g. a Pokémon card in a Football session). */
  matchesType: boolean;
  name: string;
  set: string;
  number: string;
  year: string;
  variant: string;
  language: string;
  condition: 'Raw' | 'Graded';
  grade: string;
  cert: string;
  serial: string;
  unnumbered: boolean;
  traits: Trait[];
  confidence: 'high' | 'medium' | 'low';
  notes: string;
};

/**
 * A sold listing the research found. `source` is where it sold; `seenOn` is the site that reported it.
 * `verified`: read from a real page (PriceCharting/SportsCardsPro sold tables, or a page showing its eBay item number).
 */
export type FoundSale = {
  date: string;
  price: number;
  grade: string;
  source: string;
  saleType: string;
  seenOn: string;
  url: string;
  title: string;
  verified: boolean;
};

/** A picture found online. `id` refers to bytes the main process already downloaded and checked. */
export type FoundImage = { id: string; label: string };

export type Research = {
  workflow: Workflow;
  matchedTitle: string;
  sales: FoundSale[];
  images: FoundImage[];
  /** Pokémon: the official set name when it clearly differs from what the AI read (empty otherwise). */
  suggestedSet: string;
  /** Where the verified sales came from, e.g. the PriceCharting page. */
  priceGuideUrl: string;
};

/** A new card before it's saved. Photos and sales are attached at save time. */
export type CardInput = {
  category: Category;
  name: string;
  set: string;
  number: string;
  condition: 'Raw' | 'Graded';
  grade: string;
  cert: string;
  cost: number;
  availability: Availability;
  photos: string[];
  parallel: string;
  serial: string;
  unnumbered: boolean;
  traits: Trait[];
};

/** A saved card, as read from the database. */
export type VaultCard = {
  id: string;
  purchaseId: string;
  category: Category;
  name: string;
  set: string;
  number: string;
  condition: 'Raw' | 'Graded';
  grade: string;
  cert: string;
  cost: number;
  parallel: string;
  serial: string;
  unnumbered: boolean;
  traits: Trait[];
  photos: string[];
  sales: SaleRecord[];
  /** Average of the card's sales; null when it has none. */
  marketValue: number | null;
  availability: Availability;
  createdAt: string;
};

/** Where a new card's photo comes from: the scan crop, or a picture the research found. */
export type PhotoChoice = { kind: 'scan' } | { kind: 'web'; imageId: string } | { kind: 'none' };

/** A card in a batch to save: the entry, its photo, and the found sales chosen for its sales history. */
export type NewCard = { card: CardInput; scanJpeg: Uint8Array | null; photo: PhotoChoice; sales: FoundSale[] };

export type NewPurchase = { source: string; purchasedAt: string; notes: string; cards: NewCard[] };
