import { useCallback, useEffect, useRef, useState } from 'react';
import { BackdropDetector, type Analysis, type Box, type Frame, type PresenceState } from '../../core/presence';
import { sampleFrame } from './capture';

const ANALYZE_EVERY_MS = 100; // 10 checks a second is plenty for placing a card by hand

/**
 * Runs the presence detector on the live video and calls onPlaced once per placement.
 * Calibrate with the backdrop empty; recalibrate when the light or camera position changes.
 */
export function useDetection(video: React.RefObject<HTMLVideoElement | null>, onPlaced: (box: Box | null) => void, onRemoved?: () => void) {
  const detector = useRef(new BackdropDetector());
  const [state, setState] = useState<PresenceState>('uncalibrated');
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [calibrating, setCalibrating] = useState(false);
  const paused = useRef(false);
  const handlers = useRef({ onPlaced, onRemoved });
  handlers.current = { onPlaced, onRemoved };

  useEffect(() => {
    let last = 0;
    let raf = 0;
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      if (now - last < ANALYZE_EVERY_MS || paused.current) return;
      last = now;
      const d = detector.current;
      const el = video.current;
      if (!el || d.state === 'uncalibrated') return;
      const frame = sampleFrame(el);
      if (!frame) return;
      try {
        const { analysis, event } = d.push(frame);
        setAnalysis(analysis);
        setState(d.state);
        if (event?.type === 'placed') handlers.current.onPlaced(event.box);
        if (event?.type === 'removed') handlers.current.onRemoved?.();
      } catch {
        // The video size changed (new camera or resolution): calibration no longer applies.
        d.reset();
        setState('uncalibrated');
      }
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [video]);

  /** Averages ~1 second of the empty backdrop. */
  const calibrate = useCallback(async () => {
    const el = video.current;
    if (!el) return;
    setCalibrating(true);
    paused.current = true;
    try {
      const frames: Frame[] = [];
      for (let i = 0; i < 10; i++) {
        const f = sampleFrame(el);
        if (f) frames.push(f);
        await new Promise(r => setTimeout(r, ANALYZE_EVERY_MS));
      }
      if (!frames.length) throw new Error('No video yet. Start the camera or simulator first.');
      detector.current.calibrate(frames);
      setState('empty');
      setAnalysis(null);
    } finally {
      paused.current = false;
      setCalibrating(false);
    }
  }, [video]);

  const reset = useCallback(() => { detector.current.reset(); setState('uncalibrated'); setAnalysis(null); }, []);

  return { state, analysis, calibrate, calibrating, reset };
}
