/**
 * The found-sales pipeline, per workflow:
 *   1. In parallel: AI web search for sold listings + pictures, the price guide's own search, and official data (Pokémon).
 *   2. Fetch the price-guide card page and the pages the AI cited.
 *   3. Verified sales from the price guide's sold table for the card's grade; AI sales kept as extras, verified only
 *      when a fetched page backs them up.
 *   4. Pictures: official scans and page images, downloaded and checked (portrait, real image) and kept in memory
 *      so the one you choose is saved without downloading it again.
 */
import { randomUUID } from 'node:crypto';
import {
  bestSearchResult, ebayItemId, isPriceGuideCard, pageImage, pageTitle, placeholderId, priceGuideSales, searchTerms, verifyAiSales, type Page,
} from '../core/price-guide';
import { differentSet } from './workflows/pokemon';
import type { FoundImage, FoundSale, Research, ScannedCard } from '../shared/cards';
import { AiError, callOpenAi, fetchPage, safeFetch, type FetchedPage } from './net';
import { getSettings } from './settings';
import { workflow, type CardWorkflow, type ResearchQuery } from './workflows';

const MAX_SALES = 20;
const MAX_GUIDE_SALES = 15;
const MAX_AI_SALES = 15;
const MAX_IMAGES = 4;

const SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['matchedTitle', 'sales', 'pages', 'imageUrls'],
  properties: {
    matchedTitle: { type: 'string' },
    sales: { type: 'array', items: {
      type: 'object', additionalProperties: false,
      required: ['date', 'price', 'grade', 'source', 'saleType', 'seenOn', 'url', 'title'],
      properties: {
        date: { type: 'string' }, price: { type: 'number' }, grade: { type: 'string' }, source: { type: 'string' },
        saleType: { type: 'string' }, seenOn: { type: 'string' }, url: { type: 'string' }, title: { type: 'string' },
      },
    } },
    pages: { type: 'array', items: { type: 'string' } },
    imageUrls: { type: 'array', items: { type: 'string' } },
  },
} as const;

const text = (value: unknown, max: number) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
const httpsUrl = (value: unknown) => { const u = text(value, 600); return /^https:\/\/[^\s]+$/i.test(u) ? u : ''; };
const pastDate = (value: unknown) => {
  const d = text(value, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d)) && d <= new Date().toISOString().slice(0, 10) ? d : '';
};

async function aiSearch(flow: CardWorkflow, q: ResearchQuery) {
  const body = await callOpenAi('responses', {
    model: getSettings().searchModel || 'gpt-5-mini',
    reasoning: { effort: 'low' },
    tools: [{ type: 'web_search' }],
    input: flow.researchPrompt(q),
    text: { format: { type: 'json_schema', name: 'card_research', strict: true, schema: SCHEMA } },
  }, 120_000, 'Searching for sales');

  const message = (body.output ?? []).find((o: { type?: string }) => o.type === 'message');
  const content = (message?.content ?? []).find((c: { type?: string }) => c.type === 'output_text');
  let raw: Record<string, unknown>;
  try { raw = JSON.parse(content?.text ?? ''); }
  catch { throw new AiError('The sales search returned an unreadable answer. Please try again.'); }

  const seen = new Set<string>();
  const sales: FoundSale[] = (Array.isArray(raw.sales) ? raw.sales : []).flatMap((s: Record<string, unknown>) => {
    const date = pastDate(s.date);
    const price = typeof s.price === 'number' && Number.isFinite(s.price) && s.price > 0 && s.price < 10_000_000 ? Math.round(s.price * 100) / 100 : 0;
    if (!date || !price) return [];
    const key = `${date}|${price}|${text(s.source, 80).toLowerCase()}`;
    if (seen.has(key)) return [];
    seen.add(key);
    return [{ date, price, grade: text(s.grade, 40), source: text(s.source, 80), saleType: text(s.saleType, 40), seenOn: text(s.seenOn, 60), url: httpsUrl(s.url), title: text(s.title, 200), verified: false }];
  }).sort((a, b) => b.date.localeCompare(a.date)).slice(0, MAX_AI_SALES);

  // Pages the search actually visited (citations) are more trustworthy than URLs the model typed out.
  const cited: string[] = (content?.annotations ?? []).filter((a: { type?: string }) => a.type === 'url_citation').map((a: { url?: string }) => httpsUrl(a.url));
  const pages = Array.from(new Set([...(Array.isArray(raw.pages) ? raw.pages.map(httpsUrl) : []), ...sales.map(s => s.url), ...cited].filter(Boolean)));
  const imageUrls = Array.from(new Set((Array.isArray(raw.imageUrls) ? raw.imageUrls.map(httpsUrl) : []).filter(Boolean)));
  return { matchedTitle: text(raw.matchedTitle, 200), sales, pages, imageUrls };
}

/** Searches the workflow's price guide and returns the card's page. */
async function findGuidePage(flow: CardWorkflow, q: ResearchQuery): Promise<FetchedPage | null> {
  for (const terms of searchTerms(q)) {
    const page = await fetchPage(`${flow.priceGuide.origin}/search-products?type=prices&q=${encodeURIComponent(terms)}`);
    if (!page) continue;
    if (isPriceGuideCard(page.url)) return page; // one match: the site jumped straight to it
    const url = bestSearchResult(page.html, q);
    if (url && isPriceGuideCard(url)) return fetchPage(url);
  }
  return null;
}

