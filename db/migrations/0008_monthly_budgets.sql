-- ============================================================================
-- Migración: 0008_monthly_budgets.sql
-- Tarjeta:   MF-028-01
-- Objetivo:  Crear la tabla public.monthly_budgets con constraints de formato
--            YYYY-MM, precisión monetaria DECIMAL(14,2), umbral de alerta
--            (1..100, default 80), clave única por usuario/categoría/moneda/mes,
--            índice compuesto y trigger updated_at.
-- ============================================================================

BEGIN;

-- 1. Tabla public.monthly_budgets
CREATE TABLE IF NOT EXISTS public.monthly_budgets (
  id                      UUID                 PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id                 UUID                 NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  category_id             UUID                 NOT NULL REFERENCES public.categories(id) ON DELETE RESTRICT,
  currency                public.currency_code NOT NULL,
  year_month              VARCHAR(7)           NOT NULL,
  amount                  DECIMAL(14,2)        NOT NULL,
  alert_threshold_percent SMALLINT             NOT NULL DEFAULT 80,
  created_at              TIMESTAMPTZ          NOT NULL DEFAULT NOW(),
  updated_at              TIMESTAMPTZ          NOT NULL DEFAULT NOW(),

  CONSTRAINT monthly_budgets_year_month_format_chk
    CHECK (year_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  CONSTRAINT monthly_budgets_amount_positive_chk
    CHECK (amount > 0),
  CONSTRAINT monthly_budgets_alert_threshold_percent_chk
    CHECK (alert_threshold_percent BETWEEN 1 AND 100),
  CONSTRAINT monthly_budgets_user_category_currency_month_key
    UNIQUE (user_id, category_id, currency, year_month)
);

-- 2. Índice compuesto de consulta mensual por usuario y moneda
CREATE INDEX IF NOT EXISTS idx_monthly_budgets_user_month_currency
  ON public.monthly_budgets (user_id, year_month, currency);

-- 3. Trigger updated_at
DROP TRIGGER IF EXISTS trg_monthly_budgets_set_updated_at ON public.monthly_budgets;
CREATE TRIGGER trg_monthly_budgets_set_updated_at
  BEFORE UPDATE ON public.monthly_budgets
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at_timestamp();

-- 4. Autoverificación post-DDL
DO $$
BEGIN
  IF to_regclass('public.monthly_budgets') IS NULL THEN
    RAISE EXCEPTION 'Post-DDL check failed: public.monthly_budgets does not exist';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'trg_monthly_budgets_set_updated_at'
  ) THEN
    RAISE EXCEPTION 'Post-DDL check failed: trg_monthly_budgets_set_updated_at trigger does not exist';
  END IF;

  IF to_regclass('public.idx_monthly_budgets_user_month_currency') IS NULL THEN
    RAISE EXCEPTION 'Post-DDL check failed: idx_monthly_budgets_user_month_currency index does not exist';
  END IF;
END
$$;

COMMIT;
