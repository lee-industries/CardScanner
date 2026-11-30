import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { today, toCardInput } from '../../core/draft';
import { findMatches, scoreMatch, STRONG, verdict as toVerdict } from '../../core/match';
import type { Box } from '../../core/presence';
import { categoryLabel, isSports, WANT_LIST, type CardInput, type ScannedCard, type VaultCard, type VaultCategory } from '../../shared/cards';
import type { Settings } from '../../shared/ipc';
import { captureShot } from './capture';
import { CATEGORY_TILE, CategoryPicker } from './CategoryPicker';
import { Review } from './Review';
import { ScanOverlay } from './ScanOverlay';
import { keptSales, newItem, reducer, STATUS_LABEL, type Item } from './session';
import { SettingsDialog } from './SettingsDialog';
import { lockExposure, openCamera, Simulator } from './sources';
import { Stage, type SourceMode } from './Stage';
import { useDetection } from './use-detection';

const api = window.scanner;
const errorText = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);

type VaultState = { ok: true; cards: VaultCard[] } | { ok: false; error: string } | null;

/** A queued draft in the shape the matcher compares against, to spot repeats within one session. */
const asVaultCard = (id: string, d: CardInput): VaultCard => ({
  ...d, id, purchaseId: '', marketValue: null, photos: [], sales: [], createdAt: '',
});

const blankScan = (item: Item, kind: VaultCategory): ScannedCard => ({
  found: true, category: kind, matchesType: true, name: '', set: '', number: '', year: '', variant: '', language: '',
  condition: 'Raw', grade: '', cert: '', serial: '', unnumbered: false, traits: [], confidence: 'low',
  notes: item.error ? `Entered by hand (${item.error})` : 'Entered by hand',
});

/** Items that would be lost by leaving the session. */
const unsaved = (items: Item[]) => items.filter(i => i.status !== 'saved' && i.status !== 'skipped').length;

/** The identification as corrected in the entry form: what research and matching should use. */
function currentCard(item: Item, kind: VaultCategory): ScannedCard | null {
  if (!item.scan) return null;
  const d = item.draft;
  if (!d) return { ...item.scan, category: kind };
  return {
    ...item.scan, category: kind,
    name: d.name, set: d.set, number: d.number, condition: d.condition, grade: d.grade, cert: d.cert,
    serial: d.serial, traits: d.traits, variant: isSports(kind) ? d.parallel : item.scan.variant,
  };
}

