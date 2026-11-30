/**
 * Rules for records written to the shared database. These follow the Cardfolio web app's own validation, so a card
 * saved from the scanner is indistinguishable from one entered on the website:
 * - raw cards have no grade or cert; Pokémon cards carry no sports fields (parallel, serial, traits);
 * - a serial stamp turns "not serial-numbered" off;
 * - value is the average of the card's sales, or null with none.
 */
import { z } from 'zod';
import { CATEGORIES as CATEGORIES_ALL, type CardInput, type FoundSale, type SaleRecord, type VaultCard, TRAITS } from '../shared/cards';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine(v => !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v, 'Enter a valid date');
const httpsUrl = z.string().trim().max(600).regex(/^(https:\/\/\S+)?$/, 'Links must start with https://').default('');

export const PHOTO_NAME = /^[a-f0-9-]+\.(jpg|png|webp)$/;

export const saleSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]{1,40}$/),
  date: isoDate,
  price: z.number().min(0).max(10000000),
  grade: z.string().trim().max(40),
  cert: z.string().trim().max(40),
  source: z.string().trim().max(80),
  saleType: z.string().trim().max(40),
  lot: z.string().trim().max(60),
  notes: z.string().trim().max(500).default(''),
  url: httpsUrl,
});
export const salesSchema = z.array(saleSchema).max(100);

type Isolatable = { category: CardInput['category']; condition: 'Raw' | 'Graded'; grade: string; cert: string; serial: string; unnumbered: boolean; parallel: string; traits: CardInput['traits'] };

/** Keeps each card type's data to itself (Want List cards keep everything, since they can be either kind). */
export function isolate<T extends Isolatable>(card: T): T {
  const graded = card.condition === 'Graded' ? card : { ...card, grade: '', cert: '' };
  if (graded.category === 'Pokemon') return { ...graded, parallel: '', serial: '', unnumbered: false, traits: [] };
  return graded.serial ? { ...graded, unnumbered: false } : graded;
}

export const cardSchema = z.object({
  category: z.enum(CATEGORIES_ALL),
  name: z.string().trim().min(1, 'Add the card name.').max(120),
  set: z.string().trim().min(1, 'Add the set.').max(120),
  number: z.string().trim().max(40),
  condition: z.enum(['Raw', 'Graded']),
  cost: z.number().min(0).max(10000000),
  availability: z.enum(['Available', 'Reserved', 'Personal']),
  photos: z.array(z.string().regex(PHOTO_NAME)).max(6),
  grade: z.string().trim().max(40).default(''),
  cert: z.string().trim().max(20).regex(/^[A-Za-z0-9-]*$/, 'Cert numbers are letters and digits only.').default(''),
  parallel: z.string().trim().max(60).default(''),
  serial: z.string().trim().max(20).default(''),
  unnumbered: z.boolean().default(false),
  traits: z.array(z.enum(TRAITS)).max(TRAITS.length).default([]),
}).transform(isolate);

export const purchaseSchema = z.object({
  source: z.string().trim().min(1, 'Add where the cards came from.').max(120),
  purchasedAt: isoDate,
  notes: z.string().trim().max(2000),
});

/** The first problem with a new card entry, in plain words, or null when it can be saved. */
export function cardProblem(card: CardInput): string | null {
  const parsed = cardSchema.safeParse(card);
  return parsed.success ? null : parsed.error.issues[0]?.message ?? 'Check the card details.';
}

/** Average sale price, rounded to cents; null with no sales. */
export function salesValue(sales: readonly Pick<SaleRecord, 'price'>[]): number | null {
  if (!sales.length) return null;
  return Math.round((sales.reduce((n, s) => n + s.price, 0) / sales.length) * 100) / 100;
}

