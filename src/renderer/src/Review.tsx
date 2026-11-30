import { useState } from 'react';
import { draftProblem } from '../../core/draft';
import type { Match, Verdict } from '../../core/match';
import { hasSale, priceSummary, usd } from '../../core/records';
import { isSports, TRAITS, categoryLabel, WANT_LIST, type CardInput, type FoundSale, type PhotoChoice, type SaleRecord, type Trait, type VaultCategory } from '../../shared/cards';
import { keptSales, STATUS_LABEL, type Item } from './session';

type Props = {
  item: Item;
  /** The session's card type. */
  kind: VaultCategory;
  matches: Match[];
  verdict: Verdict | null;
  /** Other cards in this session's batch that look like the same card. */
  inBatch: number;
  /** Vault card id whose sales are being updated right now. */
  addingTo: string | null;
  onEdit: (draft: CardInput) => void;
  onQueue: () => void;
  onSkip: () => void;
  onUnqueue: () => void;
  onRetry: () => void;
  onManual: () => void;
  onIdentifyFrontOnly: () => void;
  onRemove: () => void;
  onResearch: () => void;
  onToggleSale: (index: number) => void;
  onPhoto: (photo: PhotoChoice) => void;
  onAddSales: (cardId: string) => void;
};

const date = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

export function Review(p: Props) {
  const { item } = p;
  const done = item.status === 'saved';
  const locked = done || item.status === 'queued';
  return (
    <section className="review">
      <div className="shots">
        <figure><img src={item.front.url} alt="Card front" /><figcaption>Front</figcaption></figure>
        {item.back && <figure><img src={item.back.url} alt="Card back" /><figcaption>Back</figcaption></figure>}
      </div>

      <div className="review-body">
        <div className="review-head">
          <span className={`tag status-${item.status}`}>{STATUS_LABEL[item.status]}</span>
          {item.scan && <span className={`tag conf-${item.scan.confidence}`}>AI confidence: {item.scan.confidence}</span>}
          <div className="spacer" />
          {!done && <button className="ghost" onClick={p.onRemove}>Discard</button>}
        </div>

        {item.status === 'awaiting-back' && (
          <div className="notice">
            Flip the card and press <strong>Scan back</strong>. The back helps with year, set and card number.
            <div className="row"><button className="secondary" onClick={p.onIdentifyFrontOnly}>Identify from the front only</button></div>
          </div>
        )}
        {item.status === 'identifying' && <div className="notice">Identifying the card. This usually takes 5–20 seconds.</div>}
        {item.status === 'error' && (
          <div className="notice error">
            {item.error}
            <div className="row"><button onClick={p.onRetry}>Try again</button><button className="secondary" onClick={p.onManual}>Enter it by hand</button></div>
          </div>
        )}

        {item.scan && !item.scan.matchesType && (
          <div className="notice warn">The AI doesn't think this is a {categoryLabel(p.kind)} card. Check it; if it's another type, discard it and scan it in that session.</div>
        )}
        {p.verdict && <VerdictPanel {...p} verdict={p.verdict} />}
        {item.scan?.notes && <p className="muted small">AI note: {item.scan.notes}</p>}

        {item.draft && <ResearchPanel {...p} locked={locked} />}

        {item.draft && (
          <DraftForm kind={p.kind} draft={item.draft} disabled={locked} onChange={p.onEdit} />
        )}

        {item.draft && (item.status === 'review' || item.status === 'skipped') && (
          <div className="actions">
            <span className="error-text">{draftProblem(item.draft) ?? ''}</span>
            <div className="spacer" />
            {p.verdict && p.verdict.kind !== 'new' && <button className="secondary" onClick={p.onSkip}>{p.verdict.kind === 'same-slab' ? 'Skip: already saved' : 'Skip: one of those'}</button>}
            <button onClick={p.onQueue} disabled={Boolean(draftProblem(item.draft))}>
              {p.verdict?.kind === 'in-vault' ? 'Add as another copy' : 'Add to batch'}
            </button>
          </div>
        )}
        {item.status === 'queued' && (
          <div className="actions"><span className="muted small">In the batch with {keptSales(item).length} sales.</span><div className="spacer" /><button className="secondary" onClick={p.onUnqueue}>Take out of batch</button></div>
        )}
      </div>
    </section>
  );
}

