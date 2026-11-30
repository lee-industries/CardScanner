/**
 * Video sources. Everything downstream (detection, capture) reads from a MediaStream in a <video>,
 * so the real camera and the simulator are interchangeable.
 */

export async function listCameras(): Promise<MediaDeviceInfo[]> {
  // Labels are only filled in after camera permission was granted once.
  return (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput');
}

export async function openCamera(deviceId: string): Promise<MediaStream> {
  return navigator.mediaDevices.getUserMedia({
    audio: false,
    video: {
      ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
      width: { ideal: 1920 },
      height: { ideal: 1080 },
      frameRate: { ideal: 30 },
    },
  });
}

/**
 * Freezes the camera's current exposure and white balance (where the camera allows it). Without this, a bright
 * card makes the webcam re-expose, the whole backdrop shifts, and the detector sees "everything changed".
 * Call it at calibration, after lighting is set. Returns what could be locked.
 */
export async function lockExposure(stream: MediaStream): Promise<string[]> {
  const track = stream.getVideoTracks()[0];
  if (!track?.getCapabilities) return [];
  // Image-capture constraints aren't in the DOM typings yet.
  const caps = track.getCapabilities() as Record<string, unknown>;
  const now = track.getSettings() as Record<string, unknown>;
  const locked: string[] = [];
  const tryLock = async (mode: string, value: string, label: string) => {
    if (!(caps[mode] as string[] | undefined)?.includes('manual') || now[value] === undefined) return;
    try {
      await track.applyConstraints({ advanced: [{ [mode]: 'manual', [value]: now[value] } as MediaTrackConstraintSet] });
      locked.push(label);
    } catch { /* this camera won't take it; detection still works, just less robustly */ }
  };
  await tryLock('exposureMode', 'exposureTime', 'exposure');
  await tryLock('whiteBalanceMode', 'colorTemperature', 'white balance');
  return locked;
}

type SimPhase = 'empty' | 'arriving' | 'resting';

/**
 * A virtual backdrop kit for working without the camera rig: card images are "placed" on a black desk
 * with sensor noise, a moving-hand phase, and a resting phase, so the detector sees realistic frames.
 */
export class Simulator {
  readonly canvas = document.createElement('canvas');
  readonly stream: MediaStream;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly backdrop: ImageData;
  private queue: ImageBitmap[] = [];
  private card: { image: ImageBitmap; x: number; y: number; angle: number } | null = null;
  private phase: SimPhase = 'empty';
  private phaseStart = 0;
  private timer = 0;
  auto = true;
  /** Seconds a card rests on the backdrop in auto mode. */
  dwell = 4;
  onChange: (() => void) | null = null;

  constructor(width = 1280, height = 720) {
    this.canvas.width = width;
    this.canvas.height = height;
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true })!;
    this.backdrop = this.makeBackdrop();
    this.stream = this.canvas.captureStream(30);
    this.timer = window.setInterval(() => this.tick(), 1000 / 30);
  }

  get waiting() { return this.queue.length; }
  get hasCard() { return this.phase !== 'empty'; }

  async add(files: FileList | File[]) {
    for (const file of Array.from(files)) {
      if (!file.type.startsWith('image/')) continue;
      this.queue.push(await createImageBitmap(file));
    }
    this.onChange?.();
  }

  /** Puts the next queued card on the backdrop. */
  placeNext() {
    const image = this.queue.shift();
    if (!image) return;
    const { width, height } = this.canvas;
    this.card = { image, x: width / 2 + (Math.random() - 0.5) * width * 0.08, y: height / 2 + (Math.random() - 0.5) * height * 0.08, angle: (Math.random() - 0.5) * 0.08 };
    this.setPhase('arriving');
  }

  remove() {
    this.card?.image.close();
    this.card = null;
    this.setPhase('empty');
  }

  stop() {
    window.clearInterval(this.timer);
    this.stream.getTracks().forEach(t => t.stop());
  }

  private setPhase(phase: SimPhase) {
    this.phase = phase;
    this.phaseStart = performance.now();
    this.onChange?.();
  }

  private makeBackdrop() {
    const { width, height } = this.canvas;
    const g = this.ctx.createRadialGradient(width / 2, height / 2, 50, width / 2, height / 2, width * 0.7);
    g.addColorStop(0, '#1a1a1c');
    g.addColorStop(1, '#0a0a0b');
    this.ctx.fillStyle = g;
    this.ctx.fillRect(0, 0, width, height);
    const image = this.ctx.getImageData(0, 0, width, height);
    for (let i = 0; i < image.data.length; i += 4) {
      const n = (Math.random() - 0.5) * 6; // matte desk texture
      image.data[i] += n; image.data[i + 1] += n; image.data[i + 2] += n;
    }
    return image;
  }

  private tick() {
    const elapsed = (performance.now() - this.phaseStart) / 1000;
    if (this.auto) {
      if (this.phase === 'empty' && elapsed > 1.5 && this.queue.length) this.placeNext();
      else if (this.phase === 'arriving' && elapsed > 0.9) this.setPhase('resting');
      else if (this.phase === 'resting' && elapsed > this.dwell) this.remove();
    } else if (this.phase === 'arriving' && elapsed > 0.9) this.setPhase('resting');
    this.draw();
  }

  private draw() {
    const { ctx } = this;
    const { width, height } = this.canvas;
    ctx.putImageData(this.backdrop, 0, 0);
    if (this.card) {
      const { image } = this.card;
      const h = height * 0.62;
      const w = h * (image.width / image.height);
      // While "arriving", the card slides and wobbles like it's still in a hand.
      const wobble = this.phase === 'arriving' ? 1 - Math.min(1, (performance.now() - this.phaseStart) / 900) : 0;
      ctx.save();
      ctx.translate(this.card.x + wobble * 160 + Math.sin(performance.now() / 40) * wobble * 12, this.card.y + wobble * 60);
      ctx.rotate(this.card.angle + wobble * 0.2);
      ctx.shadowColor = 'rgba(0,0,0,.45)';
      ctx.shadowBlur = 18;
      ctx.shadowOffsetY = 6;
      ctx.drawImage(image, -w / 2, -h / 2, w, h);
      ctx.restore();
    }
    // A little sensor noise, so the detector never sees perfectly identical frames.
    // (Kept faint: real webcams lose most of their noise when downscaled for analysis.)
    ctx.globalAlpha = 0.006;
    ctx.fillStyle = Math.random() > 0.5 ? '#fff' : '#000';
    ctx.fillRect(0, 0, width, height);
    ctx.globalAlpha = 1;
  }
}
