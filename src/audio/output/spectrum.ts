/**
 * The shape of the output's level report. Imports nothing on purpose: both
 * the output and the drawing side need these values, and a value import of
 * `synth.ts` would pull the AudioContext into the exercise layer.
 */

/**
 * How many bands the output is reported in. Small on purpose: this draws a
 * shape to read at a glance, not an analysis.
 */
export const SPECTRUM_BANDS = 64;

/** How much of each band carries over from the previous frame, so bars do not flicker. */
export const SPECTRUM_SMOOTHING = 0.75;
