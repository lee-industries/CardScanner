import type { Verdict } from '../../core/match';
import { priceSummary, usd } from '../../core/records';
import { isSports, type VaultCategory } from '../../shared/cards';
import { keptSales, type Item } from './session';

const VERDICT: Record<Verdict['kind'], { text: string; tone: string }> = {
  'same-slab': { text: 'Already in vault (same slab)', tone: 'owned' },
  'in-vault': { text: 'In your vault', tone: 'owned' },
  wanted: { text: 'On your Want List', tone: 'wanted' },
  possible: { text: 'Maybe in your vault', tone: 'possible' },
  new: { text: 'New card', tone: 'new' },
};

const short = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: '2-digit' });

/** The latest scan's result, drawn over the live video: what it is, whether you own it, and what it sells for. */
export function ScanOverlay({ item, verdict, kind, onClose }: { item: Item; verdict: Verdict | null; kind: VaultCategory; onClose: () => void }) {
  const d = item.draft;
  const r = item.research;
  const sales = r.status === 'done' ? r.result.sales : [];
  const kept = keptSales(item);
  const basis = kept.length ? kept : sales;
  const summary = priceSummary(basis);
  const owned = verdict?.kind === 'in-vault' ? verdict.copies : verdict?.kind === 'same-slab' ? [verdict.match] : [];

  return (
    <div className="overlay" role="status" aria-live="polite">
      <button className="overlay-close" aria-label="Hide" onClick={onClose}>×</button>
      {!d ? (
        <div className="overlay-line">
          {item.status === 'awaiting-back' ? 'Front captured: flip the card and scan its back' : item.status === 'error' ? item.error : 'Identifying…'}
        </div>
      ) : (
        <>
          <div className="overlay-title">{d.name || 'Unknown card'}</div>
          <div className="overlay-sub">
            {[d.set, d.number && `#${d.number}`].filter(Boolean).join(' · ')}
          </div>
          <div className="overlay-sub">
            {[d.condition === 'Graded' ? d.grade || 'Graded' : 'Raw', d.cert && `cert ${d.cert}`,
              isSports(kind) && (d.parallel || 'Base'), isSports(kind) && d.serial, ...(isSports(kind) ? d.traits : [])].filter(Boolean).join(' · ')}
          </div>
          {verdict && <div className={`overlay-verdict ${VERDICT[verdict.kind].tone}`}>{VERDICT[verdict.kind].text}{owned.length > 1 ? `: ${owned.length} copies` : ''}{owned[0]?.card.marketValue != null ? ` · saved value ${usd(owned[0].card.marketValue)}` : ''}</div>}

          <div className="overlay-prices">
            {r.status === 'running' && <span className="muted">Finding sales…</span>}
            {r.status === 'error' && <span className="error-text">Sales search failed</span>}
            {r.status === 'done' && !sales.length && <span className="muted">No sold listings found</span>}
            {r.status === 'done' && sales.length > 0 && (
              <>
                <div className="overlay-value">{usd(summary.average)}<span> avg of {summary.count} {kept.length ? 'kept' : 'found'} · {usd(summary.low)}–{usd(summary.high)}</span></div>
                <ul>
                  {sales.slice(0, 4).map((s, i) => (
                    <li key={i}><span>{short(s.date)}</span><strong>{usd(s.price)}</strong><span>{s.grade || '—'}</span><span>{s.source || s.seenOn}</span>{s.verified ? <em className="ok">✓</em> : <em className="warn">?</em>}</li>
                  ))}
                </ul>
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}
