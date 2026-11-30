import { useEffect, useState } from 'react';
import type { Analysis, PresenceState } from '../../core/presence';
import type { Simulator } from './sources';

export type SourceMode = 'simulator' | 'camera';

/** What the (free, local) detector sees. With Auto off it only guides you; nothing is sent to the AI. */
const STATE_TEXT: Record<PresenceState, { auto: string; manual: string }> = {
  uncalibrated: { auto: 'Clear the backdrop, then Calibrate', manual: 'Place a card and press Scan card' },
  empty: { auto: 'Ready: place a card', manual: 'Ready: place a card' },
  settling: { auto: 'Card seen: hold still…', manual: 'Card seen: hold still…' },
  present: { auto: 'Captured: remove the card when done', manual: 'Card ready: press Scan card' },
};

type Props = {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  stream: MediaStream | null;
  mode: SourceMode;
  onMode: (mode: SourceMode) => void;
  sourceError: string;
  zoom: number;
  onZoom: (zoom: number) => void;
  zoomDial: boolean;
  onZoomDial: (enabled: boolean) => void;
  dialError: string;
  state: PresenceState;
  analysis: Analysis | null;
  calibrating: boolean;
  onCalibrate: () => void;
  /** Captures the card in frame and sends it to the AI. */
  onScan: () => void;
  scanLabel: string;
  /** Auto: identify on its own as soon as a placed card holds still (off by default; costs an AI call per card). */
  auto: boolean;
  onAuto: (on: boolean) => void;
  simulator: Simulator | null;
  waitingForBack: boolean;
  /** The latest scan's result, drawn over the video. */
  overlay?: React.ReactNode;
};

export function Stage(p: Props) {
  const [aspect, setAspect] = useState(16 / 9);

  useEffect(() => {
    const el = p.videoRef.current;
    if (!el) return;
    el.srcObject = p.stream;
    const sized = () => el.videoWidth && setAspect(el.videoWidth / el.videoHeight);
    el.addEventListener('loadedmetadata', sized);
    return () => el.removeEventListener('loadedmetadata', sized);
  }, [p.stream, p.videoRef]);

  const box = p.analysis?.box;
  const text = STATE_TEXT[p.state][p.auto ? 'auto' : 'manual'];
  const status = p.waitingForBack && (p.state === 'empty' || !p.auto) ? 'Flip the card, then scan its back' : text;
  // Without Auto, the detector's "present" just means a card is ready to scan.
  const pillState = !p.auto && p.state === 'present' ? 'ready' : p.state;

  return (
    <section className="stage">
      <div className="stage-bar">
        <div className="segmented" role="tablist" aria-label="Video source">
          {(['simulator', 'camera'] as const).map(m => (
            <button key={m} role="tab" aria-selected={p.mode === m} className={p.mode === m ? 'on' : ''} onClick={() => p.onMode(m)}>
              {m === 'simulator' ? 'Simulator' : 'Camera'}
            </button>
          ))}
        </div>
        <div className={`pill state-${pillState}`}>{status}</div>
        <div className="spacer" />
        <button className="secondary" onClick={p.onCalibrate} disabled={p.calibrating || !p.stream}
          title="Teaches the detector the empty backdrop, so it can tell when a card is in frame">
          {p.calibrating ? 'Calibrating…' : 'Calibrate'}
        </button>
      </div>

      <div className="scan-bar">
        <button className="scan-button" onClick={p.onScan} disabled={!p.stream} title="Space bar">
          {p.scanLabel} <kbd>Space</kbd>
        </button>
        <label className="switch" title="Identify automatically when a placed card holds still. Uses an AI call for every card placed.">
          <input type="checkbox" role="switch" checked={p.auto} onChange={e => p.onAuto(e.target.checked)} disabled={p.state === 'uncalibrated' && !p.auto} />
          <span className="track" aria-hidden><span className="thumb" /></span>
          Auto
        </label>
        <span className="muted small">
          {p.auto ? 'Every card that settles is identified (an AI call each).'
            : p.state === 'uncalibrated' ? 'Calibrate to use Auto and the card outline.' : 'The AI runs only when you press Scan card.'}
        </span>
      </div>

      <div className="video-frame" style={{ aspectRatio: String(aspect) }}>
        <video ref={p.videoRef} autoPlay muted playsInline data-zoom={p.zoom} style={{ transform: `scale(${p.zoom})` }} />
        {box && p.state !== 'empty' && p.state !== 'uncalibrated' && (
          <div className={`box state-${p.state}`} style={{ left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.w * 100}%`, height: `${box.h * 100}%` }} />
        )}
        {p.overlay}
        {!p.stream && <div className="video-empty">{p.sourceError || 'Starting video…'}</div>}
      </div>

      {p.mode === 'camera' && <div className="camera-zoom">
        <div className="row">
          <label htmlFor="camera-zoom">Zoom {p.zoom.toFixed(1)}×</label>
          <button className="secondary small" aria-label="Zoom out" disabled={!p.stream || p.zoom <= 1} onClick={() => p.onZoom(p.zoom - 0.1)}>−</button>
          <input id="camera-zoom" aria-label="Camera zoom" type="range" min="1" max="4" step="0.1" value={p.zoom} disabled={!p.stream} onChange={e => p.onZoom(Number(e.target.value))} />
          <button className="secondary small" aria-label="Zoom in" disabled={!p.stream || p.zoom >= 4} onClick={() => p.onZoom(p.zoom + 0.1)}>+</button>
          <button className="ghost small" disabled={!p.stream} onClick={() => p.onZoom(1)}>Reset</button>
        </div>
        <label className="check"><input type="checkbox" checked={p.zoomDial} onChange={e => p.onZoomDial(e.target.checked)} /> Use volume dial for zoom while this app is focused</label>
        <p className="hint">Digital zoom · + / − keys also work. After zooming, clear the desk and recalibrate for Auto.</p>
        {p.dialError && <p className="error-text" role="status">{p.dialError}</p>}
      </div>}

      <div className="meters">
        <span>Coverage {p.analysis ? `${(p.analysis.coverage * 100).toFixed(1)}%` : '—'}</span>
        <span>Motion {p.analysis ? p.analysis.motion.toFixed(1) : '—'}</span>
      </div>

      {p.mode === 'simulator' && p.simulator && <SimulatorControls sim={p.simulator} />}
    </section>
  );
}

function SimulatorControls({ sim }: { sim: Simulator }) {
  const [, rerender] = useState(0);
  useEffect(() => { sim.onChange = () => rerender(n => n + 1); return () => { sim.onChange = null; }; }, [sim]);

  return (
    <div className="sim">
      <div className="sim-head">
        <strong>Simulator</strong>
        <span className="muted">Card photos are placed on a virtual backdrop so you can run the full flow without the rig.</span>
      </div>
      <div className="sim-row">
        <label className="button secondary">
          Add card images…
          <input type="file" accept="image/jpeg,image/png,image/webp" multiple hidden onChange={e => { if (e.target.files) void sim.add(e.target.files); e.target.value = ''; }} />
        </label>
        <span className="muted">{sim.waiting} waiting</span>
        <div className="spacer" />
        <label className="check"><input type="checkbox" checked={sim.auto} onChange={e => { sim.auto = e.target.checked; rerender(n => n + 1); }} /> Auto place &amp; remove</label>
        <button className="secondary" onClick={() => sim.placeNext()} disabled={sim.auto || !sim.waiting || sim.hasCard}>Place next</button>
        <button className="secondary" onClick={() => sim.remove()} disabled={sim.auto || !sim.hasCard}>Remove</button>
      </div>
    </div>
  );
}
