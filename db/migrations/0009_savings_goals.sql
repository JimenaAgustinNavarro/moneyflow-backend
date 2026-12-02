-- ============================================================================
-- Migración: 0009_savings_goals.sql
-- Tarjeta:   MF-030-01
-- Objetivo:  Crear el enum public.goal_status y la tabla public.savings_goals
--            con precisión monetaria NUMERIC(14,2), validación de nombre,
--            índice único parcial de una meta ACTIVE por fondo, índice
--            compuesto (user_id, status), FKs ON DELETE RESTRICT y trigger
--            updated_at.
-- ============================================================================

BEGIN;

-- 1. Enum public.goal_status (idempotente)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_type t
    JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE t.typname = 'goal_status'
      AND n.nspname = 'public'
  ) THEN
    CREATE TYPE public.goal_status AS ENUM ('ACTIVE', 'COMPLETED', 'ARCHIVED');
  END IF;
END
$$;

-- 2. Tabla public.savings_goals
CREATE TABLE IF NOT EXISTS public.savings_goals (
  id            UUID               PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       UUID               NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  fund_id       UUID               NOT NULL REFERENCES public.funds(id) ON DELETE RESTRICT,
  name          VARCHAR(100)       NOT NULL,
  target_amount NUMERIC(14,2)      NOT NULL,
  target_date   DATE               NULL,
  notes         VARCHAR(500)       NULL,
  status        public.goal_status NOT NULL DEFAULT 'ACTIVE',
  completed_at  TIMESTAMPTZ        NULL,
  archived_at   TIMESTAMPTZ        NULL,
  created_at    TIMESTAMPTZ        NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ        NOT NULL DEFAULT NOW(),

  CONSTRAINT savings_goals_name_length_chk
    CHECK (char_length(btrim(name)) BETWEEN 1 AND 100),
  CONSTRAINT savings_goals_target_amount_positive_chk
    CHECK (target_amount > 0)
);

-- 3. Índice único parcial: máximo una meta ACTIVE por fondo
CREATE UNIQUE INDEX IF NOT EXISTS uq_savings_goals_active_fund
  ON public.savings_goals (fund_id)
  WHERE status = 'ACTIVE';

-- 4. Índice compuesto de consulta por usuario y estado
CREATE INDEX IF NOT EXISTS idx_savings_goals_user_status
  ON public.savings_goals (user_id, status);

-- 5. Trigger updated_at
DROP TRIGGER IF EXISTS trg_savings_goals_set_updated_at ON public.savings_goals;
CREATE TRIGGER trg_savings_goals_set_updated_at
  BEFORE UPDATE ON public.savings_goals
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at_timestamp();

-- 6. Autoverificación post-DDL
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_type t
    JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE t.typname = 'goal_status'
      AND n.nspname = 'public'
  ) THEN
    RAISE EXCEPTION 'Post-DDL check failed: public.goal_status enum does not exist';
  END IF;

  IF to_regclass('public.savings_goals') IS NULL THEN
    RAISE EXCEPTION 'Post-DDL check failed: public.savings_goals does not exist';
  END IF;

  IF to_regclass('public.uq_savings_goals_active_fund') IS NULL THEN
    RAISE EXCEPTION 'Post-DDL check failed: uq_savings_goals_active_fund index does not exist';
  END IF;

  IF to_regclass('public.idx_savings_goals_user_status') IS NULL THEN
    RAISE EXCEPTION 'Post-DDL check failed: idx_savings_goals_user_status index does not exist';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'trg_savings_goals_set_updated_at'
  ) THEN
    RAISE EXCEPTION 'Post-DDL check failed: trg_savings_goals_set_updated_at trigger does not exist';
  END IF;
END
$$;

COMMIT;
