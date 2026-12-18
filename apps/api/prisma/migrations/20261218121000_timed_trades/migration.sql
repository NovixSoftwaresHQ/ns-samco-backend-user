-- CreateEnum
CREATE TYPE "TimedTradeStatus" AS ENUM ('ACTIVE', 'WON', 'LOST', 'CANCELLED');

-- CreateTable
CREATE TABLE "timed_trades" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "instrument_id" UUID NOT NULL,
    "side" "OrderSide" NOT NULL,
    "stake" DECIMAL(20,2) NOT NULL,
    "payout_bps" INTEGER NOT NULL DEFAULT 8500,
    "duration_sec" INTEGER NOT NULL,
    "entry_price" DECIMAL(24,8) NOT NULL,
    "exit_price" DECIMAL(24,8),
    "pnl" DECIMAL(20,2) NOT NULL DEFAULT 0,
    "forced_outcome" "TradeOutcomeMode",
    "status" "TimedTradeStatus" NOT NULL DEFAULT 'ACTIVE',
    "opened_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "settled_at" TIMESTAMPTZ(3),

    CONSTRAINT "timed_trades_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "timed_trades_status_expires_at_idx" ON "timed_trades"("status", "expires_at");

-- CreateIndex
CREATE INDEX "timed_trades_user_id_opened_at_idx" ON "timed_trades"("user_id", "opened_at" DESC);

-- AddForeignKey
ALTER TABLE "timed_trades" ADD CONSTRAINT "timed_trades_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "timed_trades" ADD CONSTRAINT "timed_trades_instrument_id_fkey" FOREIGN KEY ("instrument_id") REFERENCES "instruments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Check constraints for integrity
ALTER TABLE "timed_trades" ADD CONSTRAINT "timed_trades_stake_positive" CHECK ("stake" > 0);
ALTER TABLE "timed_trades" ADD CONSTRAINT "timed_trades_duration_positive" CHECK ("duration_sec" > 0);
