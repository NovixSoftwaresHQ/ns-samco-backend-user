import { defineConfig, devices } from "@playwright/test";

/**
 * End-to-end journey against a running stack (API on :4000, web on :3000).
 * Start both first with `npm run dev` from the repository root, or set E2E_BASE_URL.
 * Uses the locally installed Google Chrome; run `npx playwright install chromium`
 * and remove `channel` to use the bundled browser instead.
 */
export default defineConfig({
  testDir: "./e2e",
  timeout: 60_000,
  fullyParallel: false,
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3000",
    trace: "retain-on-failure",
    locale: "en-IN",
    timezoneId: "Asia/Kolkata",
  },
  projects: [{ name: "desktop-chrome", use: { ...devices["Desktop Chrome"], channel: "chrome", viewport: { width: 1440, height: 900 } } }],
});
