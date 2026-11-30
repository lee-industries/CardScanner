/**
 * Card presence detection against a calibrated, empty backdrop.
 *
 * Works on small RGBA frames (the renderer downsizes video to ~160px wide), so it runs every frame
 * without a GPU or OpenCV. The flow:
 *
 *   calibrate on the empty backdrop → empty → (something appears) settling → (holds still) PLACED
 *   → present → (backdrop visible again) REMOVED → empty
 *
 * One "placed" event is emitted per placement, which is what keeps AI identification to one call per card.
 * The Detector interface is the seam for a stronger detector later (e.g. an OpenCV/Python sidecar that
 * also finds the card's corners for perspective correction).
 */

export type Frame = { width: number; height: number; data: Uint8ClampedArray | Uint8Array };

/** Normalized 0..1 bounding box of the region that differs from the backdrop. */
export type Box = { x: number; y: number; w: number; h: number };

export type Analysis = {
  /** Fraction of pixels that differ from the backdrop. */
  coverage: number;
  /** Mean per-pixel change from the previous frame (0..255). High while a hand is moving. */
  motion: number;
  box: Box | null;
};

export type PresenceState = 'uncalibrated' | 'empty' | 'settling' | 'present';

export type PresenceEvent =
  | { type: 'placed'; box: Box | null; analysis: Analysis }
  | { type: 'removed' };

export type PresenceConfig = {
  /** A pixel differs from the backdrop when any channel is off by more than this. */
  pixelThreshold: number;
  /** Coverage at which something counts as placed... */
  presentCoverage: number;
  /** ...and below which the backdrop counts as clear again (hysteresis avoids flicker). */
  clearCoverage: number;
  /** Motion below this counts as still. */
  stillMotion: number;
  /** Consecutive still frames before a placement is captured. */
  stableFrames: number;
  /** Consecutive clear frames before a removal is reported. */
  clearFrames: number;
  /** How fast the backdrop model follows slow lighting changes while empty (0 disables). */
  adaptRate: number;
  /** A row/column belongs to the box when at least this fraction of it differs (ignores specks). */
  boxLineFraction: number;
};

export const DEFAULT_CONFIG: PresenceConfig = {
  pixelThreshold: 32,
  presentCoverage: 0.04,
  clearCoverage: 0.015,
  stillMotion: 3,
  stableFrames: 8,
  clearFrames: 5,
  adaptRate: 0.02,
  boxLineFraction: 0.08,
};

export interface Detector {
  readonly state: PresenceState;
  calibrate(frames: Frame[]): void;
  push(frame: Frame): { analysis: Analysis; event: PresenceEvent | null };
  reset(): void;
}

