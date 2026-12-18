/**
 * Asks the water to ripple at a point on screen, from outside the cursor's
 * own waves: the ships under Map life (life/engine.ts) push the water as
 * they sail, and WaterRipples.tsx turns each push into rings. Nobody
 * listening (a phone, reduced motion, no water drawn) means nothing happens.
 */
type Listener = (x: number, y: number, strength: number) => void;

const listeners = new Set<Listener>();

export function onWaterDisturb(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** A push of `strength` (a cursor drop is about 1.5) at (x, y), in map-container pixels. */
export function disturbWater(x: number, y: number, strength: number): void {
  for (const listener of listeners) listener(x, y, strength);
}
