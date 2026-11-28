/*
  The FFT and windowing for the analysis chain, ported from the sibling
  tuner's `Fft.kt` (its ADR 0001). Tables are precomputed so a transform
  allocates nothing: in the worker a GC pause is a dropped frame.
*/

/** Audio as the platform (`Float32Array`) or fixtures and internals (`Float64Array`) supply it. */
export type Samples = Float32Array | Float64Array;

/** Smallest power of two at or above `n`; a loop avoids relying on `Math.log2` being exact. */
export function nextPow2(n: number): number {
  if (!Number.isFinite(n) || n <= 1) return 1;
  let size = 1;
  while (size < n) size *= 2;
  return size;
}

/** Power of two nearest `n` on a log scale, which suits a size standing for a duration. */
export function nearestPow2(n: number): number {
  const above = nextPow2(n);
  const below = above / 2;
  return above / n < n / below ? above : below;
}

export function isPow2(n: number): boolean {
  return Number.isInteger(n) && n > 1 && (n & (n - 1)) === 0;
}

/**
 * Periodic Hann window, dividing by `N` not `N − 1`: only the periodic form
 * sums to exactly 1 at a half-frame hop, which spectral flux relies on.
 */
export function hannWindow(size: number): Float64Array {
  const w = new Float64Array(size);
  for (let i = 0; i < size; i++) w[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / size));
  return w;
}

/** In-place iterative radix-2 Cooley–Tukey FFT. */
export class Fft {
  readonly size: number;

  private readonly cosTable: Float64Array;
  private readonly sinTable: Float64Array;
  private readonly bitReverse: Int32Array;

  // Scratch for the real-input entry points, so repeated calls allocate nothing.
  private readonly scratchRe: Float64Array;
  private readonly scratchIm: Float64Array;

  constructor(size: number) {
    if (!isPow2(size)) throw new Error(`FFT size must be a power of two, got ${size}`);
    this.size = size;
    this.cosTable = new Float64Array(size / 2);
    this.sinTable = new Float64Array(size / 2);
    this.bitReverse = new Int32Array(size);
    this.scratchRe = new Float64Array(size);
    this.scratchIm = new Float64Array(size);

    for (let i = 0; i < size / 2; i++) {
      const angle = (-2 * Math.PI * i) / size;
      this.cosTable[i] = Math.cos(angle);
      this.sinTable[i] = Math.sin(angle);
    }
    let bits = 0;
    while (1 << bits < size) bits++;
    for (let i = 0; i < size; i++) {
      let remaining = i;
      let reversed = 0;
      for (let b = 0; b < bits; b++) {
        reversed = (reversed << 1) | (remaining & 1);
        remaining >>>= 1;
      }
      this.bitReverse[i] = reversed;
    }
  }

  /** Forward transform of `re`/`im`, both of length `size`, in place. */
  forward(re: Float64Array, im: Float64Array): void {
    const { size, cosTable, sinTable, bitReverse } = this;
    if (re.length !== size || im.length !== size) {
      throw new Error(`Arrays must be of length ${size}`);
    }

    for (let i = 0; i < size; i++) {
      const j = bitReverse[i];
      if (j > i) {
        let tmp = re[i]; re[i] = re[j]; re[j] = tmp;
        tmp = im[i]; im[i] = im[j]; im[j] = tmp;
      }
    }

    for (let blockSize = 2; blockSize <= size; blockSize <<= 1) {
      const half = blockSize / 2;
      const tableStep = size / blockSize;
      for (let blockStart = 0; blockStart < size; blockStart += blockSize) {
        for (let i = blockStart, t = 0; i < blockStart + half; i++, t += tableStep) {
          const pair = i + half;
          const c = cosTable[t];
          const s = sinTable[t];
          const tre = re[pair] * c - im[pair] * s;
          const tim = re[pair] * s + im[pair] * c;
          re[pair] = re[i] - tre;
          im[pair] = im[i] - tim;
          re[i] += tre;
          im[i] += tim;
        }
      }
    }
  }

  /** Inverse transform, normalised by `1/size`, in place. */
  inverse(re: Float64Array, im: Float64Array): void {
    const { size } = this;
    for (let i = 0; i < size; i++) im[i] = -im[i];
    this.forward(re, im);
    const scale = 1 / size;
    for (let i = 0; i < size; i++) {
      re[i] *= scale;
      im[i] *= -scale;
    }
  }

  /**
   * Transform of a real frame into the caller's `re`/`im`. Uses the complex
   * engine rather than a packed real transform, for simplicity over speed.
   */
  forwardReal(samples: Samples, re: Float64Array, im: Float64Array): void {
    const { size } = this;
    if (samples.length < size) throw new Error(`Need ${size} samples, got ${samples.length}`);
    for (let i = 0; i < size; i++) {
      re[i] = samples[i];
      im[i] = 0;
    }
    this.forward(re, im);
  }

  /** Magnitude of each bin from DC to Nyquist inclusive (`size/2 + 1`); the rest mirror these. */
  magnitudes(samples: Samples, out?: Float64Array): Float64Array {
    const bins = this.size / 2 + 1;
    const result = out ?? new Float64Array(bins);
    if (result.length < bins) throw new Error(`Output needs ${bins} bins, got ${result.length}`);
    this.forwardReal(samples, this.scratchRe, this.scratchIm);
    for (let i = 0; i < bins; i++) {
      result[i] = Math.hypot(this.scratchRe[i], this.scratchIm[i]);
    }
    return result;
  }
}
