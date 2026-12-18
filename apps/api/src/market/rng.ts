/** Small deterministic PRNG (mulberry32) so seeded history is reproducible. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashSeed(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Standard normal sample via Box–Muller. */
export function gaussian(rand: () => number): number {
  let u = 0;
  while (u === 0) u = rand();
  const v = rand();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

const SECONDS_PER_YEAR = 365 * 24 * 60 * 60;

/**
 * Price-path generator: geometric Brownian motion with mildly autocorrelated
 * shocks (short trends) and a slowly mean-reverting drift. Identical for every
 * user — this is a market-wide simulation, not a per-user series.
 */
export class PathGenerator {
  private prevShock = 0;
  private drift = 0;

  constructor(
    private readonly rand: () => number,
    private annualVol: number,
  ) {}

  /** Advances `price` by `seconds` and returns the new (unrounded) price. */
  step(price: number, seconds: number): number {
    const dt = seconds / SECONDS_PER_YEAR;
    const sigma = this.annualVol;
    const shock = 0.2 * this.prevShock + Math.sqrt(1 - 0.04) * gaussian(this.rand);
    this.prevShock = shock;
    // The drift state is an Ornstein–Uhlenbeck process with a ~20 minute time
    // constant and unit stationary deviation: it produces gentle intraday trends
    // of roughly half a 30-minute standard deviation.
    const decay = Math.exp(-seconds / 1200);
    this.drift = this.drift * decay + Math.sqrt(1 - decay * decay) * gaussian(this.rand);
    const mu = this.drift * sigma * 50;
    const next = price * Math.exp((mu - 0.5 * sigma * sigma) * dt + sigma * Math.sqrt(dt) * shock);
    return Number.isFinite(next) && next > 0 ? next : price;
  }

  set volatility(annualVol: number) {
    this.annualVol = annualVol;
  }
}
