import { describe, expect, it } from 'vitest';
import { centsOff, freqOf } from '../../theory/pitch';
import { COMPASS, playbackRate } from './pack';

// Resampling arithmetic for sampled voices. Per
// `docs/instrument-pack-format.md`, a pack records only some semitones and
// the player computes the rate `2 ** ((wanted - nearest) / 12)` rather than
// storing it. Getting it wrong yields a plausible but wrong note.

// The shipped function and compass, not copies, so this tests the code
// that runs.

/** How far off is "off", in cents. A cent is about the limit of discrimination. */
const AUDIBLE_CENTS = 1;

describe('resampling from a neighbouring semitone', () => {
  /** A recording played at the prescribed rate is exactly the pitch asked for. Swept over every pair. */
  it('lands on the frequency pitch.ts says the wanted note has', () => {
    let pairs = 0;
    for (let nearest = COMPASS.lowest; nearest <= COMPASS.highest; nearest += 1) {
      for (let shift = -6; shift <= 6; shift += 1) {
        const wanted = nearest + shift;
        if (wanted < COMPASS.lowest || wanted > COMPASS.highest) continue;
        const sounded = freqOf(nearest) * playbackRate(wanted, nearest);
        const { midi, cents } = centsOff(sounded);
        expect(midi, `${nearest} shifted by ${shift}`).toBe(wanted);
        expect(Math.abs(cents), `${nearest} shifted by ${shift}`).toBeLessThan(0.01);
        pairs += 1;
      }
    }
    // A loop whose bounds crossed would assert nothing and pass.
    expect(pairs).toBeGreaterThan(1000);
  });

  // The control: equal-temperament rates cancel exactly, so a test that only
  // saw large errors would pass a nearly-right resampler. A rate rounded to two
  // decimals must be noticed.
  it('would notice a rate that had been rounded on its way through a file', () => {
    const rounded: { shift: number; cents: number }[] = [];
    for (let shift = -6; shift <= 6; shift += 1) {
      const nearest = 60;
      const rate = Math.round(playbackRate(nearest + shift, nearest) * 100) / 100;
      const { cents } = centsOff(freqOf(nearest) * rate);
      rounded.push({ shift, cents });
    }
    const audible = rounded.filter((r) => Math.abs(r.cents) >= AUDIBLE_CENTS);
    expect(audible.length, 'rounding the ratio is inaudible, so this is not a check')
      .toBeGreaterThan(8);
  });

  /** Every third semitone means no note is more than one semitone from a recording. */
  it('never reaches further than the sampling interval allows', () => {
    for (const interval of [1, 2, 3, 4, 6]) {
      const recorded: number[] = [];
      for (let m = COMPASS.lowest; m <= COMPASS.highest; m += interval) recorded.push(m);

      let worst = 0;
      for (let wanted = COMPASS.lowest; wanted <= recorded[recorded.length - 1]; wanted += 1) {
        const nearest = recorded.reduce(
          (best, m) => (Math.abs(m - wanted) < Math.abs(best - wanted) ? m : best),
        );
        worst = Math.max(worst, Math.abs(wanted - nearest));
      }
      expect(worst, `every ${interval} semitones`).toBe(Math.floor(interval / 2));
    }
  });
});
