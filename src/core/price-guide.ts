/**
 * Reading real sold listings from PriceCharting (Pokémon) and SportsCardsPro (sports) card pages, and checking
 * AI-reported sales against fetched pages. Pure functions on HTML strings, so they're unit-tested without network.
 */
import type { FoundSale } from '../shared/cards';

export type Page = { url: string; html: string };
export type SaleQuery = { name: string; set: string; number: string; variant: string; condition: 'Raw' | 'Graded'; grade: string };

/** "199/165" → "199", "004" → "4", "TG30/TG30" → "tg30". */
export const collectorNumber = (n: string) => n.split('/')[0].trim().toLowerCase().replace(/^0+(?=\w)/, '');

export const isPriceGuideCard = (url: string) => /^https:\/\/(www\.)?(pricecharting|sportscardspro)\.com\/game\/[^/?#]+\/[^/?#]+/i.test(url);
export const priceSiteName = (url: string) => (/sportscardspro\.com/i.test(url) ? 'SportsCardsPro' : 'PriceCharting');

const words = (s: string) => new Set(s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean));
const shared = (a: string, b: string) => { const t = words(b); let n = 0; for (const w of words(a)) if (t.has(w)) n++; return n; };
const decode = (s: string) => s.replace(/&amp;/g, '&').replace(/&#39;|&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ');
const plain = (s: string) => decode(s.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

/** Search terms to try, most specific first. */
export function searchTerms(q: SaleQuery): string[] {
  const number = q.number ? collectorNumber(q.number) : '';
  return Array.from(new Set([[q.name, q.set, number].filter(Boolean).join(' '), [q.name, number].filter(Boolean).join(' ')]));
}

/** Picks the best card from a search results page: same number and name, then closest set and parallel. */
export function bestSearchResult(html: string, q: SaleQuery): string | null {
  const number = q.number ? collectorNumber(q.number) : '';
  const wanted = `${q.name} ${q.set} ${q.variant}`;
  let best: { url: string; score: number } | null = null;
  for (const m of html.matchAll(/<tr id="product-\d+"[\s\S]*?<td class="title">\s*<a href="(https:[^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?console-in-title">\s*<a[^>]*>([\s\S]*?)<\/a>/g)) {
    const [, url, rawTitle, rawConsole] = m;
    const title = plain(rawTitle);
    const setName = plain(rawConsole);
    const titleNumber = title.match(/#\s*([\w-]+)/)?.[1];
    if (number && (!titleNumber || collectorNumber(titleNumber) !== number)) continue;
    const nameHits = shared(q.name, title.replace(/\[.*?\]|#\S+/g, ''));
    if (!nameHits) continue;
    // A bracketed parallel ("[Silver Prizm]", "[Reverse Holo]") should only win when the query mentions it.
    const parallel = title.match(/\[(.*?)\]/)?.[1] ?? '';
    const parallelMiss = [...words(parallel)].filter(w => !words(wanted).has(w)).length;
    const score = nameHits * 3 + shared(q.set, setName) * 2 + shared(q.variant, parallel) - parallelMiss * 2;
    if (!best || score > best.score) best = { url, score };
  }
  return best?.url ?? null;
}

const SOURCES: Record<string, string> = { ebay: 'eBay', tcgplayer: 'TCGplayer', goldin: 'Goldin', fanatics: 'Fanatics Collect', heritage: 'Heritage', pwcc: 'Fanatics Collect', pristine: 'Pristine Auction', alt: 'Alt', myslabs: 'MySlabs' };

/** The sold-listings tab for a grade: "Ungraded" for raw, an exact label like "PSA 10", else "Grade 9" filtered to the grader. */
function sectionFor(html: string, q: SaleQuery): { key: string; company: string } | null {
  const tabs = [...html.matchAll(/<option value="(completed-auctions-[a-z-]+)">\s*([^<(]+?)\s*(?:\(\d+\))?\s*<\/option>/g)].map(m => ({ key: m[1], label: m[2].trim().toLowerCase() }));
  if (q.condition !== 'Graded') return { key: 'completed-auctions-used', company: '' };
  const grade = q.grade.trim().toLowerCase().replace(/\s+/g, ' ');
  const exact = tabs.find(t => t.label === grade);
  if (exact) return { key: exact.key, company: '' };
  const n = grade.match(/\d+(?:\.\d+)?/)?.[0];
  const generic = n && tabs.find(t => t.label === `grade ${n}`);
  return generic ? { key: generic.key, company: grade.match(/^[a-z]+/)?.[0] ?? '' } : null;
}

/** Verified sales for the card's grade from a PriceCharting / SportsCardsPro card page, newest first. */
export function priceGuideSales(page: Page, q: SaleQuery): FoundSale[] {
  const section = sectionFor(page.html, q);
  if (!section) return [];
  const start = page.html.indexOf(`<div class="${section.key}"`);
  if (start < 0) return [];
  const end = page.html.indexOf('<div class="completed-auctions-', start + 20);
  const block = page.html.slice(start, end > start ? end : undefined);

  const sales: FoundSale[] = [];
  for (const row of block.matchAll(/<tr id="([a-z]+)-([\w-]+)"[^>]*>([\s\S]*?)<\/tr>/g)) {
    const [, site, id, cells] = row;
    const date = cells.match(/<td class="date">\s*(\d{4}-\d{2}-\d{2})\s*<\/td>/)?.[1];
    const price = Number(cells.match(/class="js-price"[^>]*>\s*\$([\d,]+(?:\.\d+)?)/)?.[1]?.replace(/,/g, ''));
    if (!date || !(price > 0)) continue;
    const titleCell = cells.match(/<td class="title">([\s\S]*?)<\/td>/)?.[1] ?? '';
    const title = plain(titleCell.match(/<a[^>]*>([\s\S]*?)<\/a>/)?.[1] ?? '');
    if (section.company && !new RegExp(`\\b${section.company}\\b`, 'i').test(title)) continue;
    const href = decode(titleCell.match(/href="([^"]+)"/)?.[1] ?? '');
    const tagged = titleCell.match(/\[([^\]]{2,40})\]/)?.[1];
    const linked = href.match(/[?&]u=([^&]+)/)?.[1];
    const url = site === 'ebay' && /^\d{9,15}$/.test(id) ? `https://www.ebay.com/itm/${id}` : linked ? decodeURIComponent(linked) : /^https:\/\//.test(href) ? href : page.url;
    sales.push({ date, price: Math.round(price * 100) / 100, grade: q.condition === 'Graded' ? q.grade : 'Raw', source: SOURCES[site] ?? tagged ?? site, saleType: '', seenOn: priceSiteName(page.url), url, title: title.slice(0, 200), verified: true });
  }
  return sales.sort((a, b) => b.date.localeCompare(a.date));
}

export const pageTitle = (html: string) => plain(html.match(/<h1[^>]*id="product_name"[^>]*>([\s\S]*?)<\/h1>/)?.[1] ?? '');

export const ebayItemId = (url: string) => url.match(/ebay\.[a-z.]+\/itm\/(?:[^/?#]+\/)?(\d{9,15})/i)?.[1] ?? '';
/** Model-typed item numbers like 239000000000 are placeholders, not real listings. */
export const placeholderId = (id: string) => /0{5,}$/.test(id);
const priceTexts = (price: number) => [price.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), `$${price.toLocaleString('en-US')}`];
const samePage = (a: string, b: string) => { try { const x = new URL(a), y = new URL(b); return x.hostname === y.hostname && x.pathname.replace(/\/$/, '') === y.pathname.replace(/\/$/, ''); } catch { return false; } };

/**
 * AI-reported sales, minus duplicates of the price-guide sales. One is marked verified only when its eBay item number
 * appears on a fetched page, or its own page shows the price; the rest stay "unverified".
 */
export function verifyAiSales(aiSales: FoundSale[], known: FoundSale[], pages: Page[]): FoundSale[] {
  const allHtml = pages.map(p => p.html).join('\n');
  const duplicate = (s: FoundSale) => known.some(k => {
    const a = ebayItemId(k.url), b = ebayItemId(s.url);
    return (a && a === b) || (k.date === s.date && Math.abs(k.price - s.price) < 0.01);
  });
  return aiSales.filter(s => !duplicate(s)).map(s => {
    const id = ebayItemId(s.url);
    if (id && placeholderId(id)) return { ...s, url: '', verified: false };
    const onItsPage = pages.some(p => samePage(p.url, s.url) && priceTexts(s.price).some(t => p.html.includes(t)));
    return { ...s, verified: Boolean((id && allHtml.includes(id)) || onItsPage) };
  });
}

/** The main picture on a card's web page: the price guide's full-size scan, else og:image / twitter:image. */
export function pageImage({ url, html }: Page): { url: string; label: string } | null {
  try {
    const guide = html.match(/https:\/\/storage\.googleapis\.com\/images\.pricecharting\.com\/[a-z0-9]+\/(?:1600|240)\.jpg/i);
    if (guide) return { url: guide[0].replace(/\/240\.jpg$/i, '/1600.jpg'), label: priceSiteName(url) };
    const meta = html.match(/<meta[^>]+(?:property|name)=["'](?:og:image|twitter:image)(?::src)?["'][^>]*>/i)?.[0];
    const content = meta?.match(/content=["']([^"']+)["']/i)?.[1];
    return content ? { url: new URL(content.replace(/&amp;/g, '&'), url).toString(), label: new URL(url).hostname.replace(/^www\./, '') } : null;
  } catch {
    return null;
  }
}
