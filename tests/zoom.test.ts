import test from 'node:test';
import assert from 'node:assert/strict';
import { zoomBox } from '../src/core/zoom';

test('zoom captures the centered preview region', () => {
  assert.deepEqual(zoomBox(1), { x: 0, y: 0, w: 1, h: 1 });
  assert.deepEqual(zoomBox(2), { x: 0.25, y: 0.25, w: 0.5, h: 0.5 });
});

test('detector boxes map from the zoomed view into the original frame', () => {
  assert.deepEqual(zoomBox(2, { x: 0.25, y: 0.5, w: 0.5, h: 0.25 }),
    { x: 0.375, y: 0.5, w: 0.25, h: 0.125 });
  assert.deepEqual(zoomBox(Number.NaN), zoomBox(1));
  assert.deepEqual(zoomBox(10), zoomBox(4));
});
