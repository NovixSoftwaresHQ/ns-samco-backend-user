import { describe, expect, it } from "vitest";
import { dec } from "../src/lib/decimal.ts";
import { applyFill, computeFunds, incrementalQuantity, orderMargin, positionMargin } from "../src/trading/math.ts";

const flat = { netQuantity: 0, averagePrice: dec(0) };

describe("applyFill", () => {
  it("opens and averages a long position", () => {
    const a = applyFill(flat, "BUY", 10, "100", 1);
    expect(a.netQuantity).toBe(10);
    expect(a.averagePrice.toFixed()).toBe("100");
    const b = applyFill(a, "BUY", 30, "104", 1);
    expect(b.netQuantity).toBe(40);
    expect(b.averagePrice.toFixed()).toBe("103");
    expect(b.realizedPnl.toFixed(2)).toBe("0.00");
  });

  it("realises P&L on partial and full close with a contract multiplier", () => {
    const open = applyFill(flat, "BUY", 2, "130445", 10); // 2 lots GOLDM
    const partial = applyFill(open, "SELL", 1, "130459", 10);
    expect(partial.netQuantity).toBe(1);
    expect(partial.averagePrice.toFixed()).toBe("130445");
    expect(partial.realizedPnl.toFixed(2)).toBe("140.00");
    const closed = applyFill(partial, "SELL", 1, "130400", 10);
    expect(closed.netQuantity).toBe(0);
    expect(closed.averagePrice.toFixed()).toBe("0");
    expect(closed.realizedPnl.toFixed(2)).toBe("-450.00");
  });

  it("handles shorts and flips", () => {
    const short = applyFill(flat, "SELL", 5, "90.2500", 1000); // USDINR
    expect(short.netQuantity).toBe(-5);
    const flipped = applyFill(short, "BUY", 8, "90.2000", 1000);
    // closes 5 short at +0.05 * 1000 * 5 = +250, then opens 3 long at the fill price
    expect(flipped.realizedPnl.toFixed(2)).toBe("250.00");
    expect(flipped.netQuantity).toBe(3);
    expect(flipped.averagePrice.toFixed()).toBe("90.2");
  });

  it("rounds realised P&L half-up to paise", () => {
    const open = applyFill(flat, "BUY", 3, "10.0025", 1);
    const close = applyFill(open, "SELL", 3, "10.0050", 1); // 0.0075 -> 0.01
    expect(close.realizedPnl.toFixed(2)).toBe("0.01");
  });

  it("rejects non-integer quantities", () => {
    expect(() => applyFill(flat, "BUY", 1.5, "10", 1)).toThrow();
  });
});

describe("margin", () => {
  it("only charges margin for quantity that increases exposure", () => {
    expect(incrementalQuantity(0, "BUY", 5)).toBe(5);
    expect(incrementalQuantity(10, "SELL", 4)).toBe(0); // reducing
    expect(incrementalQuantity(10, "SELL", 25)).toBe(5); // flip: 15 short opened, 10 long freed
    expect(incrementalQuantity(-3, "SELL", 2)).toBe(2);
  });

  it("computes position and order margin, rounding up to paise", () => {
    expect(positionMargin(2, "130445", "10", 500).toFixed(2)).toBe("130445.00");
    expect(orderMargin(1, "100.01", "1", 3333).toFixed(2)).toBe("33.34");
    expect(orderMargin(0, "100", "1", 10000).toFixed(2)).toBe("0.00");
  });

  it("counts unrealised losses but never unrealised profit as available", () => {
    const base = { cashBalance: "1000000", openingBalance: "1000000", pendingOrderMargin: "5000" };
    const losing = computeFunds({ ...base, positions: [{ netQuantity: 10, averagePrice: "100", multiplier: "1", bps: 10000, ltp: "90" }] });
    expect(losing.usedMargin.toFixed(2)).toBe("1000.00");
    expect(losing.unrealizedPnl.toFixed(2)).toBe("-100.00");
    expect(losing.availableMargin.toFixed(2)).toBe("993900.00");
    const winning = computeFunds({ ...base, positions: [{ netQuantity: 10, averagePrice: "100", multiplier: "1", bps: 10000, ltp: "110" }] });
    expect(winning.unrealizedPnl.toFixed(2)).toBe("100.00");
    expect(winning.availableMargin.toFixed(2)).toBe("994000.00");
  });
});
