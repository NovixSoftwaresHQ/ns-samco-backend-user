import Decimal from "decimal.js";

/** Decimal type used for every money and price calculation (never binary floats). */
export const D = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_UP });
export type Dec = InstanceType<typeof D>;

export type DecimalLike = Dec | string | number | { toString(): string };

export function dec(value: DecimalLike): Dec {
  return new D(typeof value === "number" || typeof value === "string" ? value : value.toString());
}

/** Rounds a money amount to 2 dp, half-up (documented rounding policy for P&L). */
export function money(value: DecimalLike): Dec {
  return dec(value).toDecimalPlaces(2, D.ROUND_HALF_UP);
}

/** Margin requirements are rounded up to the next paisa so a requirement is never understated. */
export function marginRound(value: DecimalLike): Dec {
  return dec(value).toDecimalPlaces(2, D.ROUND_UP);
}

export function priceRound(value: DecimalLike): Dec {
  return dec(value).toDecimalPlaces(8, D.ROUND_HALF_UP);
}

export function roundToTick(price: DecimalLike, tick: DecimalLike): Dec {
  const t = dec(tick);
  return dec(price).div(t).toDecimalPlaces(0, D.ROUND_HALF_UP).mul(t);
}

export function isTickAligned(price: DecimalLike, tick: DecimalLike): boolean {
  return dec(price).mod(dec(tick)).isZero();
}

/** Serialises a decimal as a plain string (no exponent notation). */
export function s(value: DecimalLike | null | undefined, dp?: number): string | null {
  if (value === null || value === undefined) return null;
  const d = dec(value);
  return dp === undefined ? d.toFixed() : d.toFixed(dp);
}

export const ZERO = new D(0);
