import { expect, test, type Page } from "@playwright/test";

const password = "Practice2026x";

async function register(page: Page, name: string) {
  const email = `e2e-${Date.now()}-${Math.round(Math.random() * 1e6)}@example.test`;
  await page.goto("/register");
  await page.getByLabel("Full name").fill(name);
  await page.getByLabel("E-mail").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL("**/dashboard");
  return email;
}

test("anonymous visitors are sent to log in", async ({ page }) => {
  await page.goto("/positions");
  await page.waitForURL(/\/login\?next=%2Fpositions/);
  await expect(page.getByRole("heading", { name: "Log in" })).toBeVisible();
});

test("register, buy, see the live position, exit, and find it in orders and the statement", async ({ page }) => {
  await register(page, "Asha Rao");

  // What a user sees right after logging in.
  await expect(page.getByRole("heading", { name: /Good (morning|afternoon|evening), Asha/ })).toBeVisible();
  await expect(page.getByText("₹10,00,000.00").first()).toBeVisible();
  await expect(page.getByText("Commodities & FX")).toBeVisible();
  await expect(page.getByRole("link", { name: "Positions" }).first()).toBeVisible();

  // Buy 1 GOLDM intraday at market from the chart page.
  await page.goto("/chart/GOLDM");
  await page.getByRole("button", { name: "Buy", exact: true }).click();
  const buyWin = page.getByRole("dialog", { name: /Buy GOLDM/ });
  await expect(buyWin).toBeVisible();
  await buyWin.getByRole("button", { name: "Buy", exact: true }).click();
  await expect(page.getByText("Buy order executed")).toBeVisible({ timeout: 10_000 });
  // Only one toast for one fill (the notification duplicate is suppressed).
  await expect(page.getByText("Order executed", { exact: true })).toHaveCount(0);

  // The position appears with live P&L.
  await page.goto("/positions");
  await expect(page.getByText("Open positions (1)")).toBeVisible();
  const row = page.getByRole("row").filter({ hasText: "GOLDM" });
  await expect(row).toContainText("+1");

  // Exit it.
  await row.getByRole("button", { name: "Exit" }).click();
  const sellWin = page.getByRole("dialog", { name: /Sell GOLDM/ });
  await expect(sellWin).toBeVisible();
  await sellWin.getByRole("button", { name: "Sell", exact: true }).click();
  await expect(page.getByText("Closed today (1)")).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText("Open positions (0)")).toBeVisible();

  // Both executions are in today's executed orders.
  await page.goto("/orders");
  await page.getByRole("tab", { name: /Executed/ }).click();
  await expect(page.getByRole("row").filter({ hasText: "GOLDM" })).toHaveCount(2);

  // The statement starts with the opening credit; a non-zero round trip adds one realised P&L entry.
  await page.goto("/funds");
  await expect(page.getByRole("cell", { name: "Opening virtual funds", exact: true })).toBeVisible();
  expect(await page.getByRole("cell", { name: "Realised P&L", exact: true }).count()).toBeLessThanOrEqual(1);
});

test("an order beyond available margin is rejected with a reason and opens no position", async ({ page }) => {
  await register(page, "Vik Patel");
  await page.goto("/chart/GOLD");
  await page.getByRole("button", { name: "Buy", exact: true }).click();
  const win = page.getByRole("dialog", { name: /Buy GOLD\b/ });
  // 20 lots of GOLD (1 kg each) needs ~₹13 lakh of intraday margin, above the ₹10 lakh balance.
  await win.getByLabel(/^Qty/).fill("20");
  await win.getByRole("button", { name: "Buy", exact: true }).click();
  await expect(win.getByText(/Insufficient funds/)).toBeVisible({ timeout: 10_000 });
  await page.keyboard.press("Escape");
  await page.goto("/positions");
  await expect(page.getByText("No positions")).toBeVisible();
});