// ---------- Vault match ----------

function VerdictPanel(p: Props & { verdict: Verdict }) {
  const { verdict, inBatch } = p;
  const batchNote = inBatch > 0 && <p className="small">You also scanned this card {inBatch}× earlier in this session.</p>;
  const list = (matches: Match[]) => <Matches {...p} list={matches} />;
  switch (verdict.kind) {
    case 'same-slab':
      return <div className="verdict owned"><strong>This exact slab is already in your vault</strong> (same cert #).{list([verdict.match])}{batchNote}</div>;
    case 'in-vault':
      return (
        <div className="verdict owned">
          <strong>In your vault: {verdict.copies.length} {verdict.copies.length === 1 ? 'copy' : 'copies'}</strong>
          <p className="small">Skip it if this is one of those cards (you can still add the sales found to its history), or add it as another copy.</p>
          {list(verdict.copies)}{batchNote}
        </div>
      );
    case 'wanted':
      return <div className="verdict wanted"><strong>On your Want List</strong><p className="small">You were looking for this one. Add it to your vault below.</p>{list([verdict.match])}{batchNote}</div>;
    case 'possible':
      return <div className="verdict possible"><strong>Not sure: similar cards in your vault</strong>{list(verdict.matches)}{batchNote}</div>;
    case 'new':
      return <div className="verdict new"><strong>New card</strong>: not in your vault yet. Check the details and sales, then add it to the batch.{batchNote}</div>;
  }
}

function Matches(p: Props & { list: Match[] }) {
  const chosen = keptSales(p.item);
  return (
    <ul className="matches">
      {p.list.map(m => {
        const fresh = chosen.filter(s => !hasSale(m.card.sales, s));
        const added = p.item.addedTo.includes(m.card.id);
        return (
          <li key={m.card.id}>
            {m.card.photos[0] ? <img src={window.scanner.photoUrl(m.card.photos[0])} alt="" /> : <div className="thumb-empty" />}
            <div className="match-body">
              <div><strong>{m.card.name}</strong> · {m.card.set}{m.card.number && ` · #${m.card.number}`}</div>
              <div className="small muted">
                {categoryLabel(m.card.category)} · {m.card.condition === 'Graded' ? m.card.grade || 'Graded' : 'Raw'}
                {m.card.parallel && ` · ${m.card.parallel}`}{m.card.serial && ` · ${m.card.serial}`} · value {m.card.marketValue === null ? 'unknown' : usd(m.card.marketValue)}
              </div>
              <div className="small muted">{Math.round(m.score * 100)}% match{m.reasons.length ? `: ${m.reasons.join(', ')}` : ''}</div>
              <SalesHistory sales={m.card.sales} />
              {(fresh.length > 0 || added) && (
                <button className="secondary small" disabled={added || p.addingTo === m.card.id} onClick={() => p.onAddSales(m.card.id)}>
                  {added ? 'Sales added ✓' : p.addingTo === m.card.id ? 'Adding…' : `Add ${fresh.length} found ${fresh.length === 1 ? 'sale' : 'sales'} to this card`}
                </button>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function SalesHistory({ sales }: { sales: SaleRecord[] }) {
  if (!sales.length) return <div className="small muted">No sales history yet.</div>;
  const sorted = [...sales].sort((a, b) => b.date.localeCompare(a.date));
  return (
    <details className="history">
      <summary className="small">Sales history: {sales.length} {sales.length === 1 ? 'sale' : 'sales'}, average {usd(priceSummary(sales).average)}</summary>
      <table className="sales compact">
        <tbody>
          {sorted.slice(0, 12).map(s => (
            <tr key={s.id}><td>{date(s.date)}</td><td className="num">{usd(s.price)}</td><td>{s.grade}</td><td>{s.url ? <a href={s.url} target="_blank" rel="noreferrer">{s.source}</a> : s.source}</td></tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}

// ---------- Found sales & pictures ----------

function ResearchPanel(p: Props & { locked: boolean }) {
  const { item } = p;
  const r = item.research;
  const [showAll, setShowAll] = useState(false);
  const workflowName = p.kind === 'Pokemon' ? 'Pokémon research: PriceCharting by grade, TCGdex official scans' : 'Sports research: SportsCardsPro, matching parallel and print run';

  return (
    <div className="research">
      <div className="research-head">
        <strong>Found sales</strong>
        <span className="muted small">{workflowName}</span>
        <div className="spacer" />
        {!p.locked && (r.status === 'done' || r.status === 'error') && <button className="ghost small" onClick={p.onResearch}>Search again</button>}
        {!p.locked && r.status === 'idle' && <button className="secondary small" onClick={p.onResearch}>Find sales</button>}
      </div>

      {r.status === 'running' && <div className="notice">Searching sold listings and pictures for this card. This usually takes 30–60 seconds.</div>}
      {r.status === 'error' && <div className="notice error">{r.error}</div>}
      {r.status === 'done' && (() => {
        const { result } = r;
        const kept = keptSales(item);
        const summary = priceSummary(kept);
        const visible = showAll ? result.sales : result.sales.slice(0, 8);
        return (
          <>
            {result.matchedTitle && <div className="small">Matched: <strong>{result.matchedTitle}</strong>{result.priceGuideUrl && <> · <a href={result.priceGuideUrl} target="_blank" rel="noreferrer">price guide page</a></>}</div>}
            {result.suggestedSet && item.draft && item.draft.set !== result.suggestedSet && !p.locked && (
              <div className="notice warn small">The official set for this card number is <strong>{result.suggestedSet}</strong>. <button className="ghost small" onClick={() => p.onEdit({ ...item.draft!, set: result.suggestedSet })}>Use it</button></div>
            )}
            {!result.sales.length ? <p className="muted small">No sold listings found for this exact card{item.draft?.condition === 'Graded' ? ' in this grade' : ''}. You can still save it without sales.</p> : (
              <>
                <div className="price-strip">
                  <div><span className="muted small">Kept for history</span><strong>{summary.count} of {result.sales.length}</strong></div>
                  <div><span className="muted small">Average (value)</span><strong>{usd(summary.average)}</strong></div>
                  <div><span className="muted small">Range</span><strong>{summary.count ? `${usd(summary.low)} – ${usd(summary.high)}` : '—'}</strong></div>
                </div>
                <table className="sales">
                  <thead><tr><th /><th>Date</th><th className="num">Price</th><th>Grade</th><th>Sold on</th><th /></tr></thead>
                  <tbody>
                    {visible.map(s => {
                      const n = result.sales.indexOf(s);
                      return (
                        <tr key={n} className={item.keep.includes(n) ? '' : 'dim'}>
                          <td><input type="checkbox" aria-label="Keep for sales history" checked={item.keep.includes(n)} disabled={p.locked} onChange={() => p.onToggleSale(n)} /></td>
                          <td>{date(s.date)}</td>
                          <td className="num">{usd(s.price)}</td>
                          <td>{s.grade || '—'}</td>
                          <td title={s.title}>{s.url ? <a href={s.url} target="_blank" rel="noreferrer">{s.source || s.seenOn}</a> : (s.source || s.seenOn)}{s.seenOn && s.seenOn !== s.source && <span className="muted"> via {s.seenOn}</span>}</td>
                          <td><SaleBadge sale={s} /></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {result.sales.length > 8 && <button className="ghost small" onClick={() => setShowAll(!showAll)}>{showAll ? 'Show fewer' : `Show all ${result.sales.length}`}</button>}
                <p className="muted small">Verified sales are read from real sold-listing pages and kept by default. Unverified ones come from AI web search; check the link before keeping them.</p>
              </>
            )}
            <PhotoPicker {...p} images={result.images} />
          </>
        );
      })()}
      {r.status !== 'done' && item.draft && <PhotoPicker {...p} images={[]} />}
    </div>
  );
}

const SaleBadge = ({ sale }: { sale: FoundSale }) => (sale.verified ? <span className="tag ok">Verified</span> : <span className="tag warn">Unverified</span>);

function PhotoPicker(p: Props & { locked: boolean; images: { id: string; label: string }[] }) {
  const { item } = p;
  const is = (c: PhotoChoice) => item.photo.kind === c.kind && (c.kind !== 'web' || (item.photo.kind === 'web' && item.photo.imageId === c.imageId));
  const option = (choice: PhotoChoice, src: string | null, label: string) => (
    <button type="button" key={label + (choice.kind === 'web' ? choice.imageId : '')} className={`photo-option ${is(choice) ? 'on' : ''}`} disabled={p.locked} onClick={() => p.onPhoto(choice)}>
      {src ? <img src={src} alt="" /> : <div className="thumb-empty" />}
      <span>{label}</span>
    </button>
  );
  return (
    <div className="photos">
      <div className="small muted">Photo for the vault</div>
      <div className="photo-row">
        {option({ kind: 'scan' }, item.front.url, 'My scan')}
        {p.images.map(img => option({ kind: 'web', imageId: img.id }, window.scanner.foundImageUrl(img.id), img.label))}
        {option({ kind: 'none' }, null, 'No photo')}
      </div>
    </div>
  );
}

// ---------- Entry form ----------

function DraftForm({ kind, draft, disabled, onChange }: { kind: VaultCategory; draft: CardInput; disabled: boolean; onChange: (d: CardInput) => void }) {
  const set = (patch: Partial<CardInput>) => onChange({ ...draft, ...patch });
  const sports = isSports(kind);
  const graded = draft.condition === 'Graded';
  const toggleTrait = (t: Trait) => set({ traits: draft.traits.includes(t) ? draft.traits.filter(x => x !== t) : [...draft.traits, t] });

  return (
    <fieldset className="draft" disabled={disabled}>
      <legend>Card entry</legend>
      <div className="grid">
        <label>Add to
          <select value={draft.category === WANT_LIST ? 'want' : 'vault'} onChange={e => set({ category: e.target.value === 'want' ? WANT_LIST : kind })}>
            <option value="vault">{categoryLabel(kind)} vault</option><option value="want">Want List</option>
          </select>
        </label>
        <label className="wide">{sports ? 'Player' : 'Card name'}<input value={draft.name} maxLength={120} onChange={e => set({ name: e.target.value })} /></label>
        <label className="wide">{sports ? 'Year & product' : 'Set'}<input value={draft.set} maxLength={120} onChange={e => set({ set: e.target.value })} /></label>
        <label>Card #<input value={draft.number} maxLength={40} onChange={e => set({ number: e.target.value })} /></label>
        <label>Condition
          <select value={draft.condition} onChange={e => set({ condition: e.target.value as CardInput['condition'] })}>
            <option>Raw</option><option>Graded</option>
          </select>
        </label>
        {graded && <label>Grade<input value={draft.grade} maxLength={40} placeholder="PSA 10" onChange={e => set({ grade: e.target.value })} /></label>}
        {graded && <label>Cert #<input value={draft.cert} maxLength={20} onChange={e => set({ cert: e.target.value.replace(/[^A-Za-z0-9-]/g, '') })} /></label>}
        {sports && <label>Parallel<input value={draft.parallel} maxLength={60} placeholder="Base" onChange={e => set({ parallel: e.target.value })} /></label>}
        {sports && <label>Serial #<input value={draft.serial} maxLength={20} placeholder="37/50" disabled={draft.unnumbered} onChange={e => set({ serial: e.target.value })} /></label>}
        <label>Cost ($)<input type="number" min={0} step="0.01" value={draft.cost} onChange={e => set({ cost: Math.max(0, Number(e.target.value) || 0) })} /></label>
        <label>Availability
          <select value={draft.availability} onChange={e => set({ availability: e.target.value as CardInput['availability'] })}>
            <option>Available</option><option>Reserved</option><option>Personal</option>
          </select>
        </label>
      </div>
      {sports && (
        <div className="row wrap">
          <label className="check"><input type="checkbox" checked={draft.unnumbered} onChange={e => set({ unnumbered: e.target.checked, serial: e.target.checked ? '' : draft.serial })} /> Not serial-numbered</label>
          {TRAITS.map(t => <label key={t} className="check"><input type="checkbox" checked={draft.traits.includes(t)} onChange={() => toggleTrait(t)} /> {t}</label>)}
        </div>
      )}
    </fieldset>
  );
}
