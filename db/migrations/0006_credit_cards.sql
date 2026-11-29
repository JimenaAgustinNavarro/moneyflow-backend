-- ============================================================================
-- Migración: 0006_credit_cards.sql
-- Tarjeta:   MF-025
-- Objetivo:  Crear la tabla public.credit_cards con constraints de precisión
--            monetaria, días de ciclo de facturación, índices parciales y
--            trigger updated_at para el módulo de Tarjetas de Crédito.
-- ============================================================================

BEGIN;

-- 1. Tabla public.credit_cards
CREATE TABLE IF NOT EXISTS public.credit_cards (
  id               UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          UUID          NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  name             VARCHAR(100)  NOT NULL,
  issuer           VARCHAR(80)   NULL,
  last_four        VARCHAR(4)    NULL,
  currency         public.currency_code NOT NULL,
  credit_limit     DECIMAL(14,2) NOT NULL,
  current_debt     DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  billing_close_day SMALLINT     NOT NULL,
  payment_due_day  SMALLINT      NOT NULL,
  is_archived      BOOLEAN       NOT NULL DEFAULT FALSE,
  created_at       TIMESTAMPTZ   NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       TIMESTAMPTZ   NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT credit_cards_name_nonempty_chk
    CHECK (LENGTH(BTRIM(name)) > 0),
  CONSTRAINT credit_cards_issuer_nonempty_chk
    CHECK (issuer IS NULL OR LENGTH(BTRIM(issuer)) > 0),
  CONSTRAINT credit_cards_last_four_format_chk
    CHECK (last_four IS NULL OR last_four ~ '^[0-9]{4}$'),
  CONSTRAINT credit_cards_credit_limit_positive_chk
    CHECK (credit_limit > 0),
  CONSTRAINT credit_cards_current_debt_nonnegative_chk
    CHECK (current_debt >= 0),
  CONSTRAINT credit_cards_debt_le_limit_chk
    CHECK (current_debt <= credit_limit),
  CONSTRAINT credit_cards_billing_close_day_chk
    CHECK (billing_close_day BETWEEN 1 AND 28),
  CONSTRAINT credit_cards_payment_due_day_chk
    CHECK (payment_due_day BETWEEN 1 AND 28),
  CONSTRAINT credit_cards_id_user_id_key
    UNIQUE (id, user_id),
  CONSTRAINT credit_cards_id_user_id_currency_key
    UNIQUE (id, user_id, currency)
);

-- 2. Índices
CREATE UNIQUE INDEX IF NOT EXISTS credit_cards_user_id_name_active_uidx
  ON public.credit_cards (user_id, LOWER(BTRIM(name)))
  WHERE is_archived = FALSE;

CREATE INDEX IF NOT EXISTS credit_cards_user_id_is_archived_currency_idx
  ON public.credit_cards (user_id, is_archived, currency);

-- 3. Trigger updated_at
DROP TRIGGER IF EXISTS trg_credit_cards_set_updated_at ON public.credit_cards;
CREATE TRIGGER trg_credit_cards_set_updated_at
  BEFORE UPDATE ON public.credit_cards
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at_timestamp();

-- 4. Autoverificación post-DDL
DO $$
BEGIN
  IF to_regclass('public.credit_cards') IS NULL THEN
    RAISE EXCEPTION 'Post-DDL check failed: public.credit_cards does not exist';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'trg_credit_cards_set_updated_at'
  ) THEN
    RAISE EXCEPTION 'Post-DDL check failed: trg_credit_cards_set_updated_at trigger does not exist';
  END IF;

  IF to_regclass('public.credit_cards_user_id_name_active_uidx') IS NULL THEN
    RAISE EXCEPTION 'Post-DDL check failed: credit_cards_user_id_name_active_uidx index does not exist';
  END IF;

  IF to_regclass('public.credit_cards_user_id_is_archived_currency_idx') IS NULL THEN
    RAISE EXCEPTION 'Post-DDL check failed: credit_cards_user_id_is_archived_currency_idx index does not exist';
  END IF;
END
$$;

COMMIT;
