// Cuts a tall page image into screen-sized pieces. One very tall image is
// awkward to read: most viewers and tools shrink it to fit, and the text in it
// turns to mush. Pieces of about one screen each stay legible at full size.

export interface Slice {
  /** Offset from the top of the page, in image pixels. */
  top: number;
  height: number;
}

// 1280 x 900. A piece of roughly this many pixels is shown at full size by
// image tools that cap an image at a little over a megapixel.
const PIXEL_BUDGET = 1_152_000;
const MIN_HEIGHT = 600;
const MAX_HEIGHT = 1568;

/** Each piece repeats this much of the one before, so nothing is cut in two. */
export const SLICE_OVERLAP = 64;

// A last piece with less new content than this is folded into the one before.
const MIN_TAIL_RATIO = 0.15;

export function sliceHeightFor(width: number): number {
  const fit = Math.floor(PIXEL_BUDGET / Math.max(1, width));
  return Math.max(MIN_HEIGHT, Math.min(MAX_HEIGHT, fit));
}

export function planSlices(
  pageHeight: number,
  sliceHeight: number,
  overlap: number = SLICE_OVERLAP,
): Slice[] {
  const total = Math.floor(pageHeight);
  if (total < 1 || sliceHeight < 1) return [];

  const step = Math.max(1, sliceHeight - Math.max(0, overlap));
  const slices: Slice[] = [];
  let top = 0;

  while (top < total) {
    let height = Math.min(sliceHeight, total - top);
    const left = total - (top + height);
    if (left > 0 && left <= sliceHeight * MIN_TAIL_RATIO) height += left;
    slices.push({ top, height });
    if (top + height >= total) break;
    top += step;
  }
  return slices;
}

/** The piece whose range contains `y`, preferring the one where it sits highest. */
export function sliceIndexAt(slices: Slice[], y: number): number {
  let found = -1;
  for (let i = 0; i < slices.length; i += 1) {
    const slice = slices[i];
    if (slice && y >= slice.top && y < slice.top + slice.height) found = i;
  }
  if (found >= 0) return found;
  return slices.length > 0 && y >= 0 ? slices.length - 1 : -1;
}
