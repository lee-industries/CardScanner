import { padBox, type Box, type Frame } from '../../core/presence';

/** Width of the frames the detector analyzes. Small keeps it fast; the capture uses full resolution. */
export const ANALYSIS_WIDTH = 160;

const analysisCanvas = document.createElement('canvas');
const analysisCtx = analysisCanvas.getContext('2d', { willReadFrequently: true })!;

/** A small RGBA copy of the current video frame for the detector. */
export function sampleFrame(video: HTMLVideoElement): Frame | null {
  if (!video.videoWidth || video.readyState < 2) return null;
  const w = ANALYSIS_WIDTH;
  const h = Math.round((video.videoHeight / video.videoWidth) * w);
  if (analysisCanvas.width !== w || analysisCanvas.height !== h) { analysisCanvas.width = w; analysisCanvas.height = h; }
  analysisCtx.drawImage(video, 0, 0, w, h);
  return analysisCtx.getImageData(0, 0, w, h);
}

export type Shot = { bytes: Uint8Array; url: string };

const MAX_SIDE = 1600; // same limit Cardfolio applies to uploads

/** Full-resolution crop of the card (with a margin), as JPEG bytes plus a preview URL. */
export async function captureShot(video: HTMLVideoElement, box: Box | null): Promise<Shot> {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  const b = box ? padBox(box) : { x: 0, y: 0, w: 1, h: 1 };
  const sx = Math.round(b.x * vw);
  const sy = Math.round(b.y * vh);
  const sw = Math.max(1, Math.round(b.w * vw));
  const sh = Math.max(1, Math.round(b.h * vh));
  const scale = Math.min(1, MAX_SIDE / Math.max(sw, sh));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(sw * scale);
  canvas.height = Math.round(sh * scale);
  canvas.getContext('2d')!.drawImage(video, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(b => (b ? resolve(b) : reject(new Error('Capture failed.'))), 'image/jpeg', 0.9));
  return { bytes: new Uint8Array(await blob.arrayBuffer()), url: URL.createObjectURL(blob) };
}
