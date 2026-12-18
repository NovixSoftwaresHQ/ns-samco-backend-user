-- Hand-written constraints that Prisma's schema language cannot express:
-- CHECK constraints, partial indexes, immutability triggers and a deferred
-- ledger-balance constraint trigger.

-- users -------------------------------------------------------------------
ALTER TABLE users
  ADD CONSTRAINT users_email_lowercase CHECK (email = lower(email)),
  ADD CONSTRAINT users_display_name_len CHECK (char_length(display_name) BETWEEN 1 AND 80);

-- auth_sessions -----------------------------------------------------------
CREATE INDEX auth_sessions_active_idx ON auth_sessions (user_id) WHERE revoked_at IS NULL;

-- instruments -------------------------------------------------------------
ALTER TABLE instruments
  ADD CONSTRAINT instruments_tick_positive CHECK (tick_size > 0),
  ADD CONSTRAINT instruments_multiplier_positive CHECK (multiplier > 0),
  ADD CONSTRAINT instruments_base_price_positive CHECK (base_price > 0),
  ADD CONSTRAINT instruments_volatility_range CHECK (volatility_bps BETWEEN 0 AND 20000),
  ADD CONSTRAINT instruments_margin_range CHECK (
    margin_intraday_bps BETWEEN 1 AND 10000
    AND margin_carry_bps BETWEEN 1 AND 10000
    AND margin_intraday_bps <= margin_carry_bps),
  ADD CONSTRAINT instruments_max_quantity CHECK (max_quantity > 0),
  ADD CONSTRAINT instruments_display_decimals CHECK (display_decimals BETWEEN 0 AND 8),
  ADD CONSTRAINT instruments_index_not_tradable CHECK (segment <> 'INDEX' OR tradable = false);

-- quotes ------------------------------------------------------------------
ALTER TABLE quotes
  ADD CONSTRAINT quotes_prices_positive CHECK (ltp > 0 AND open > 0 AND high > 0 AND low > 0 AND prev_close > 0),
  ADD CONSTRAINT quotes_range CHECK (low <= high AND low <= ltp AND ltp <= high),
  ADD CONSTRAINT quotes_sequence CHECK (sequence >= 0);

-- candles -----------------------------------------------------------------
ALTER TABLE candles
  ADD CONSTRAINT candles_resolution CHECK (resolution IN (60, 86400)),
  ADD CONSTRAINT candles_ohlc CHECK (
    open > 0 AND close > 0 AND low > 0
    AND low <= LEAST(open, close) AND high >= GREATEST(open, close)),
  ADD CONSTRAINT candles_tick_count CHECK (tick_count >= 0);

-- accounts / fund_transactions ---------------------------------------------
-- Virtual cash may go below zero after losses on leveraged or short positions
-- (shown as a debit balance); it is never edited directly, only via the ledger.
ALTER TABLE accounts
  ADD CONSTRAINT accounts_opening_balance CHECK (opening_balance >= 0);

ALTER TABLE fund_transactions
  ADD CONSTRAINT fund_transactions_amount_nonzero CHECK (amount <> 0),
  ADD CONSTRAINT fund_transactions_pnl_has_trade CHECK ((kind = 'REALIZED_PNL') = (trade_id IS NOT NULL)),
  ADD CONSTRAINT fund_transactions_note_len CHECK (char_length(note) BETWEEN 1 AND 300);

-- orders ------------------------------------------------------------------
ALTER TABLE orders
  ADD CONSTRAINT orders_quantity_positive CHECK (quantity > 0),
  ADD CONSTRAINT orders_filled_range CHECK (filled_quantity >= 0 AND filled_quantity <= quantity),
  ADD CONSTRAINT orders_price_positive CHECK (price IS NULL OR price > 0),
  ADD CONSTRAINT orders_trigger_positive CHECK (trigger_price IS NULL OR trigger_price > 0),
  ADD CONSTRAINT orders_price_by_type CHECK (
    (order_type IN ('LIMIT', 'SL') AND price IS NOT NULL)
    OR (order_type IN ('MARKET', 'SLM') AND price IS NULL)),
  ADD CONSTRAINT orders_trigger_by_type CHECK (
    (order_type IN ('SL', 'SLM') AND trigger_price IS NOT NULL)
    OR (order_type IN ('MARKET', 'LIMIT') AND trigger_price IS NULL)),
  ADD CONSTRAINT orders_complete_filled CHECK (
    status <> 'COMPLETE' OR (filled_quantity = quantity AND average_price IS NOT NULL AND completed_at IS NOT NULL)),
  ADD CONSTRAINT orders_blocked_margin CHECK (
    blocked_margin >= 0 AND (status IN ('OPEN', 'TRIGGER_PENDING') OR blocked_margin = 0)),
  ADD CONSTRAINT orders_client_order_id_len CHECK (client_order_id IS NULL OR char_length(client_order_id) BETWEEN 8 AND 64);

