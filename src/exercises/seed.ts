/**
 * Where nondeterminism enters the application. The core only spends seeds
 * (ADR 0005); minting happens here, in one place, so no call site seeds badly.
 */

/** Exclusive upper bound, matching what `makeRng` accepts. */
const SEED_RANGE = 0x100000000;

function randomUint32(): number {
  // Math.random is an adequate fallback.
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    return crypto.getRandomValues(new Uint32Array(1))[0];
  }
  return Math.floor(Math.random() * SEED_RANGE);
}

/** A fresh seed, in the range `makeRng` accepts. */
export function newSeed(): number {
  return randomUint32();
}

/** An id for one recorded attempt; not the seed, since one exercise can be attempted twice. */
export function newAttemptId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${randomUint32().toString(36)}`;
}
