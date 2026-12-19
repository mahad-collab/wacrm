-- ============================================================
-- 062_deals_currency_pkr
--
-- All deal values are in PKR. Deals created while the account was
-- still on the original USD default kept 'USD' and showed as "$0"
-- beside PKR totals.
--
-- This relabels the currency only; amounts are not converted.
--
-- Idempotent — safe to re-run.
-- ============================================================

UPDATE deals SET currency = 'PKR' WHERE currency IS DISTINCT FROM 'PKR';

ALTER TABLE deals ALTER COLUMN currency SET DEFAULT 'PKR';
ALTER TABLE accounts ALTER COLUMN default_currency SET DEFAULT 'PKR';
