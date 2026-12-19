-- ============================================================
-- 061_dealer_order_pipeline
--
-- Turns the generic sales pipeline into an OMC dealer-order pipeline:
--
--   1. pipeline_stages.stage_key — a stable identity for the eight
--      dealer-order stages, so rules survive a rename or translation.
--   2. Order columns on `deals`, with value = litres × rate.
--   3. Dealer columns on `contacts` (credit limit, balance, hold, …).
--   4. deal_stage_history — a timestamp for every stage change.
--   5. Rules, enforced here rather than in the UI because a deal can
--      be written from the board, the form, or an automation:
--        * nothing passes "Credit and payment check" unapproved
--        * only admins approve credit or change a dealer's credit
--        * a dealer on hold cannot have an order confirmed
--        * the rate is locked once the order is confirmed
--        * a lost deal needs a reason
--   6. Converts pipelines still on the five untouched default stages.
--      Customised pipelines are left alone.
--
-- Rules apply only to pipelines that contain a `credit_check` stage.
-- Guard functions raise short codes (`credit_approval_required`, …)
-- which src/lib/pipelines/dealer-orders.ts maps to readable messages.
--
-- Idempotent — safe to re-run.
-- ============================================================

-- ---- 1. Stage identity ----

ALTER TABLE pipeline_stages ADD COLUMN IF NOT EXISTS stage_key TEXT;

ALTER TABLE pipeline_stages DROP CONSTRAINT IF EXISTS pipeline_stages_stage_key_check;
ALTER TABLE pipeline_stages ADD CONSTRAINT pipeline_stages_stage_key_check
  CHECK (stage_key IN (
    'inquiry', 'quoted', 'order_confirmed', 'credit_check',
    'dispatch_scheduled', 'dispatched', 'delivered', 'invoiced_paid'
  ));

CREATE UNIQUE INDEX IF NOT EXISTS idx_pipeline_stages_key
  ON pipeline_stages(pipeline_id, stage_key) WHERE stage_key IS NOT NULL;

-- ---- 2. Order columns. `expected_close_date` holds the requested
--         delivery date; `assigned_to` the staff member. ----

ALTER TABLE deals
  ADD COLUMN IF NOT EXISTS product TEXT,
  ADD COLUMN IF NOT EXISTS litres NUMERIC(12,2),
  ADD COLUMN IF NOT EXISTS rate_per_litre NUMERIC(12,4),
  ADD COLUMN IF NOT EXISTS depot TEXT,
  ADD COLUMN IF NOT EXISTS payment_mode TEXT,
  ADD COLUMN IF NOT EXISTS source TEXT,
  ADD COLUMN IF NOT EXISTS source_message TEXT,
  ADD COLUMN IF NOT EXISTS vehicle_number TEXT,
  ADD COLUMN IF NOT EXISTS driver_name TEXT,
  ADD COLUMN IF NOT EXISTS challan_number TEXT,
  ADD COLUMN IF NOT EXISTS litres_loaded NUMERIC(12,2),
  ADD COLUMN IF NOT EXISTS litres_delivered NUMERIC(12,2),
  ADD COLUMN IF NOT EXISTS lost_reason TEXT,
  ADD COLUMN IF NOT EXISTS credit_approved_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS credit_approved_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS credit_note TEXT;

-- Received minus loaded. Derived, so the order itself is never edited.
ALTER TABLE deals
  ADD COLUMN IF NOT EXISTS litres_variance NUMERIC(12,2)
  GENERATED ALWAYS AS (litres_delivered - litres_loaded) STORED;

ALTER TABLE deals DROP CONSTRAINT IF EXISTS deals_order_amounts_check;
ALTER TABLE deals ADD CONSTRAINT deals_order_amounts_check CHECK (
  (litres IS NULL OR litres > 0)
  AND (rate_per_litre IS NULL OR rate_per_litre > 0)
  AND (litres_loaded IS NULL OR litres_loaded >= 0)
  AND (litres_delivered IS NULL OR litres_delivered >= 0)
);
ALTER TABLE deals DROP CONSTRAINT IF EXISTS deals_payment_mode_check;
ALTER TABLE deals ADD CONSTRAINT deals_payment_mode_check
  CHECK (payment_mode IN ('cash', 'bank_transfer', 'cheque', 'credit'));
