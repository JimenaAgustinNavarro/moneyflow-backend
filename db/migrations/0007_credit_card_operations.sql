-- ============================================================================
-- Migración: 0007_credit_card_operations.sql
-- Tarjeta:   MF-026-01
-- Objetivo:  Agregar valor CARD_PAYMENT al enum transaction_type y crear las
--            tablas public.credit_card_operations y
--            public.credit_card_installments con FKs compuestas de aislamiento
--            (user_id + currency), constraints de cuotas/fechas y triggers
--            updated_at.
-- ============================================================================

-- 1. Extender public.transaction_type fuera de transacción (idempotente)
ALTER TYPE public.transaction_type ADD VALUE IF NOT EXISTS 'CARD_PAYMENT';

BEGIN;

-- 2. Tipos ENUM del módulo de operaciones de tarjetas (creación idempotente)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_type t
    JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE n.nspname = 'public' AND t.typname = 'credit_card_operation_kind'
  ) THEN
    CREATE TYPE public.credit_card_operation_kind AS ENUM ('PURCHASE', 'PAYMENT');
  END IF;
END
$$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_type t
    JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE n.nspname = 'public' AND t.typname = 'credit_card_operation_status'
  ) THEN
    CREATE TYPE public.credit_card_operation_status AS ENUM ('POSTED', 'VOIDED');
  END IF;
END
$$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_type t
    JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE n.nspname = 'public' AND t.typname = 'credit_card_installment_status'
  ) THEN
    CREATE TYPE public.credit_card_installment_status AS ENUM ('SCHEDULED', 'VOIDED');
  END IF;
END
$$;

