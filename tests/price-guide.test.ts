import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bestSearchResult, collectorNumber, pageImage, priceGuideSales, searchTerms, verifyAiSales, type SaleQuery } from '../src/core/price-guide';
import type { FoundSale } from '../src/shared/cards';

/** A trimmed card page in the structure PriceCharting and SportsCardsPro use for their sold-listings tabs. */
const row = (site: string, id: string, date: string, price: string, title: string) =>
  `<tr id="${site}-${id}"><td class="date">${date}</td><td class="title"><a href="https://www.ebay.com/itm/${id}">${title}</a></td><td><span class="js-price">$${price}</span></td></tr>`;
const PAGE = {
  url: 'https://www.pricecharting.com/game/pokemon-scarlet-&-violet-151/charizard-ex-199',
  html: `<h1 id="product_name">Charizard ex #199</h1>
<select><option value="completed-auctions-used">Ungraded (3)</option><option value="completed-auctions-graded">Grade 9 (2)</option><option value="completed-auctions-manual-only">PSA 10 (1)</option></select>
<div class="completed-auctions-used"><table>
${row('ebay', '111111111111', '2026-10-02', '98.00', 'Charizard ex 199/165 NM')}
${row('tcgplayer', 'abc', '2026-10-05', '1,05.00', 'Charizard ex')}
${row('ebay', '222222222222', '2026-09-20', '101.50', 'Charizard ex 151')}
</table></div>
<div class="completed-auctions-graded"><table>
${row('ebay', '333333333333', '2026-10-01', '160.00', 'Charizard ex PSA 9 151')}
${row('ebay', '444444444444', '2026-09-28', '150.00', 'Charizard ex CGC 9')}
</table></div>
<div class="completed-auctions-manual-only"><table>
${row('ebay', '555555555555', '2026-10-03', '420.00', 'Charizard ex PSA 10')}
</table></div>
<img src="https://storage.googleapis.com/images.pricecharting.com/abc123/240.jpg">`,
};

const q = (patch: Partial<SaleQuery>): SaleQuery => ({ name: 'Charizard ex', set: 'Scarlet & Violet 151', number: '199/165', variant: '', condition: 'Raw', grade: '', ...patch });

test('raw cards read the Ungraded tab, newest first, as verified eBay sales', () => {
  const sales = priceGuideSales(PAGE, q({}));
  assert.deepEqual(sales.map(s => [s.date, s.price, s.source]), [['2026-10-05', 105, 'TCGplayer'], ['2026-10-02', 98, 'eBay'], ['2026-09-20', 101.5, 'eBay']]);
  assert.ok(sales.every(s => s.verified && s.grade === 'Raw' && s.seenOn === 'PriceCharting'));
  assert.equal(sales[1].url, 'https://www.ebay.com/itm/111111111111');
});

test('graded cards read their exact grade tab, or the generic grade filtered to the grading company', () => {
  assert.deepEqual(priceGuideSales(PAGE, q({ condition: 'Graded', grade: 'PSA 10' })).map(s => s.price), [420]);
  // "Grade 9" holds PSA and CGC 9s: a PSA 9 must only get PSA sales.
  assert.deepEqual(priceGuideSales(PAGE, q({ condition: 'Graded', grade: 'PSA 9' })).map(s => s.price), [160]);
  assert.deepEqual(priceGuideSales(PAGE, q({ condition: 'Graded', grade: 'BGS 8' })), []);
});

test('search picks the result with the same number and name, and avoids unasked-for parallels', () => {
  const result = (href: string, title: string, set: string) =>
    `<tr id="product-1"><td class="title"> <a href="${href}">${title}</a></td><td class="console-in-title"> <a>${set}</a></td></tr>`;
  const html = [
    result('https://www.sportscardspro.com/game/football-cards-2017-panini-prizm/patrick-mahomes-silver-269', 'Patrick Mahomes II [Silver] #269', '2017 Panini Prizm'),
    result('https://www.sportscardspro.com/game/football-cards-2017-panini-prizm/patrick-mahomes-269', 'Patrick Mahomes II #269', '2017 Panini Prizm'),
    result('https://www.sportscardspro.com/game/football-cards-2017-panini-prizm/deshaun-watson-269', 'Deshaun Watson #270', '2017 Panini Prizm'),
  ].join('\n');
  const base = { name: 'Patrick Mahomes II', set: '2017 Panini Prizm', number: '269', variant: '', condition: 'Raw' as const, grade: '' };
  assert.match(bestSearchResult(html, base)!, /patrick-mahomes-269$/);
  assert.match(bestSearchResult(html, { ...base, variant: 'Silver' })!, /silver-269$/);
  assert.equal(bestSearchResult(html, { ...base, number: '999' }), null);
});

test('helpers', () => {
  assert.deepEqual([collectorNumber('004/102'), collectorNumber('TG30/TG30'), collectorNumber('SWSH050')], ['4', 'tg30', 'swsh050']);
  assert.deepEqual(searchTerms(q({})), ['Charizard ex Scarlet & Violet 151 199', 'Charizard ex 199']);
  assert.equal(pageImage(PAGE)?.url, 'https://storage.googleapis.com/images.pricecharting.com/abc123/1600.jpg');
});

test('AI sales: duplicates dropped, verified only when a fetched page backs them up, placeholders stripped', () => {
  const ai = (patch: Partial<FoundSale>): FoundSale => ({ date: '2026-10-10', price: 99, grade: 'Raw', source: 'eBay', saleType: '', seenOn: 'eBay', url: '', title: '', verified: false, ...patch });
  const known = priceGuideSales(PAGE, q({}));
  const out = verifyAiSales([
    ai({ date: '2026-10-02', price: 98 }), // same as a PriceCharting sale
    ai({ url: 'https://www.ebay.com/itm/222222222222' }), // same eBay item as a PriceCharting sale
    ai({ url: 'https://www.ebay.com/itm/333333333333', date: '2026-10-11' }), // item number appears on the fetched page
    ai({ url: 'https://www.ebay.com/itm/239000000000', date: '2026-10-12' }), // placeholder number
    ai({ url: 'https://130point.com/sales/x', date: '2026-10-13' }), // nothing backs it up
  ], known, [PAGE]);
  assert.deepEqual(out.map(s => [s.date, s.verified, s.url]), [
    ['2026-10-11', true, 'https://www.ebay.com/itm/333333333333'],
    ['2026-10-12', false, ''],
    ['2026-10-13', false, 'https://130point.com/sales/x'],
  ]);
});
