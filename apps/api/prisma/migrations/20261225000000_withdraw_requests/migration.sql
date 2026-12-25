CREATE TYPE "WithdrawRequestStatus" AS ENUM ('PENDING', 'PROCESSED', 'REJECTED');

CREATE TABLE "withdraw_requests" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "amount" DECIMAL(20,2) NOT NULL,
    "account_holder_name" TEXT NOT NULL,
    "bank_name" TEXT NOT NULL,
    "account_number" TEXT NOT NULL,
    "ifsc_code" TEXT NOT NULL,
    "status" "WithdrawRequestStatus" NOT NULL DEFAULT 'PENDING',
    "note" TEXT,
    "processed_by" UUID,
    "processed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "withdraw_requests_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "withdraw_requests_status_created_at_idx" ON "withdraw_requests"("status", "created_at" DESC);
CREATE INDEX "withdraw_requests_user_id_created_at_idx" ON "withdraw_requests"("user_id", "created_at" DESC);

ALTER TABLE "withdraw_requests" ADD CONSTRAINT "withdraw_requests_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
