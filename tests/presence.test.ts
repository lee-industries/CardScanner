import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BackdropDetector, padBox, type Frame, type PresenceEvent } from '../src/core/presence';

const W = 80;
const H = 60;

/** A green backdrop with per-pixel noise, optionally with a white "card" rectangle. */
function frame(card?: { x: number; y: number; w: number; h: number }, noise = 4): Frame {
  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4;
    const n = (Math.random() - 0.5) * noise;
    const inCard = card && x >= card.x && x < card.x + card.w && y >= card.y && y < card.y + card.h;
    data[i] = (inCard ? 235 : 40) + n; data[i + 1] = (inCard ? 230 : 95) + n; data[i + 2] = (inCard ? 220 : 60) + n; data[i + 3] = 255;
  }
  return { width: W, height: H, data };
}

function calibrated() {
  const d = new BackdropDetector();
  d.calibrate(Array.from({ length: 5 }, () => frame()));
  return d;
}

const run = (d: BackdropDetector, frames: Frame[]) => frames.map(f => d.push(f).event).filter((e): e is PresenceEvent => e !== null);

test('needs calibration first', () => {
  assert.throws(() => new BackdropDetector().push(frame()), /Calibrate/);
});

test('an empty backdrop never triggers', () => {
  const d = calibrated();
  assert.deepEqual(run(d, Array.from({ length: 40 }, () => frame())), []);
  assert.equal(d.state, 'empty');
});

test('a card that holds still is captured exactly once, then removal is reported', () => {
  const d = calibrated();
  const card = { x: 25, y: 10, w: 28, h: 40 };
  const events = run(d, [
    ...Array.from({ length: 3 }, () => frame()),
    ...Array.from({ length: 30 }, () => frame(card)),
    ...Array.from({ length: 10 }, () => frame()),
  ]);
  assert.deepEqual(events.map(e => e.type), ['placed', 'removed']);
  const placed = events[0];
  assert.ok(placed.type === 'placed' && placed.box);
  // The box lands on the card (within a pixel or two at this resolution).
  assert.ok(Math.abs(placed.box.x - card.x / W) < 0.03);
  assert.ok(Math.abs(placed.box.y - card.y / H) < 0.04);
  assert.ok(Math.abs(placed.box.w - card.w / W) < 0.04);
  assert.ok(Math.abs(placed.box.h - card.h / H) < 0.04);
});

test('a moving card (still in hand) is not captured until it settles', () => {
  const d = calibrated();
  const moving = Array.from({ length: 15 }, (_, k) => frame({ x: 5 + k * 3, y: 10, w: 20, h: 30 }));
  assert.deepEqual(run(d, moving), []);
  assert.equal(d.state, 'settling');
  const events = run(d, Array.from({ length: 12 }, () => frame({ x: 50, y: 10, w: 20, h: 30 })));
  assert.deepEqual(events.map(e => e.type), ['placed']);
});

test('a brief flicker of empty frames while present does not count as removal', () => {
  const d = calibrated();
  const card = { x: 25, y: 10, w: 28, h: 40 };
  run(d, Array.from({ length: 15 }, () => frame(card)));
  assert.equal(d.state, 'present');
  const events = run(d, [frame(), frame(), ...Array.from({ length: 5 }, () => frame(card))]);
  assert.deepEqual(events, []);
  assert.equal(d.state, 'present');
});

test('consecutive cards are each captured', () => {
  const d = calibrated();
  const one = { x: 10, y: 10, w: 25, h: 35 };
  const two = { x: 40, y: 15, w: 25, h: 35 };
  const empty = () => Array.from({ length: 8 }, () => frame());
  const hold = (c: typeof one) => Array.from({ length: 14 }, () => frame(c));
  const events = run(d, [...empty(), ...hold(one), ...empty(), ...hold(two), ...empty()]);
  assert.deepEqual(events.map(e => e.type), ['placed', 'removed', 'placed', 'removed']);
});

test('slow lighting drift on the empty backdrop is absorbed', () => {
  const d = calibrated();
  const drift = Array.from({ length: 120 }, (_, k) => {
    const f = frame();
    const shift = k * 0.25; // ends 30 levels brighter, which would look like a card without adaptation
    for (let i = 0; i < f.data.length; i += 4) { f.data[i] += shift; f.data[i + 1] += shift; f.data[i + 2] += shift; }
    return f;
  });
  assert.deepEqual(run(d, drift), []);
});

test('padBox grows the box and stays inside the frame', () => {
  const box = padBox({ x: 0.01, y: 0.5, w: 0.5, h: 0.5 }, 0.1);
  assert.equal(box.x, 0);
  assert.ok(box.y < 0.5);
  assert.ok(box.y + box.h <= 1 + 1e-9);
  assert.ok(box.x + box.w <= 1 + 1e-9);
});