CREATE INDEX orders_pending_by_instrument_idx ON orders (instrument_id) WHERE status IN ('OPEN', 'TRIGGER_PENDING');
CREATE INDEX orders_pending_by_user_idx ON orders (user_id) WHERE status IN ('OPEN', 'TRIGGER_PENDING');

-- trades ------------------------------------------------------------------
ALTER TABLE trades
  ADD CONSTRAINT trades_quantity_positive CHECK (quantity > 0),
  ADD CONSTRAINT trades_price_positive CHECK (price > 0),
  ADD CONSTRAINT trades_value_positive CHECK (value > 0);

-- positions ---------------------------------------------------------------
ALTER TABLE positions
  ADD CONSTRAINT positions_cnc_long_only CHECK (product <> 'CNC' OR net_quantity >= 0),
  ADD CONSTRAINT positions_average_price CHECK (
    (net_quantity = 0 AND average_price = 0) OR (net_quantity <> 0 AND average_price > 0)),
  ADD CONSTRAINT positions_totals CHECK (
    buy_quantity >= 0 AND sell_quantity >= 0 AND buy_quantity - sell_quantity = net_quantity);

-- watchlists --------------------------------------------------------------
ALTER TABLE watchlists
  ADD CONSTRAINT watchlists_slot CHECK (slot BETWEEN 1 AND 5),
  ADD CONSTRAINT watchlists_name_len CHECK (char_length(name) BETWEEN 1 AND 24);

-- price_alerts ------------------------------------------------------------
ALTER TABLE price_alerts
  ADD CONSTRAINT price_alerts_target_positive CHECK (target_price > 0),
  ADD CONSTRAINT price_alerts_triggered CHECK (
    (status = 'TRIGGERED') = (triggered_at IS NOT NULL AND triggered_price IS NOT NULL));
CREATE INDEX price_alerts_active_idx ON price_alerts (instrument_id) WHERE status = 'ACTIVE';

-- notifications -----------------------------------------------------------
ALTER TABLE notifications
  ADD CONSTRAINT notifications_link_internal CHECK (
    link_path IS NULL OR (link_path LIKE '/%' AND link_path NOT LIKE '//%'));

-- platform_settings -------------------------------------------------------
ALTER TABLE platform_settings
  ADD CONSTRAINT platform_settings_singleton CHECK (id = 1),
  ADD CONSTRAINT platform_settings_capital CHECK (starting_capital > 0 AND starting_capital <= 100000000),
  ADD CONSTRAINT platform_settings_announcement_len CHECK (announcement IS NULL OR char_length(announcement) <= 280);

-- Immutable records ---------------------------------------------------------
CREATE OR REPLACE FUNCTION aurum_forbid_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% rows are immutable (% rejected)', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'check_violation';
END;
$$;

CREATE TRIGGER fund_transactions_immutable BEFORE UPDATE OR DELETE ON fund_transactions
  FOR EACH ROW EXECUTE FUNCTION aurum_forbid_mutation();
CREATE TRIGGER trades_immutable BEFORE UPDATE OR DELETE ON trades
  FOR EACH ROW EXECUTE FUNCTION aurum_forbid_mutation();
CREATE TRIGGER audit_events_immutable BEFORE UPDATE OR DELETE ON audit_events
  FOR EACH ROW EXECUTE FUNCTION aurum_forbid_mutation();

-- Ledger invariant: cached cash_balance equals the sum of the user's ledger
-- entries, checked at commit time (deferred) so a transaction can post the
-- entry and update the cache in any order.
CREATE OR REPLACE FUNCTION aurum_check_account_balance() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  cached numeric;
  total numeric;
BEGIN
  SELECT cash_balance INTO cached FROM accounts WHERE user_id = NEW.user_id;
  SELECT COALESCE(sum(amount), 0) INTO total FROM fund_transactions WHERE user_id = NEW.user_id;
  IF cached IS DISTINCT FROM total THEN
    RAISE EXCEPTION 'account % cash_balance % does not match ledger total %', NEW.user_id, cached, total
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER accounts_balance_matches_ledger
  AFTER INSERT OR UPDATE ON accounts
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION aurum_check_account_balance();

CREATE CONSTRAINT TRIGGER fund_transactions_balance_matches_ledger
  AFTER INSERT ON fund_transactions
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION aurum_check_account_balance();
