import { useEffect, useState } from 'react';

/**
 * Seconds left of a take, so a waiting control does not look broken.
 * Counts down, which answers "how much longer". Driven by its own timer,
 * since `AudioIn.listen` reports nothing until it resolves.
 */
export function useCountdown(running: boolean, seconds: number): number {
  const [left, setLeft] = useState(seconds);
  // Reset when a take starts or stops: adjusted during render, not in an
  // effect, so the first frame of a take already shows the full count.
  const [was, setWas] = useState({ running, seconds });
  if (was.running !== running || was.seconds !== seconds) {
    setWas({ running, seconds });
    setLeft(seconds);
  }

  useEffect(() => {
    if (!running) return undefined;
    const tick = setInterval(() => {
      // Never below zero: analysis can run a little past the take's length.
      setLeft((remaining) => Math.max(0, remaining - 1));
    }, 1000);
    return () => { clearInterval(tick); };
  }, [running, seconds]);

  return left;
}
