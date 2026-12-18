-- AlterEnum
ALTER TYPE "ProductType" ADD VALUE 'MTF';

-- CreateEnum
CREATE TYPE "GttStatus" AS ENUM ('ACTIVE', 'TRIGGERED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "OptionStrategyStatus" AS ENUM ('OPEN', 'CLOSED');

-- AlterTable users
ALTER TABLE "users"
  ADD COLUMN "blocked_segments" "Segment"[] NOT NULL DEFAULT ARRAY[]::"Segment"[],
  ADD COLUMN "pnl_guard_enabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "pnl_guard_profit" DECIMAL(20,2),
  ADD COLUMN "pnl_guard_loss" DECIMAL(20,2);

-- CreateTable gtt_orders
CREATE TABLE "gtt_orders" (
  "id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "instrument_id" UUID NOT NULL,
  "side" "OrderSide" NOT NULL,
  "product" "ProductType" NOT NULL,
  "quantity" INTEGER NOT NULL,
  "trigger_price" DECIMAL(24,8) NOT NULL,
  "target_price" DECIMAL(24,8),
  "stop_loss_price" DECIMAL(24,8),
  "trailing_sl_step" DECIMAL(24,8),
  "oto_limit_price" DECIMAL(24,8),
  "best_seen_price" DECIMAL(24,8),
  "status" "GttStatus" NOT NULL DEFAULT 'ACTIVE',
  "triggered_reason" TEXT,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "triggered_at" TIMESTAMPTZ(3),
  CONSTRAINT "gtt_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable option_strategies
CREATE TABLE "option_strategies" (
  "id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "instrument_id" UUID NOT NULL,
  "underlying_symbol" TEXT NOT NULL,
  "strategy_name" TEXT NOT NULL,
  "outlook" TEXT NOT NULL,
  "risk_level" TEXT NOT NULL,
  "lots" INTEGER NOT NULL DEFAULT 1,
  "entry_spot" DECIMAL(24,8) NOT NULL,
  "exit_spot" DECIMAL(24,8),
  "margin_required" DECIMAL(20,2) NOT NULL,
  "max_profit" DECIMAL(20,2) NOT NULL,
  "max_loss" DECIMAL(20,2) NOT NULL,
  "legs_json" JSONB NOT NULL,
  "pnl" DECIMAL(20,2) NOT NULL DEFAULT 0,
  "status" "OptionStrategyStatus" NOT NULL DEFAULT 'OPEN',
  "opened_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "closed_at" TIMESTAMPTZ(3),
  CONSTRAINT "option_strategies_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "gtt_orders_status_instrument_id_idx" ON "gtt_orders"("status", "instrument_id");
CREATE INDEX "gtt_orders_user_id_created_at_idx" ON "gtt_orders"("user_id", "created_at" DESC);
CREATE INDEX "option_strategies_user_id_opened_at_idx" ON "option_strategies"("user_id", "opened_at" DESC);
CREATE INDEX "option_strategies_status_idx" ON "option_strategies"("status");

-- AddForeignKey
ALTER TABLE "gtt_orders" ADD CONSTRAINT "gtt_orders_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "gtt_orders" ADD CONSTRAINT "gtt_orders_instrument_id_fkey" FOREIGN KEY ("instrument_id") REFERENCES "instruments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "option_strategies" ADD CONSTRAINT "option_strategies_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "option_strategies" ADD CONSTRAINT "option_strategies_instrument_id_fkey" FOREIGN KEY ("instrument_id") REFERENCES "instruments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