const ebayItem = (url: string) => url.match(/ebay\.[a-z.]+\/itm\/(?:[^/?#]+\/)?(\d{9,15})/i)?.[1] ?? '';

/** A found sale as a sales-history record; the notes say where it came from (same wording as the website's scan). */
export function toSaleRecord(sale: FoundSale, fallbackGrade: string, id: string = crypto.randomUUID()): SaleRecord {
  const lot = /ebay/i.test(sale.source) ? ebayItem(sale.url) : '';
  const via = sale.seenOn && sale.seenOn.toLowerCase() !== sale.source.toLowerCase() ? ` via ${sale.seenOn}` : '';
  return {
    id, date: sale.date, price: sale.price, grade: (sale.grade || fallbackGrade).slice(0, 40), cert: '',
    source: (sale.source || sale.seenOn || 'Web').slice(0, 80), saleType: sale.saleType.slice(0, 40), lot,
    url: /^https:\/\/\S+$/.test(sale.url) ? sale.url.slice(0, 600) : '',
    notes: `${sale.verified ? 'Found online' : 'AI web search (unverified)'}${via}`.slice(0, 500),
  };
}

/** True when a sales history already has this sale (same day and price). */
export const hasSale = (history: readonly Pick<SaleRecord, 'date' | 'price'>[], sale: Pick<FoundSale, 'date' | 'price'>) =>
  history.some(s => s.date === sale.date && Math.abs(s.price - sale.price) < 0.005);

/** Adds found sales to an existing history, skipping ones it already has; newest first, capped at 100. */
export function mergeSales(history: readonly SaleRecord[], found: readonly FoundSale[], fallbackGrade: string): SaleRecord[] {
  const added = found.filter((s, i) => !hasSale(history, s) && found.findIndex(o => o.date === s.date && o.price === s.price) === i)
    .map(s => toSaleRecord(s, fallbackGrade));
  return [...history, ...added].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 100);
}

export type PriceSummary = { count: number; verified: number; average: number | null; low: number | null; high: number | null; latest: string | null };

/** Count, average and range of a list of sales (e.g. the found sales chosen for a card). */
export function priceSummary(sales: readonly (Pick<FoundSale, 'price' | 'date'> & { verified?: boolean })[]): PriceSummary {
  if (!sales.length) return { count: 0, verified: 0, average: null, low: null, high: null, latest: null };
  const prices = sales.map(s => s.price);
  return {
    count: sales.length,
    verified: sales.filter(s => s.verified).length,
    average: salesValue(sales),
    low: Math.min(...prices),
    high: Math.max(...prices),
    latest: [...sales].sort((a, b) => b.date.localeCompare(a.date))[0].date,
  };
}

export const usd = (n: number | null) => (n === null ? '—' : `$${n.toLocaleString('en-US', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`);

/** The grade a sale of this card is recorded under: the slab's grade, or Raw. */
export const saleGrade = (card: Pick<CardInput, 'condition' | 'grade'>) => (card.condition === 'Graded' && card.grade.trim() ? card.grade.trim() : 'Raw');

// ---------- Reading rows ----------

const normalizeTraits = (raw: unknown) => {
  const list = typeof raw === 'string' ? (() => { try { return JSON.parse(raw || '[]'); } catch { return []; } })() : raw;
  return Array.isArray(list) ? TRAITS.filter(t => list.includes(t)) : [];
};
const asJsonArray = (raw: unknown): unknown[] => {
  const value = typeof raw === 'string' ? (() => { try { return JSON.parse(raw); } catch { return []; } })() : raw;
  return Array.isArray(value) ? value : [];
};

/** A `cards` row as a VaultCard. Tolerant of older rows, like the website is. */
export function rowToCard(r: Record<string, unknown>): VaultCard {
  const sales = asJsonArray(r.sales).map(s => ({ notes: '', url: '', cert: '', lot: '', saleType: '', ...(s as object) })) as SaleRecord[];
  const category = (CATEGORIES_ALL as readonly unknown[]).includes(r.category) ? r.category as VaultCard['category'] : 'Pokemon';
  return {
    id: String(r.id),
    purchaseId: String(r.purchase_id),
    category,
    name: String(r.name),
    set: String(r.set_name),
    number: String(r.number ?? ''),
    condition: r.condition === 'Graded' ? 'Graded' : 'Raw',
    grade: String(r.grade ?? ''),
    cert: String(r.cert ?? ''),
    cost: Number(r.cost),
    parallel: String(r.parallel ?? ''),
    serial: String(r.serial ?? ''),
    unnumbered: r.unnumbered === true,
    traits: normalizeTraits(r.traits),
    photos: asJsonArray(r.photos).filter((p): p is string => typeof p === 'string'),
    sales,
    marketValue: salesValue(sales),
    availability: (['Available', 'Reserved', 'Personal'] as const).find(a => a === r.availability) ?? 'Available',
    createdAt: String(r.created_at),
  };
}
