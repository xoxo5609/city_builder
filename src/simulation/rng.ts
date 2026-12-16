/**
 * Spec 07 §4: Single deterministic seedable PRNG (Mulberry32) for Sim layer.
 * Never use Math.random() inside Sim.
 */
export class SeededRng {
  private state: number;

  constructor(seed: number) {
    this.state = (seed >>> 0) || 1;
  }

  getState(): number {
    return this.state >>> 0;
  }

  setState(seedState: number): void {
    this.state = (seedState >>> 0) || 1;
  }

  next(): number {
    let a = (this.state | 0);
    a = (a + 0x6d2b79f5) | 0;
    this.state = a >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  nextInt(maxExclusive: number): number {
    if (maxExclusive <= 1) return 0;
    return Math.floor(this.next() * maxExclusive);
  }
}
