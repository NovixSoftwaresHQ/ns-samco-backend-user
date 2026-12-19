-- Allow starting_capital = 0.00 and set default starting balance to ₹0.00.
ALTER TABLE "platform_settings" DROP CONSTRAINT IF EXISTS "platform_settings_capital";
ALTER TABLE "platform_settings"
  ADD CONSTRAINT "platform_settings_capital" CHECK ("starting_capital" >= 0 AND "starting_capital" <= 100000000);

UPDATE "platform_settings"
SET "starting_capital" = 0.00,
    "revision" = "revision" + 1
WHERE "id" = 1;
