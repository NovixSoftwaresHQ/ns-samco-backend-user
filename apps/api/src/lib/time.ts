/** India Standard Time helpers. All storage is UTC; IST is used only for trading-day boundaries and display. */
const IST_OFFSET_MS = 330 * 60 * 1000;

/** IST calendar day as YYYY-MM-DD. */
export function istDay(at: Date = new Date()): string {
  return new Date(at.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/** UTC instant of 00:00 IST on the IST day containing `at`. */
export function istDayStart(at: Date = new Date()): Date {
  const shifted = new Date(at.getTime() + IST_OFFSET_MS);
  shifted.setUTCHours(0, 0, 0, 0);
  return new Date(shifted.getTime() - IST_OFFSET_MS);
}

export function minuteStart(at: Date): Date {
  return new Date(Math.floor(at.getTime() / 60000) * 60000);
}