const luma = (d: Frame['data'], i: number) => (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8;

export class BackdropDetector implements Detector {
  private baseline: Float32Array | null = null;
  private previous: Uint8Array | null = null;
  private width = 0;
  private height = 0;
  private stillCount = 0;
  private clearCount = 0;
  state: PresenceState = 'uncalibrated';

  constructor(readonly config: PresenceConfig = DEFAULT_CONFIG) {}

  /** Averages a few frames of the empty backdrop. Call again whenever lighting or the camera moves. */
  calibrate(frames: Frame[]) {
    if (!frames.length) throw new Error('Calibrate needs at least one frame of the empty backdrop.');
    const { width, height } = frames[0];
    const base = new Float32Array(width * height * 3);
    for (const f of frames) {
      if (f.width !== width || f.height !== height) throw new Error('Calibration frames must share one size.');
      for (let p = 0, i = 0; p < width * height; p++, i += 4) {
        base[p * 3] += f.data[i]; base[p * 3 + 1] += f.data[i + 1]; base[p * 3 + 2] += f.data[i + 2];
      }
    }
    for (let k = 0; k < base.length; k++) base[k] /= frames.length;
    this.baseline = base;
    this.width = width;
    this.height = height;
    this.previous = null;
    this.stillCount = 0;
    this.clearCount = 0;
    this.state = 'empty';
  }

  reset() {
    this.baseline = null;
    this.previous = null;
    this.state = 'uncalibrated';
  }

  /** Feed one frame; returns what it saw and, at most once per placement or removal, an event. */
  push(frame: Frame): { analysis: Analysis; event: PresenceEvent | null } {
    if (!this.baseline || this.state === 'uncalibrated') throw new Error('Calibrate on the empty backdrop first.');
    if (frame.width !== this.width || frame.height !== this.height) throw new Error('Frame size changed; calibrate again.');
    const analysis = this.analyze(frame);
    const c = this.config;
    let event: PresenceEvent | null = null;

    switch (this.state) {
      case 'empty':
        if (analysis.coverage >= c.presentCoverage) { this.state = 'settling'; this.stillCount = 0; }
        else this.adapt(frame);
        break;
      case 'settling':
        if (analysis.coverage < c.clearCoverage) { this.state = 'empty'; break; }
        this.stillCount = analysis.motion <= c.stillMotion ? this.stillCount + 1 : 0;
        if (this.stillCount >= c.stableFrames) {
          this.state = 'present';
          this.clearCount = 0;
          event = { type: 'placed', box: analysis.box, analysis };
        }
        break;
      case 'present':
        this.clearCount = analysis.coverage < c.clearCoverage ? this.clearCount + 1 : 0;
        if (this.clearCount >= c.clearFrames) { this.state = 'empty'; event = { type: 'removed' }; }
        break;
    }
    return { analysis, event };
  }

  private analyze(frame: Frame): Analysis {
    const { width, height, data } = frame;
    const base = this.baseline!;
    const t = this.config.pixelThreshold;
    const rows = new Uint32Array(height);
    const cols = new Uint32Array(width);
    const lum = new Uint8Array(width * height);
    let changed = 0;
    let motion = 0;

    for (let y = 0, p = 0; y < height; y++) {
      for (let x = 0; x < width; x++, p++) {
        const i = p * 4;
        const b = p * 3;
        const diff = Math.max(Math.abs(data[i] - base[b]), Math.abs(data[i + 1] - base[b + 1]), Math.abs(data[i + 2] - base[b + 2]));
        if (diff > t) { changed++; rows[y]++; cols[x]++; }
        lum[p] = luma(data, i);
        if (this.previous) motion += Math.abs(lum[p] - this.previous[p]);
      }
    }
    // The first frame after calibration has nothing to compare with: treat it as moving.
    motion = this.previous ? motion / lum.length : 255;
    this.previous = lum;
    return { coverage: changed / lum.length, motion, box: this.boundingBox(rows, cols) };
  }

  private boundingBox(rows: Uint32Array, cols: Uint32Array): Box | null {
    const f = this.config.boxLineFraction;
    const span = (counts: Uint32Array, length: number) => {
      const min = Math.max(1, Math.round(length * f));
      let first = -1;
      let last = -1;
      for (let k = 0; k < counts.length; k++) if (counts[k] >= min) { if (first < 0) first = k; last = k; }
      return first < 0 ? null : [first, last + 1] as const;
    };
    const ys = span(rows, this.width);
    const xs = span(cols, this.height);
    if (!ys || !xs) return null;
    return { x: xs[0] / this.width, y: ys[0] / this.height, w: (xs[1] - xs[0]) / this.width, h: (ys[1] - ys[0]) / this.height };
  }

  /** Slowly folds the current (empty) frame into the backdrop model to follow daylight changes. */
  private adapt(frame: Frame) {
    const a = this.config.adaptRate;
    if (!a) return;
    const base = this.baseline!;
    for (let p = 0, i = 0; p < this.width * this.height; p++, i += 4) {
      base[p * 3] += (frame.data[i] - base[p * 3]) * a;
      base[p * 3 + 1] += (frame.data[i + 1] - base[p * 3 + 1]) * a;
      base[p * 3 + 2] += (frame.data[i + 2] - base[p * 3 + 2]) * a;
    }
  }
}

/** Grows a box by a margin (fraction of its size) and clamps it to the frame. */
export function padBox(box: Box, margin = 0.06): Box {
  const x = Math.max(0, box.x - box.w * margin);
  const y = Math.max(0, box.y - box.h * margin);
  return { x, y, w: Math.min(1 - x, box.w * (1 + 2 * margin)), h: Math.min(1 - y, box.h * (1 + 2 * margin)) };
}