export function App() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [vault, setVault] = useState<VaultState>(null);
  /** The session's card type, picked on the first screen. */
  const [kind, setKind] = useState<VaultCategory | null>(null);
  const [items, dispatch] = useReducer(reducer, []);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [overlayHidden, setOverlayHidden] = useState<string | null>(null);
  const [mode, setMode] = useState<SourceMode>('simulator');
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [simulator, setSimulator] = useState<Simulator | null>(null);
  const [sourceError, setSourceError] = useState('');
  const [zoom, setZoom] = useState(1);
  const [zoomDial, setZoomDial] = useState(false);
  const [dialError, setDialError] = useState('');
  /** Off by default: the AI only runs when Scan card is pressed. */
  const [auto, setAuto] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [batch, setBatch] = useState({ source: '', purchasedAt: today(), notes: '' });
  const [saving, setSaving] = useState(false);
  const [addingTo, setAddingTo] = useState<string | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  /** Latest research request per item, so an older "Search again" can't overwrite a newer one. */
  const researchRun = useRef(new Map<string, number>());
  const live = useRef({ items, settings, kind, auto });
  live.current = { items, settings, kind, auto };
  const cards = vault?.ok ? vault.cards : [];

  // ---------- Vault (shared database) ----------

  const refreshVault = useCallback(async () => {
    try { setVault({ ok: true, cards: await api.getVault() }); }
    catch (e) { setVault({ ok: false, error: errorText(e, 'Could not read the vault.') }); }
  }, []);

  useEffect(() => {
    api.getSettings().then(s => {
      setSettings(s);
      setBatch(b => ({ ...b, source: s.source }));
      if (!s.has.database || !s.has.blob || !s.has.openai) setShowSettings(true); // first launch on this PC
      void refreshVault();
    });
  }, [refreshVault]);

  // ---------- Session type ----------

  function changeKind() {
    const pending = unsaved(items);
    if (pending && !window.confirm(`${pending} scanned ${pending === 1 ? 'card is' : 'cards are'} not saved yet. Leave this ${categoryLabel(kind!)} session and discard ${pending === 1 ? 'it' : 'them'}?`)) return;
    dispatch({ type: 'clear' });
    setSelectedId(null);
    setMessage(null);
    setKind(null);
  }

  // ---------- Video source (only while scanning) ----------

  const scanning = settings !== null && kind !== null;
  useEffect(() => {
    if (!scanning) return;
    let stopped = false;
    let cleanup = () => {};
    setStream(null);
    setSourceError('');
    if (mode === 'simulator') {
      const sim = new Simulator();
      setSimulator(sim);
      setStream(sim.stream);
      cleanup = () => sim.stop();
    } else {
      setSimulator(null);
      openCamera(settings.cameraId).then(s => {
        if (stopped) { s.getTracks().forEach(t => t.stop()); return; }
        setStream(s);
        cleanup = () => s.getTracks().forEach(t => t.stop());
      }).catch(e => setSourceError(`Camera unavailable: ${errorText(e, 'no camera found')}. Use the Simulator until the rig is set up.`));
    }
    return () => { stopped = true; cleanup(); setStream(null); };
  }, [mode, settings?.cameraId, scanning]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- Scan → identify → research ----------

  const research = useCallback(async (item: Item, card: ScannedCard) => {
    const run = (researchRun.current.get(item.id) ?? 0) + 1;
    researchRun.current.set(item.id, run);
    dispatch({ type: 'research', id: item.id, state: { status: 'running' } });
    try {
      const result = await api.research(card);
      if (researchRun.current.get(item.id) === run) dispatch({ type: 'research', id: item.id, state: { status: 'done', result } });
    } catch (e) {
      if (researchRun.current.get(item.id) === run) dispatch({ type: 'research', id: item.id, state: { status: 'error', error: errorText(e, 'The sales search failed.') } });
    }
  }, []);

  const identify = useCallback(async (item: Item, back: Item['back'] = item.back) => {
    const session = live.current.kind;
    if (!session) return;
    dispatch({ type: 'identifying', id: item.id });
    try {
      const scan = await api.identify(session, item.front.bytes, back?.bytes ?? null);
      if (!scan.found) throw new Error(scan.notes || 'No card was found in that photo. Check the framing, or enter it by hand.');
      dispatch({ type: 'identified', id: item.id, scan, draft: toCardInput(scan, [], session) });
      // A successful scan goes straight on to the found-sales search.
      void research(item, scan);
    } catch (e) {
      dispatch({ type: 'failed', id: item.id, error: errorText(e, 'Could not identify the card.') });
    }
  }, [research]);

  /** Captures the card in frame (front, or the back of a card waiting for it) and identifies it. */
  const capture = useCallback(async (box: Box | null) => {
    const video = videoRef.current;
    if (!video?.videoWidth) return;
    const shot = await captureShot(video, box);
    const waiting = live.current.items.find(i => i.status === 'awaiting-back');
    if (waiting) {
      dispatch({ type: 'back', id: waiting.id, back: shot });
      void identify(waiting, shot);
      return;
    }
    const item = newItem(shot, Boolean(live.current.settings?.captureBack));
    dispatch({ type: 'captured', item });
    setSelectedId(item.id);
    setOverlayHidden(null);
    if (item.status === 'identifying') void identify(item);
  }, [identify]);

  // The detector always runs (it's local and free). It only triggers the AI when Auto is on.
  const detection = useDetection(videoRef, box => { if (live.current.auto) void capture(box); });

  const changeZoom = useCallback((value: number) => {
    const next = Math.max(1, Math.min(4, Math.round(value * 10) / 10));
    if (videoRef.current) videoRef.current.dataset.zoom = String(next);
    setZoom(next);
    detection.reset();
    setAuto(false);
  }, [detection.reset]);

  useEffect(() => { changeZoom(1); }, [stream, changeZoom]);

  useEffect(() => {
    const enabled = zoomDial && scanning && mode === 'camera' && !!stream && !showSettings;
    let current = true;
    void api.setZoomDial(enabled).then(ok => {
      if (current) setDialError(enabled && !ok ? 'Volume dial unavailable. Use + / −, or map the dial to those keys in your keyboard software.' : '');
    }).catch(() => { if (current) setDialError('Could not enable the dial. Use + / − or the slider.'); });
    return () => { current = false; void api.setZoomDial(false).catch(() => {}); };
  }, [zoomDial, scanning, mode, stream, showSettings]);

  useEffect(() => {
    if (!scanning || mode !== 'camera' || !stream || showSettings) return;
    const adjust = (direction: number) => changeZoom(Number(videoRef.current?.dataset.zoom ?? 1) + direction * 0.1);
    const unsubscribe = api.onZoomDial(adjust);
    const onKey = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey || (event.target as HTMLElement).closest('input, textarea, select, [contenteditable]')) return;
      const direction = ['+', '='].includes(event.key) ? 1 : event.key === '-' ? -1 : 0;
      if (direction) { event.preventDefault(); adjust(direction); }
    };
    window.addEventListener('keydown', onKey);
    return () => { unsubscribe(); window.removeEventListener('keydown', onKey); };
  }, [scanning, mode, stream, showSettings, changeZoom]);

  // A new source (or camera resolution) needs a fresh calibration.
  useEffect(() => { detection.reset(); setAuto(false); }, [stream]); // eslint-disable-line react-hooks/exhaustive-deps

  /** The action button: crop to the card outline when the detector sees one, otherwise use the whole frame. */
  const scanNow = useCallback(() => {
    const seen = detection.state === 'settling' || detection.state === 'present';
    void capture(seen ? detection.analysis?.box ?? null : null);
  }, [capture, detection.state, detection.analysis]);

  // Space bar = Scan card, so your hands can stay on the cards (ignored while typing in a field).
  useEffect(() => {
    if (!scanning) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (e.code !== 'Space' || e.repeat || showSettings || target.closest('input, select, textarea, button, summary, [contenteditable]')) return;
      e.preventDefault();
      if (stream) scanNow();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [scanning, stream, scanNow, showSettings]);

  // ---------- Review ----------

  const selected = items.find(i => i.id === selectedId) ?? items[0] ?? null;
  const matchesFor = useCallback((item: Item) => {
    const card = kind && currentCard(item, kind);
    return card ? findMatches(card, cards) : [];
  }, [cards, kind]);
  const selectedMatches = useMemo(() => (selected ? matchesFor(selected) : []), [selected, matchesFor]);
  const inBatch = useMemo(() => {
    const card = selected && kind && currentCard(selected, kind);
    if (!card) return 0;
    return items.filter(i => i.id !== selected!.id && (i.status === 'queued' || i.status === 'saved') && i.draft
      && (scoreMatch(card, { ...asVaultCard(i.id, i.draft), category: kind! })?.score ?? 0) >= STRONG).length;
  }, [selected, items, kind]);

  const latest = items[0] ?? null;
  const latestVerdict = useMemo(() => (latest?.scan ? toVerdict(matchesFor(latest)) : null), [latest, matchesFor]);

  async function addSales(item: Item, cardId: string) {
    setAddingTo(cardId);
    setMessage(null);
    try {
      const updated = await api.addSales(cardId, keptSales(item));
      setVault(v => (v?.ok ? { ok: true, cards: v.cards.map(c => (c.id === updated.id ? updated : c)) } : v));
      dispatch({ type: 'added-sales', id: item.id, cardId });
      setMessage({ ok: true, text: `Sales history updated for ${updated.name}.` });
    } catch (e) {
      setMessage({ ok: false, text: errorText(e, 'Could not update the sales history.') });
    } finally {
      setAddingTo(null);
    }
  }

  const queued = items.filter(i => i.status === 'queued' && i.draft);
  const queuedCost = queued.reduce((n, i) => n + (i.draft?.cost ?? 0), 0);
  const waitingForBack = items.some(i => i.status === 'awaiting-back');

  async function saveBatch() {
    if (!queued.length || saving) return;
    setSaving(true);
    setMessage(null);
    try {
      const saved = await api.savePurchase({
        source: batch.source.trim() || settings?.source || 'Scanner session',
        purchasedAt: batch.purchasedAt,
        notes: batch.notes.trim(),
        cards: queued.map(i => ({ card: i.draft!, scanJpeg: i.front.bytes, photo: i.photo, sales: keptSales(i) })),
      });
      dispatch({ type: 'saved', ids: queued.map(i => i.id) });
      setMessage({ ok: true, text: `Saved ${saved.length} ${saved.length === 1 ? 'card' : 'cards'} to the vault.` });
      void refreshVault();
    } catch (e) {
      setMessage({ ok: false, text: errorText(e, 'Saving failed.') });
    } finally {
      setSaving(false);
    }
  }

  if (!settings) return <div className="loading">Loading…</div>;

  return (
    <div className="app">
      <header>
        <h1>Card Scanner</h1>
        {kind && (
          <div className="kind-chip">
            <span aria-hidden>{CATEGORY_TILE[kind].icon}</span> {categoryLabel(kind)}
            <button className="ghost small" onClick={changeKind}>Change</button>
          </div>
        )}
        <div className={`conn ${vault?.ok ? 'ok' : vault ? 'bad' : ''}`} title={vault && !vault.ok ? vault.error : ''}>
          {vault === null ? 'Connecting…' : vault.ok ? `Vault: ${vault.cards.length} cards` : 'Vault offline'}
        </div>
        {vault && !vault.ok && <button className="ghost small" onClick={() => void refreshVault()}>Retry</button>}
        <div className="spacer" />
        <button className="secondary" onClick={() => setShowSettings(true)}>Settings</button>
      </header>

      {vault && !vault.ok && <div className="banner">{vault.error} Matching against your vault and saving need the database connection (Settings).</div>}

      {!kind ? (
        <CategoryPicker vault={vault?.ok ? vault.cards : null} onPick={k => { setKind(k); setBatch(b => ({ ...b, purchasedAt: today() })); }} />
      ) : (
        <main>
          <div className="left">
            <Stage videoRef={videoRef} stream={stream} mode={mode} onMode={setMode} sourceError={sourceError}
              zoom={zoom} onZoom={changeZoom} zoomDial={zoomDial} onZoomDial={setZoomDial} dialError={dialError}
              state={detection.state} analysis={detection.analysis} calibrating={detection.calibrating}
              onCalibrate={() => void (async () => {
                if (mode === 'camera' && stream) await lockExposure(stream);
                await detection.calibrate();
              })().catch(e => setSourceError(errorText(e, 'Calibration failed.')))}
              onScan={scanNow} scanLabel={waitingForBack ? 'Scan back' : 'Scan card'}
              auto={auto} onAuto={setAuto}
              simulator={simulator} waitingForBack={waitingForBack}
              overlay={latest && overlayHidden !== latest.id && latest.status !== 'saved'
                ? <ScanOverlay item={latest} verdict={latestVerdict} kind={kind} onClose={() => setOverlayHidden(latest.id)} /> : null} />

            <section className="queue">
              <h2>This session <span className="muted">({items.length})</span></h2>
              {!items.length && <p className="muted">Place a {categoryLabel(kind)} card on the desk and press <strong>Scan card</strong> (or Space). Nothing is sent to the AI until you do.</p>}
              <ul>
                {items.map(item => {
                  const v = item.scan ? toVerdict(matchesFor(item)) : null;
                  return (
                    <li key={item.id} className={item.id === selected?.id ? 'on' : ''} onClick={() => setSelectedId(item.id)}>
                      <img src={item.front.url} alt="" />
                      <div>
                        <div className="title">{item.draft?.name || (item.status === 'identifying' ? 'Identifying…' : 'Unknown card')}</div>
                        <div className="small muted">
                          {item.draft ? `${item.draft.category === WANT_LIST ? 'Want List · ' : ''}${item.draft.set}` : STATUS_LABEL[item.status]}
                          {item.research.status === 'running' && ' · finding sales…'}
                        </div>
                      </div>
                      <span className={`tag status-${item.status}`}>{item.status === 'review' && v ? VERDICT_TAG[v.kind] : STATUS_LABEL[item.status]}</span>
                    </li>
                  );
                })}
              </ul>
            </section>
          </div>

          <div className="right">
            {selected ? (
              <Review item={selected} kind={kind} matches={selectedMatches} verdict={selected.scan ? toVerdict(selectedMatches) : null} inBatch={inBatch}
                addingTo={addingTo}
                onEdit={draft => dispatch({ type: 'edit', id: selected.id, draft })}
                onQueue={() => dispatch({ type: 'status', id: selected.id, status: 'queued' })}
                onUnqueue={() => dispatch({ type: 'status', id: selected.id, status: 'review' })}
                onSkip={() => dispatch({ type: 'status', id: selected.id, status: 'skipped' })}
                onRetry={() => void identify(selected)}
                onIdentifyFrontOnly={() => void identify(selected, null)}
                onManual={() => { const scan = blankScan(selected, kind); dispatch({ type: 'identified', id: selected.id, scan, draft: toCardInput(scan, [], kind) }); }}
                onRemove={() => { dispatch({ type: 'remove', id: selected.id }); setSelectedId(null); }}
                onResearch={() => { const card = currentCard(selected, kind); if (card) void research(selected, card); }}
                onToggleSale={index => dispatch({ type: 'toggle-sale', id: selected.id, index })}
                onPhoto={photo => dispatch({ type: 'photo', id: selected.id, photo })}
                onAddSales={cardId => void addSales(selected, cardId)} />
            ) : (
              <div className="review empty"><p className="muted">Scanned cards show up here for review.</p></div>
            )}

            <section className="batch">
              <h2>{categoryLabel(kind)} batch to save <span className="muted">({queued.length} {queued.length === 1 ? 'card' : 'cards'}{queuedCost ? `, $${queuedCost.toFixed(2)}` : ''})</span></h2>
              <div className="grid">
                <label className="wide">Source<input value={batch.source} maxLength={120} onChange={e => setBatch({ ...batch, source: e.target.value })} /></label>
                <label>Purchased<input type="date" value={batch.purchasedAt} onChange={e => setBatch({ ...batch, purchasedAt: e.target.value })} /></label>
                <label className="full">Notes<input value={batch.notes} maxLength={2000} placeholder="Optional" onChange={e => setBatch({ ...batch, notes: e.target.value })} /></label>
              </div>
              <div className="row">
                {message && <span className={message.ok ? 'ok-text' : 'error-text'}>{message.text}</span>}
                <div className="spacer" />
                <button onClick={() => void saveBatch()} disabled={!queued.length || saving || !vault?.ok}>
                  {saving ? 'Saving…' : `Save ${queued.length || ''} to vault`}
                </button>
              </div>
            </section>
          </div>
        </main>
      )}

      {showSettings && <SettingsDialog settings={settings} onSaved={s => { setSettings(s); void refreshVault(); }} onClose={() => setShowSettings(false)} />}
    </div>
  );
}

const VERDICT_TAG = { 'same-slab': 'Already saved', 'in-vault': 'In vault', wanted: 'Wanted', possible: 'Maybe owned', new: 'New' } as const;
