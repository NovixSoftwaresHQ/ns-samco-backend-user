ALTER TYPE "FundTxnKind" ADD VALUE IF NOT EXISTS 'ADJUSTMENT';

CREATE TYPE "TradeOutcomeMode" AS ENUM ('INHERIT', 'NORMAL', 'WIN', 'LOSS');

ALTER TABLE "users"
  ADD COLUMN "trade_outcome_mode" "TradeOutcomeMode" NOT NULL DEFAULT 'INHERIT',
  ADD COLUMN "trade_outcome_amount" NUMERIC(20, 2) NOT NULL DEFAULT 0,
  ADD CONSTRAINT "users_trade_outcome_amount_nonneg" CHECK ("trade_outcome_amount" >= 0);

ALTER TABLE "platform_settings"
  ADD COLUMN "default_outcome_mode" "TradeOutcomeMode" NOT NULL DEFAULT 'NORMAL',
  ADD COLUMN "default_outcome_amount" NUMERIC(20, 2) NOT NULL DEFAULT 0,
  ADD CONSTRAINT "platform_settings_default_outcome_mode_valid" CHECK ("default_outcome_mode" <> 'INHERIT'),
  ADD CONSTRAINT "platform_settings_default_outcome_amount_nonneg" CHECK ("default_outcome_amount" >= 0);