-- 3. Tabla public.credit_card_operations
CREATE TABLE IF NOT EXISTS public.credit_card_operations (
  id                 UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            UUID          NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  credit_card_id     UUID          NOT NULL,
  transaction_id     UUID          NOT NULL,
  kind               public.credit_card_operation_kind NOT NULL,
  status             public.credit_card_operation_status NOT NULL DEFAULT 'POSTED',
  amount             DECIMAL(14,2) NOT NULL,
  currency           public.currency_code NOT NULL,
  occurred_on        DATE          NOT NULL,
  description        VARCHAR(200)  NOT NULL,
  notes              VARCHAR(500)  NULL,
  category_id        UUID          NULL REFERENCES public.categories(id) ON DELETE RESTRICT,
  fund_id            UUID          NULL,
  installments_count SMALLINT      NULL,
  created_at         TIMESTAMPTZ   NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at         TIMESTAMPTZ   NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT credit_card_operations_amount_positive_chk
    CHECK (amount > 0),
  CONSTRAINT credit_card_operations_description_nonempty_chk
    CHECK (LENGTH(BTRIM(description)) > 0),
  CONSTRAINT credit_card_operations_kind_fields_chk
    CHECK (
      (
        kind = 'PURCHASE'
        AND installments_count BETWEEN 1 AND 60
        AND fund_id IS NULL
        AND category_id IS NOT NULL
      )
      OR (
        kind = 'PAYMENT'
        AND installments_count IS NULL
        AND fund_id IS NOT NULL
        AND category_id IS NULL
      )
    ),
  CONSTRAINT credit_card_operations_transaction_id_key
    UNIQUE (transaction_id),
  CONSTRAINT credit_card_operations_id_user_card_currency_key
    UNIQUE (id, user_id, credit_card_id, currency),
  CONSTRAINT credit_card_operations_card_owner_currency_fk
    FOREIGN KEY (credit_card_id, user_id, currency)
    REFERENCES public.credit_cards(id, user_id, currency)
    ON DELETE RESTRICT,
  CONSTRAINT credit_card_operations_transaction_owner_currency_fk
    FOREIGN KEY (transaction_id, user_id, currency)
    REFERENCES public.financial_transactions(id, user_id, currency)
    ON DELETE RESTRICT,
  CONSTRAINT credit_card_operations_fund_owner_currency_fk
    FOREIGN KEY (fund_id, user_id, currency)
    REFERENCES public.funds(id, user_id, currency)
    ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS credit_card_operations_user_card_occurred_idx
  ON public.credit_card_operations (user_id, credit_card_id, occurred_on DESC, created_at DESC);

CREATE INDEX IF NOT EXISTS credit_card_operations_user_card_kind_status_idx
  ON public.credit_card_operations (user_id, credit_card_id, kind, status);

-- 4. Tabla public.credit_card_installments
CREATE TABLE IF NOT EXISTS public.credit_card_installments (
  id                 UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            UUID          NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  operation_id       UUID          NOT NULL,
  credit_card_id     UUID          NOT NULL,
  installment_number SMALLINT      NOT NULL,
  total_installments SMALLINT      NOT NULL,
  amount             DECIMAL(14,2) NOT NULL,
  currency           public.currency_code NOT NULL,
  billing_start      DATE          NOT NULL,
  billing_end        DATE          NOT NULL,
  payment_due_date   DATE          NOT NULL,
  status             public.credit_card_installment_status NOT NULL DEFAULT 'SCHEDULED',
  created_at         TIMESTAMPTZ   NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at         TIMESTAMPTZ   NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT credit_card_installments_amount_positive_chk
    CHECK (amount > 0),
  CONSTRAINT credit_card_installments_total_range_chk
    CHECK (total_installments BETWEEN 1 AND 60),
  CONSTRAINT credit_card_installments_number_range_chk
    CHECK (installment_number >= 1 AND installment_number <= total_installments),
  CONSTRAINT credit_card_installments_billing_dates_chk
    CHECK (billing_start <= billing_end),
  CONSTRAINT credit_card_installments_due_date_chk
    CHECK (payment_due_date >= billing_end),
  CONSTRAINT credit_card_installments_operation_number_key
    UNIQUE (operation_id, installment_number),
  CONSTRAINT credit_card_installments_operation_owner_card_currency_fk
    FOREIGN KEY (operation_id, user_id, credit_card_id, currency)
    REFERENCES public.credit_card_operations(id, user_id, credit_card_id, currency)
    ON DELETE RESTRICT,
  CONSTRAINT credit_card_installments_card_owner_currency_fk
    FOREIGN KEY (credit_card_id, user_id, currency)
    REFERENCES public.credit_cards(id, user_id, currency)
    ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS credit_card_installments_user_card_due_status_idx
  ON public.credit_card_installments (user_id, credit_card_id, payment_due_date ASC, installment_number ASC);

CREATE INDEX IF NOT EXISTS credit_card_installments_operation_id_idx
  ON public.credit_card_installments (operation_id);

-- 5. Triggers updated_at
DROP TRIGGER IF EXISTS trg_credit_card_operations_set_updated_at ON public.credit_card_operations;
CREATE TRIGGER trg_credit_card_operations_set_updated_at
  BEFORE UPDATE ON public.credit_card_operations
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at_timestamp();

DROP TRIGGER IF EXISTS trg_credit_card_installments_set_updated_at ON public.credit_card_installments;
CREATE TRIGGER trg_credit_card_installments_set_updated_at
  BEFORE UPDATE ON public.credit_card_installments
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at_timestamp();

-- 6. Autoverificación post-DDL
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_enum e
    JOIN pg_type t ON t.oid = e.enumtypid
    JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE n.nspname = 'public'
      AND t.typname = 'transaction_type'
      AND e.enumlabel = 'CARD_PAYMENT'
  ) THEN
    RAISE EXCEPTION 'Post-DDL check failed: CARD_PAYMENT missing in public.transaction_type';
  END IF;

  IF to_regclass('public.credit_card_operations') IS NULL THEN
    RAISE EXCEPTION 'Post-DDL check failed: public.credit_card_operations does not exist';
  END IF;

  IF to_regclass('public.credit_card_installments') IS NULL THEN
    RAISE EXCEPTION 'Post-DDL check failed: public.credit_card_installments does not exist';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'trg_credit_card_operations_set_updated_at'
  ) THEN
    RAISE EXCEPTION 'Post-DDL check failed: trg_credit_card_operations_set_updated_at trigger does not exist';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'trg_credit_card_installments_set_updated_at'
  ) THEN
    RAISE EXCEPTION 'Post-DDL check failed: trg_credit_card_installments_set_updated_at trigger does not exist';
  END IF;
END
$$;

COMMIT;