// ---------- Pictures ----------

type Cached = { bytes: Buffer; ext: 'jpg' | 'png' | 'webp' };
const images = new Map<string, Cached>();
const MAX_CACHED = 60;

export const cachedImage = (id: string) => images.get(id) ?? null;

export function imageExtension(bytes: Buffer): Cached['ext'] | null {
  if (bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255]))) return 'jpg';
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'png';
  if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  return null;
}

/** Pixel size from the file header (no decoding). */
function imageSize(bytes: Buffer, ext: Cached['ext']): { width: number; height: number } | null {
  try {
    if (ext === 'png') return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
    if (ext === 'webp') {
      const chunk = bytes.toString('ascii', 12, 16);
      if (chunk === 'VP8 ') return { width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff };
      if (chunk === 'VP8L') { const bits = bytes.readUInt32LE(21); return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 }; }
      if (chunk === 'VP8X') return { width: bytes.readUIntLE(24, 3) + 1, height: bytes.readUIntLE(27, 3) + 1 };
      return null;
    }
    let i = 2;
    while (i + 9 < bytes.length) {
      if (bytes[i] !== 0xff) return null;
      const marker = bytes[i + 1];
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { width: bytes.readUInt16BE(i + 7), height: bytes.readUInt16BE(i + 5) };
      i += 2 + bytes.readUInt16BE(i + 2);
    }
  } catch { /* unreadable header */ }
  return null;
}

/** Downloads a picture, keeps it only if it's a real portrait card image (landscape images are banners), and caches it. */
async function keepImage(url: string, label: string): Promise<FoundImage | null> {
  try {
    const { bytes } = await safeFetch(url, { maxBytes: 5 * 1024 * 1024, timeoutMs: 8000, accept: 'image/avif,image/webp,image/png,image/jpeg,*/*;q=0.5' });
    const ext = imageExtension(bytes);
    if (!ext || bytes.length < 4000) return null;
    const size = imageSize(bytes, ext);
    if (size && size.height < size.width * 1.15) return null;
    const id = randomUUID();
    images.set(id, { bytes, ext });
    while (images.size > MAX_CACHED) images.delete(images.keys().next().value!);
    return { id, label };
  } catch {
    return null;
  }
}

async function findImages(pages: Page[], aiImageUrls: string[], official: { url: string; label: string }[]): Promise<FoundImage[]> {
  const fromPages = pages.map(pageImage).filter((o): o is { url: string; label: string } => Boolean(o));
  const candidates = [...official, ...fromPages, ...aiImageUrls.slice(0, 4).map(url => ({ url, label: (() => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return 'Web'; } })() }))];
  const unique = candidates.filter((c, i) => candidates.findIndex(o => o.url === c.url) === i).slice(0, 10);
  const kept = await Promise.all(unique.map(c => keepImage(c.url, c.label)));
  return kept.filter((c): c is FoundImage => Boolean(c)).slice(0, MAX_IMAGES);
}

// ---------- The pipeline ----------

export async function researchCard(card: ScannedCard): Promise<Research> {
  if (!card.name.trim()) throw new AiError('Add the card name first.');
  const flow = workflow(card.category);
  const q: ResearchQuery = card;

  const [ai, direct, official] = await Promise.all([
    aiSearch(flow, q).catch((error: unknown) => (error instanceof Error ? error : new Error(String(error)))),
    findGuidePage(flow, q),
    flow.official(q),
  ]);
  // The AI search failing only matters when the price guide found nothing either.
  if (ai instanceof Error && !direct) throw ai;
  const found = ai instanceof Error ? { matchedTitle: '', sales: [] as FoundSale[], pages: [] as string[], imageUrls: [] as string[] } : ai;

  const guideUrl = direct ? null : found.pages.find(isPriceGuideCard);
  const others = found.pages.filter(u => !isPriceGuideCard(u) && !/ebay\.[a-z.]+\/(sch|b)\//i.test(u) && !placeholderId(ebayItemId(u))).slice(0, 5);
  const fetched = (await Promise.all([direct ?? (guideUrl ? fetchPage(guideUrl) : null), ...others.map(fetchPage)])).filter((p): p is FetchedPage => Boolean(p));

  const guide = fetched.find(p => isPriceGuideCard(p.url));
  const guideSales = guide ? priceGuideSales(guide, q).slice(0, MAX_GUIDE_SALES) : [];
  const extra = verifyAiSales(found.sales, guideSales, fetched);
  const sales = [...guideSales, ...extra].sort((a, b) => b.date.localeCompare(a.date)).slice(0, MAX_SALES);

  return {
    workflow: flow.id,
    matchedTitle: found.matchedTitle || (guide ? pageTitle(guide.html) : ''),
    sales,
    images: await findImages(fetched, found.imageUrls, official.imageUrls),
    suggestedSet: differentSet(card.set, official.setName) ? official.setName : '',
    priceGuideUrl: guide?.url ?? '',
  };
}
