import assert from 'node:assert/strict';
import { test } from 'node:test';

import { SLICE_OVERLAP, planSlices, sliceHeightFor, sliceIndexAt } from '../src/lib/slices.ts';

test('a piece is about one screen, whatever the page width', () => {
  assert.equal(sliceHeightFor(1280), 900);
  assert.equal(sliceHeightFor(1440), 800);
  // A phone-width page gets taller pieces, a very wide one shorter, within limits.
  assert.equal(sliceHeightFor(390), 1568);
  assert.equal(sliceHeightFor(3840), 600);
});

test('a page that fits in one piece is not cut', () => {
  assert.deepEqual(planSlices(800, 900), [{ top: 0, height: 800 }]);
  assert.deepEqual(planSlices(900, 900), [{ top: 0, height: 900 }]);
});

test('pieces cover the whole page and overlap by the stated amount', () => {
  const height = 18060;
  const slices = planSlices(height, 900);
  assert.equal(slices.length, 22);
  assert.equal(slices[0]?.top, 0);
  for (let i = 1; i < slices.length; i += 1) {
    const previous = slices[i - 1];
    const current = slices[i];
    assert.ok(previous && current);
    assert.equal(previous.top + previous.height - current.top, SLICE_OVERLAP);
  }
  const last = slices.at(-1);
  assert.ok(last);
  assert.equal(last.top + last.height, height);
});

test('a short remainder is added to the last piece instead of standing alone', () => {
  assert.deepEqual(planSlices(1000, 900), [{ top: 0, height: 1000 }]);
  // 264 px are left after the second piece, which is enough for a piece of its own.
  assert.deepEqual(planSlices(2000, 900), [
    { top: 0, height: 900 },
    { top: 836, height: 900 },
    { top: 1672, height: 328 },
  ]);
});

test('nothing is planned for an empty page', () => {
  assert.deepEqual(planSlices(0, 900), []);
  assert.deepEqual(planSlices(500, 0), []);
});

test('a position on the page maps to the piece that shows it best', () => {
  const slices = planSlices(2000, 900);
  assert.equal(sliceIndexAt(slices, 0), 0);
  assert.equal(sliceIndexAt(slices, 835), 0);
  // Inside the overlap the later piece wins: the spot sits near its top there.
  assert.equal(sliceIndexAt(slices, 850), 1);
  assert.equal(sliceIndexAt(slices, 1999), 2);
  // Below the captured part of a page that was cut off.
  assert.equal(sliceIndexAt(slices, 5000), 2);
  assert.equal(sliceIndexAt(slices, -1), -1);
  assert.equal(sliceIndexAt([], 10), -1);
});