ALTER TABLE deals DROP CONSTRAINT IF EXISTS deals_source_check;
ALTER TABLE deals ADD CONSTRAINT deals_source_check
  CHECK (source IN ('whatsapp', 'phone', 'visit'));
ALTER TABLE deals DROP CONSTRAINT IF EXISTS deals_lost_reason_check;
ALTER TABLE deals ADD CONSTRAINT deals_lost_reason_check
  CHECK (lost_reason IN (
    'rate_too_high', 'credit_hold', 'bought_elsewhere',
    'short_supply', 'dealer_cancelled', 'other'
  ));

-- ---- 3. Dealer columns ----

ALTER TABLE contacts
  ADD COLUMN IF NOT EXISTS city TEXT,
  ADD COLUMN IF NOT EXISTS credit_limit NUMERIC(14,2),
  ADD COLUMN IF NOT EXISTS outstanding_balance NUMERIC(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS payment_terms TEXT,
  ADD COLUMN IF NOT EXISTS assigned_depot TEXT,
  ADD COLUMN IF NOT EXISTS dealer_status TEXT NOT NULL DEFAULT 'active';

ALTER TABLE contacts DROP CONSTRAINT IF EXISTS contacts_credit_limit_check;
ALTER TABLE contacts ADD CONSTRAINT contacts_credit_limit_check
  CHECK (credit_limit IS NULL OR credit_limit >= 0);
ALTER TABLE contacts DROP CONSTRAINT IF EXISTS contacts_dealer_status_check;
ALTER TABLE contacts ADD CONSTRAINT contacts_dealer_status_check
  CHECK (dealer_status IN ('active', 'on_hold'));

-- ---- 4. Stage history ----

CREATE TABLE IF NOT EXISTS deal_stage_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  deal_id UUID NOT NULL REFERENCES deals(id) ON DELETE CASCADE,
  from_stage_id UUID REFERENCES pipeline_stages(id) ON DELETE SET NULL,
  to_stage_id UUID REFERENCES pipeline_stages(id) ON DELETE SET NULL,
  -- Kept as text too, so history still reads if a stage is deleted.
  to_stage_name TEXT NOT NULL,
  changed_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_deal_stage_history_deal
  ON deal_stage_history(deal_id, changed_at);

-- Read-only for members: rows are written by the trigger alone.
ALTER TABLE deal_stage_history ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS deal_stage_history_select ON deal_stage_history;
CREATE POLICY deal_stage_history_select ON deal_stage_history
  FOR SELECT USING (EXISTS (
    SELECT 1 FROM deals d
    WHERE d.id = deal_stage_history.deal_id AND is_account_member(d.account_id)
  ));

-- ---- 5. Convert untouched default pipelines. Runs before the guards
--         exist, so already-won deals are grandfathered in. ----

DROP TRIGGER IF EXISTS deals_dealer_guard ON deals;
DROP TRIGGER IF EXISTS deals_record_stage ON deals;

DO $$
DECLARE
  p RECORD;
  s UUID[];
  n TEXT[];
BEGIN
  FOR p IN
    SELECT ps.pipeline_id,
           array_agg(ps.id ORDER BY ps.position) AS ids,
           array_agg(ps.name ORDER BY ps.position) AS names
    FROM pipeline_stages ps
    GROUP BY ps.pipeline_id
    HAVING count(*) = 5 AND bool_and(ps.stage_key IS NULL)
  LOOP
    n := CASE p.names
      WHEN ARRAY['New Lead','Qualified','Proposal Sent','Negotiation','Won'] THEN
        ARRAY['Inquiry','Quoted','Order confirmed','Credit and payment check',
              'Dispatch scheduled','Dispatched','Delivered','Invoiced and paid']
      WHEN ARRAY['Nuevo lead','Calificado','Propuesta enviada','Negociación','Ganado'] THEN
        ARRAY['Consulta','Cotizado','Pedido confirmado','Revisión de crédito y pago',
              'Despacho programado','Despachado','Entregado','Facturado y pagado']
      WHEN ARRAY['Novo lead','Qualificado','Proposta enviada','Negociação','Ganho'] THEN
        ARRAY['Consulta','Cotado','Pedido confirmado','Análise de crédito e pagamento',
              'Despacho agendado','Despachado','Entregue','Faturado e pago']
      WHEN ARRAY['신규 리드','검증됨','제안서 발송','협상','성사'] THEN
        ARRAY['문의','견적 발송','주문 확정','신용 및 결제 확인',
              '출하 예정','출하됨','배송 완료','청구 및 결제 완료']
      ELSE NULL
    END;
    CONTINUE WHEN n IS NULL;
    s := p.ids;

    -- Old stage → new: lead + qualified → Inquiry, proposal +
    -- negotiation → Quoted, won → Invoiced and paid. Three rows are
    -- reused so ids stored elsewhere (automations) keep working.
    UPDATE deals SET stage_id = s[1] WHERE stage_id = s[2];
    UPDATE deals SET stage_id = s[3] WHERE stage_id = s[4];
    UPDATE deals SET status = 'won' WHERE stage_id = s[5] AND status = 'open';
    UPDATE automation_steps
      SET step_config = jsonb_set(step_config, '{stage_id}', to_jsonb(s[1]::text))
      WHERE step_config->>'stage_id' = s[2]::text;
    UPDATE automation_steps
      SET step_config = jsonb_set(step_config, '{stage_id}', to_jsonb(s[3]::text))
      WHERE step_config->>'stage_id' = s[4]::text;
    DELETE FROM pipeline_stages WHERE id IN (s[2], s[4]);

    UPDATE pipeline_stages SET name = n[1], stage_key = 'inquiry', position = 0, color = '#3b82f6' WHERE id = s[1];
    UPDATE pipeline_stages SET name = n[2], stage_key = 'quoted', position = 1, color = '#eab308' WHERE id = s[3];
    UPDATE pipeline_stages SET name = n[8], stage_key = 'invoiced_paid', position = 7, color = '#22c55e' WHERE id = s[5];
    INSERT INTO pipeline_stages (pipeline_id, name, stage_key, position, color) VALUES
      (p.pipeline_id, n[3], 'order_confirmed', 2, '#f97316'),
      (p.pipeline_id, n[4], 'credit_check', 3, '#ef4444'),
      (p.pipeline_id, n[5], 'dispatch_scheduled', 4, '#8b5cf6'),
      (p.pipeline_id, n[6], 'dispatched', 5, '#06b6d4'),
      (p.pipeline_id, n[7], 'delivered', 6, '#14b8a6');
  END LOOP;
END
$$;

-- ---- 6. Deal rules ----

CREATE OR REPLACE FUNCTION public.guard_dealer_order()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_is_update BOOLEAN := TG_OP = 'UPDATE';
  v_is_admin BOOLEAN;
  v_just_approved BOOLEAN := FALSE;
  v_moved BOOLEAN;
  v_gate INTEGER;
  v_confirm INTEGER;
  v_paid UUID;
  v_delivered UUID;
  v_new INTEGER;
  v_old INTEGER;
  v_limit NUMERIC;
  v_balance NUMERIC;
  v_dealer_status TEXT;
BEGIN
  IF NEW.litres IS NOT NULL AND NEW.rate_per_litre IS NOT NULL THEN
    NEW.value := round(NEW.litres * NEW.rate_per_litre, 2);
  END IF;

  SELECT credit_limit, outstanding_balance, dealer_status
    INTO v_limit, v_balance, v_dealer_status
    FROM contacts WHERE id = NEW.contact_id;

  -- Credit approval. Handled for every pipeline, so a deal cannot pick
  -- up a forged approval elsewhere and then be moved into this one.
  IF NOT v_is_update THEN
    NEW.credit_approved_at := NULL;
    NEW.credit_approved_by := NULL;
    NEW.credit_note := NULL;
  ELSIF NEW.credit_approved_at IS DISTINCT FROM OLD.credit_approved_at THEN
    v_is_admin := is_account_member(NEW.account_id, 'admin');
    IF NOT v_is_admin THEN
      RAISE EXCEPTION 'credit_approver_only';
    END IF;
    IF NEW.credit_approved_at IS NULL THEN
      NEW.credit_approved_by := NULL;
    ELSE
      IF NEW.contact_id IS NULL OR COALESCE(NEW.value, 0) <= 0 THEN
        RAISE EXCEPTION 'credit_needs_value';
      END IF;
      -- Over the limit (or no limit on file) needs a written reason.
      IF COALESCE(NEW.payment_mode, 'credit') = 'credit'
         AND (v_limit IS NULL OR NEW.value > v_limit - COALESCE(v_balance, 0))
         AND COALESCE(btrim(NEW.credit_note), '') = '' THEN
        RAISE EXCEPTION 'credit_note_required';
      END IF;
      NEW.credit_approved_at := now();
      NEW.credit_approved_by := auth.uid();
      v_just_approved := TRUE;
    END IF;
  ELSE
    NEW.credit_approved_by := CASE
      WHEN OLD.credit_approved_by IS NOT NULL AND NEW.credit_approved_by IS NULL
        THEN NULL -- approver's login was deleted (FK SET NULL)
      ELSE OLD.credit_approved_by END;
    NEW.credit_note := OLD.credit_note;
    -- A bigger order, another dealer or another way of paying is not
    -- what was approved. (contact_id → NULL is the dealer being deleted.)
    IF NEW.credit_approved_at IS NOT NULL AND (
         NEW.value > OLD.value
         OR NEW.payment_mode IS DISTINCT FROM OLD.payment_mode
         OR (NEW.contact_id IS NOT NULL AND NEW.contact_id IS DISTINCT FROM OLD.contact_id)
       ) THEN
      NEW.credit_approved_at := NULL;
      NEW.credit_approved_by := NULL;
      NEW.credit_note := NULL;
    END IF;
  END IF;

  IF NEW.status IS DISTINCT FROM 'lost' THEN
    NEW.lost_reason := NULL;
  END IF;

  SELECT max(position) FILTER (WHERE stage_key = 'credit_check'),
         max(position) FILTER (WHERE stage_key = 'order_confirmed'),
         (array_agg(id) FILTER (WHERE stage_key = 'invoiced_paid'))[1],
         (array_agg(id) FILTER (WHERE stage_key = 'delivered'))[1]
    INTO v_gate, v_confirm, v_paid, v_delivered
    FROM pipeline_stages WHERE pipeline_id = NEW.pipeline_id;

  IF v_gate IS NULL THEN
    RETURN NEW; -- not a dealer-order pipeline
  END IF;

  IF NEW.status = 'lost' AND NEW.lost_reason IS NULL
     AND (NOT v_is_update OR OLD.status IS DISTINCT FROM 'lost') THEN
    RAISE EXCEPTION 'lost_reason_required';
  END IF;

  -- "Invoiced and paid" and Closed won are the same fact.
  IF NOT v_is_update OR NEW.stage_id IS DISTINCT FROM OLD.stage_id THEN
    IF NEW.stage_id = v_paid AND NEW.status = 'open' THEN
      NEW.status := 'won';
      NEW.closed_at := now();
    ELSIF v_is_update AND OLD.stage_id = v_paid AND NEW.status = 'won' THEN
      NEW.status := 'open';
      NEW.closed_at := NULL;
    END IF;
  END IF;
  IF NEW.status = 'won' AND v_paid IS NOT NULL
     AND (NOT v_is_update OR OLD.status IS DISTINCT FROM 'won') THEN
    NEW.stage_id := v_paid;
  ELSIF v_is_update AND OLD.status = 'won' AND NEW.status = 'open'
     AND NEW.stage_id = v_paid AND v_delivered IS NOT NULL THEN
    NEW.stage_id := v_delivered;
  END IF;

  SELECT position INTO v_new FROM pipeline_stages
    WHERE id = NEW.stage_id AND pipeline_id = NEW.pipeline_id;
  IF v_new IS NULL THEN
    RAISE EXCEPTION 'stage_not_in_pipeline';
  END IF;
  IF v_is_update THEN
    SELECT position INTO v_old FROM pipeline_stages
      WHERE id = OLD.stage_id AND pipeline_id = NEW.pipeline_id;
  END IF;
  v_moved := NOT v_is_update OR NEW.stage_id IS DISTINCT FROM OLD.stage_id;

  -- Sent back before the check: it has to be checked again.
  IF v_moved AND v_new < v_gate AND NOT v_just_approved THEN
    NEW.credit_approved_at := NULL;
    NEW.credit_approved_by := NULL;
    NEW.credit_note := NULL;
  END IF;

  IF v_dealer_status = 'on_hold' AND v_new >= v_confirm
     AND (v_old IS NULL OR v_old < v_confirm
          OR NEW.contact_id IS DISTINCT FROM OLD.contact_id) THEN
    RAISE EXCEPTION 'dealer_on_hold';
  END IF;

  IF v_is_update AND v_old >= v_confirm AND v_new >= v_confirm
     AND OLD.rate_per_litre IS NOT NULL
     AND NEW.rate_per_litre IS DISTINCT FROM OLD.rate_per_litre THEN
    RAISE EXCEPTION 'rate_locked';
  END IF;

  IF v_new > v_gate AND NEW.credit_approved_at IS NULL
     AND (v_moved OR OLD.credit_approved_at IS NOT NULL) THEN
    RAISE EXCEPTION 'credit_approval_required';
  END IF;

  RETURN NEW;
END;
$$;

-- Fires on every update, not UPDATE OF: it derives several columns.
CREATE TRIGGER deals_dealer_guard
  BEFORE INSERT OR UPDATE ON deals
  FOR EACH ROW EXECUTE FUNCTION public.guard_dealer_order();

CREATE OR REPLACE FUNCTION public.record_deal_stage()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.stage_id IS NOT DISTINCT FROM OLD.stage_id THEN
      RETURN NULL;
    END IF;
  END IF;
  INSERT INTO deal_stage_history
    (deal_id, from_stage_id, to_stage_id, to_stage_name, changed_by)
  SELECT NEW.id,
         CASE WHEN TG_OP = 'UPDATE' THEN OLD.stage_id END,
         ps.id, ps.name, auth.uid()
  FROM pipeline_stages ps WHERE ps.id = NEW.stage_id;
  RETURN NULL;
END;
$$;

CREATE TRIGGER deals_record_stage
  AFTER INSERT OR UPDATE ON deals
  FOR EACH ROW EXECUTE FUNCTION public.record_deal_stage();

-- ---- 7. Only admins set a dealer's credit. Otherwise the person
--         blocked by the gate could simply raise the limit. Server-side
--         writes (no signed-in user) are trusted. ----

CREATE OR REPLACE FUNCTION public.guard_dealer_credit()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL OR is_account_member(NEW.account_id, 'admin') THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.credit_limit IS NOT NULL OR NEW.outstanding_balance <> 0
       OR NEW.dealer_status <> 'active' THEN
      RAISE EXCEPTION 'dealer_credit_admin_only';
    END IF;
  ELSIF NEW.credit_limit IS DISTINCT FROM OLD.credit_limit
     OR NEW.outstanding_balance IS DISTINCT FROM OLD.outstanding_balance
     OR NEW.dealer_status IS DISTINCT FROM OLD.dealer_status THEN
    RAISE EXCEPTION 'dealer_credit_admin_only';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS contacts_dealer_credit_guard ON contacts;
CREATE TRIGGER contacts_dealer_credit_guard
  BEFORE INSERT OR UPDATE ON contacts
  FOR EACH ROW EXECUTE FUNCTION public.guard_dealer_credit();

REVOKE ALL ON FUNCTION public.guard_dealer_order() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.record_deal_stage() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.guard_dealer_credit() FROM PUBLIC, anon, authenticated;
