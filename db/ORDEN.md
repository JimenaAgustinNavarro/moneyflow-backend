# Registro de Orden de Migraciones SQL — MoneyFlow

Control estricto y auditable de scripts SQL versionados ejecutados sobre `moneyflow_dev` (PostgreSQL).

## Estándar de Migraciones

1. **Ubicación:** `db/migrations/`
2. **Nomenclatura:** Prefijo numérico de **4 dígitos correlativos** seguido de nombre descriptivo en minúsculas `snake_case` (ej. `0001_init_extensions.sql`).
3. **Prohibiciones:** Está terminantemente prohibido usar `prisma db push` o `prisma migrate dev`.
4. **Idempotencia y atomicidad:** Todo script debe ser ejecutable sin efectos secundarios ante reintentos controlados (`IF NOT EXISTS` / bloques transaccionales cuando aplique).
5. **Registro obligatorio:** Ninguna migración se considera aplicada si no figura en la tabla de control con su checksum SHA-256.

---

## Historial de Migraciones Aplicadas

| Orden | Archivo | Tarjeta | Fecha (America/Lima) | Dependencias | Checksum (SHA-256) | Estado |
|---|---|---|---|---|---|---|
| `0001` | `0001_init_extensions.sql` | `MF-002` | `2026-11-21` | Ninguna (inicial) | `AD264B6AD0AD14D8A1BEFCF99379BF9FCD6D75FC9BD376873D5402AC861F0EC3` | Aplicada |
| `0002` | `0002_auth_identity.sql` | `MF-005` | `2026-11-21` | `0001` | `C189582A612BD6FDDD190508FB6681D0E7E0F0F3C039B3047EEF3007F7982082` | Aplicada |
| `0003` | `0003_financial_core.sql` | `MF-011` | `2026-11-22` | `0002` | `079D04D90F4AFF857F7D76F31DDDDEF164B630933D23C7990F30CB3FB992EF2E` | Aplicada |
| `0004` | `0004_seed_system_categories.sql` | `MF-012` | `2026-11-22` | `0003` | `A14DDA2DADEFF92405C8B8E86B614230A612BDE2F9FA6C2ECA9E64C70D8083FA` | Aplicada |
| `0005` | `0005_recurring_obligations.sql` | `MF-023` | `2026-11-27` | `0003` | `C58114AC9810764F261DF1DEFB6A289D697DAD8332430027C4A3955DEABC1B21` | Aplicada |
| `0006` | `0006_credit_cards.sql` | `MF-025` | `2026-11-28` | `0003` | `79581864ADE34398EC2ACD905F5E5387FA2720037471649A50EB5BB40C3BA1D5` | Aplicada |
| `0007` | `0007_credit_card_operations.sql` | `MF-026-01` | `2026-11-30` | `0003`, `0006` | `0BBBEBFF3D3956732AB7A8FF3A8587A558EC1986057015A7A13E93365094E75F` | Aplicada |
| `0008` | `0008_monthly_budgets.sql` | `MF-028-01` | `2026-12-01` | `0003` | `B2ED6C1FF71F76B311D1501299CE712C51530BE0D34B62794E17265957399C74` | Aplicada |
| `0009` | `0009_savings_goals.sql` | `MF-030-01` | `2026-12-02` | `0003` | `5196D4241A10EE1D077056C40598D28FDA3517A9B53DEF301F511841AE50EEE1` | Aplicada |

---

## Ficha de Detalle por Migración

### `0001_init_extensions.sql`
- **Motivo:** Habilitar la extensión `pgcrypto` (necesaria para `gen_random_uuid()` y utilidades criptográficas en BD) y validar que la instancia PostgreSQL opera con zona horaria `America/Lima`.
- **Dependencias:** Contenedor `moneyflow-postgres` en estado `healthy` y base de datos `moneyflow_dev` inicializada.
- **Comando de ejecución:**
  ```powershell
  Get-Content db/migrations/0001_init_extensions.sql -Raw | docker exec -i moneyflow-postgres psql -U postgres -d moneyflow_dev -v ON_ERROR_STOP=1
  ```
- **Validación:**
  ```powershell
  docker exec -i moneyflow-postgres psql -U postgres -d moneyflow_dev -c "SELECT extname, extversion FROM pg_extension WHERE extname = 'pgcrypto'; SHOW TIMEZONE;"
  ```
- **Rollback:**
  ```sql
  -- Solo si ninguna tabla o función posterior depende de pgcrypto:
  DROP EXTENSION IF EXISTS "pgcrypto";
  ```

### `0002_auth_identity.sql`
- **Motivo:** Crear los tipos enum `auth_token_type` y `auth_audit_event`, y las tablas `users`, `user_sessions`, `auth_tokens` y `auth_audit_logs` con sus constraints de normalización, unicidad, integridad referencial e índices de búsqueda.
- **Dependencias:** `0001_init_extensions.sql` aplicada (`pgcrypto` activo y zona horaria `America/Lima`).
- **Comando de ejecución:**
  ```powershell
  Get-Content db/migrations/0002_auth_identity.sql -Raw | docker exec -i moneyflow-postgres psql -U postgres -d moneyflow_dev -v ON_ERROR_STOP=1
  ```
- **Validación:**
  ```powershell
  docker exec -i moneyflow-postgres psql -U postgres -d moneyflow_dev -c "\dt public.*" -c "\dT+ public.*"
  ```
- **Rollback:**
  ```sql
  DROP TABLE IF EXISTS public.auth_audit_logs;
  DROP TABLE IF EXISTS public.auth_tokens;
  DROP TABLE IF EXISTS public.user_sessions;
  DROP TABLE IF EXISTS public.users;
  DROP TYPE IF EXISTS public.auth_audit_event;
  DROP TYPE IF EXISTS public.auth_token_type;
  ```

### `0003_financial_core.sql`
- **Motivo:** Crear los tipos enum (`currency_code`, `fund_type`, `category_kind`, `transaction_type`, `transaction_status`), la función/triggers `set_updated_at_timestamp()`, y las 5 tablas del Núcleo Financiero (`funds`, `categories`, `financial_transactions`, `fund_entries`, `transaction_splits`) con aislamiento compuesto `(id, user_id)` / `(id, user_id, currency)`, índice único parcial anti doble-`VOID`, índice de idempotencia parcial y sin columna mutable de saldo en `funds`.
- **Dependencias:** `0002_auth_identity.sql` aplicada (`public.users` y `public.user_sessions` existentes).
- **Comando de ejecución:**
  ```powershell
  Get-Content db/migrations/0003_financial_core.sql -Raw | docker exec -i moneyflow-postgres psql -U postgres -d moneyflow_dev -v ON_ERROR_STOP=1
  ```
- **Validación:**
  ```powershell
  docker exec -i moneyflow-postgres psql -U postgres -d moneyflow_dev -c "\dt public.*" -c "\dT+ public.*" -c "\d public.funds" -c "\d public.categories" -c "\d public.financial_transactions" -c "\d public.fund_entries" -c "\d public.transaction_splits"
  ```
- **Rollback:**
  ```sql
  DROP TRIGGER IF EXISTS trg_financial_transactions_set_updated_at ON public.financial_transactions;
  DROP TRIGGER IF EXISTS trg_categories_set_updated_at ON public.categories;
  DROP TRIGGER IF EXISTS trg_funds_set_updated_at ON public.funds;
  DROP TRIGGER IF EXISTS trg_user_sessions_set_updated_at ON public.user_sessions;
  DROP TRIGGER IF EXISTS trg_users_set_updated_at ON public.users;
  DROP FUNCTION IF EXISTS public.set_updated_at_timestamp();
  DROP TABLE IF EXISTS public.transaction_splits;
  DROP TABLE IF EXISTS public.fund_entries;
  DROP TABLE IF EXISTS public.financial_transactions;
  DROP TABLE IF EXISTS public.categories;
  DROP TABLE IF EXISTS public.funds;
  DROP TYPE IF EXISTS public.transaction_status;
  DROP TYPE IF EXISTS public.transaction_type;
  DROP TYPE IF EXISTS public.category_kind;
  DROP TYPE IF EXISTS public.fund_type;
  DROP TYPE IF EXISTS public.currency_code;
  ```

### `0004_seed_system_categories.sql`
- **Motivo:** Poblar de forma versionada e idempotente las 14 categorías globales base del sistema (5 `INCOME` y 9 `EXPENSE`) con colores hex `#RRGGBB` sobrios e iconos de Lucide Icons, garantizando `is_system = TRUE`, `user_id = NULL` e `is_archived = FALSE`.
- **Dependencias:** `0003_financial_core.sql` aplicada (tabla `public.categories` y tipo enum `public.category_kind`).
- **Comando de ejecución:**
  ```powershell
  Get-Content db/migrations/0004_seed_system_categories.sql -Raw | docker exec -i moneyflow-postgres psql -U postgres -d moneyflow_dev -v ON_ERROR_STOP=1
  ```
- **Validación:**
  ```powershell
  docker exec -i moneyflow-postgres psql -U postgres -d moneyflow_dev -c "SELECT kind, count(*) FROM public.categories WHERE is_system = TRUE AND is_archived = FALSE GROUP BY kind ORDER BY kind;"
  ```
- **Rollback:**
  ```sql
  DELETE FROM public.categories WHERE is_system = TRUE;
  ```

### `0005_recurring_obligations.sql`
- **Motivo:** Crear los tipos enum `recurring_frequency` y `recurring_occurrence_status`, y las tablas `recurring_rules` y `recurring_occurrences` con aislamiento compuesto `(id, user_id, currency)`, FKs compuestas hacia `funds` y `financial_transactions`, constraints de estado e índices parciales para el módulo de Obligaciones Recurrentes (`planning`).
- **Dependencias:** `0003_financial_core.sql` aplicada (`public.users`, `public.categories`, `public.funds`, `public.financial_transactions`, `category_kind`, `currency_code` y `set_updated_at_timestamp()`).
- **Comando de ejecución:**
  ```powershell
  Get-Content db/migrations/0005_recurring_obligations.sql -Raw | docker exec -i moneyflow-postgres psql -U postgres -d moneyflow_dev -v ON_ERROR_STOP=1
  ```
- **Validación:**
  ```powershell
  docker exec -i moneyflow-postgres psql -U postgres -d moneyflow_dev -c "\d public.recurring_rules" -c "\d public.recurring_occurrences"
  ```
- **Rollback:**
  ```sql
  DROP TRIGGER IF EXISTS trg_recurring_occurrences_set_updated_at ON public.recurring_occurrences;
  DROP TRIGGER IF EXISTS trg_recurring_rules_set_updated_at ON public.recurring_rules;
  DROP TABLE IF EXISTS public.recurring_occurrences;
  DROP TABLE IF EXISTS public.recurring_rules;
  DROP TYPE IF EXISTS public.recurring_occurrence_status;
  DROP TYPE IF EXISTS public.recurring_frequency;
  ```

### `0006_credit_cards.sql`
- **Motivo:** Crear la tabla `credit_cards` con constraints de precisión monetaria (`DECIMAL(14,2)`), días de ciclo de facturación (`billing_close_day`, `payment_due_day` BETWEEN 1 AND 28), CHECKs de deuda vs límite (`current_debt <= credit_limit`), índice único parcial `(user_id, LOWER(BTRIM(name))) WHERE is_archived = FALSE`, UNIQUEs compuestos `(id, user_id)` y `(id, user_id, currency)` preparados para FKs compuestas de MF-026, y trigger `updated_at`.
- **Dependencias:** `0003_financial_core.sql` aplicada (`public.users`, `currency_code` y `set_updated_at_timestamp()`).
- **Comando de ejecución:**
  ```powershell
  Get-Content db/migrations/0006_credit_cards.sql -Raw | docker exec -i moneyflow-postgres psql -U postgres -d moneyflow_dev -v ON_ERROR_STOP=1
  ```
- **Validación:**
  ```powershell
  docker exec -i moneyflow-postgres psql -U postgres -d moneyflow_dev -c "\d public.credit_cards"
  ```
- **Rollback:**
  ```sql
  DROP TRIGGER IF EXISTS trg_credit_cards_set_updated_at ON public.credit_cards;
  DROP TABLE IF EXISTS public.credit_cards;
  ```

### `0007_credit_card_operations.sql`
- **Motivo:** Agregar el valor `CARD_PAYMENT` a `public.transaction_type`, crear los enums `credit_card_operation_kind`, `credit_card_operation_status` y `credit_card_installment_status`, y crear las tablas `credit_card_operations` y `credit_card_installments` con FKs compuestas de aislamiento `(user_id, currency)`, CHECKs de cuotas/fechas (`billing_start <= billing_end`, `payment_due_date >= billing_end`, `amount > 0`) y triggers `updated_at`.
- **Dependencias:** `0003_financial_core.sql` y `0006_credit_cards.sql` aplicadas (`public.users`, `public.categories`, `public.funds`, `public.financial_transactions`, `public.credit_cards`, `transaction_type`, `currency_code` y `set_updated_at_timestamp()`).
- **Comando de ejecución:**
  ```powershell
  Get-Content -LiteralPath db/migrations/0007_credit_card_operations.sql -Raw | docker exec -i moneyflow-postgres psql -U postgres -d moneyflow_dev -v ON_ERROR_STOP=1
  ```
- **Validación:**
  ```powershell
  docker exec -i moneyflow-postgres psql -U postgres -d moneyflow_dev -c "\d public.credit_card_operations" -c "\d public.credit_card_installments"
  ```
- **Rollback:**
  ```sql
  DROP TRIGGER IF EXISTS trg_credit_card_installments_set_updated_at ON public.credit_card_installments;
  DROP TRIGGER IF EXISTS trg_credit_card_operations_set_updated_at ON public.credit_card_operations;
  DROP TABLE IF EXISTS public.credit_card_installments;
  DROP TABLE IF EXISTS public.credit_card_operations;
  DROP TYPE IF EXISTS public.credit_card_installment_status;
  DROP TYPE IF EXISTS public.credit_card_operation_status;
  DROP TYPE IF EXISTS public.credit_card_operation_kind;
  ```

### `0008_monthly_budgets.sql`
- **Motivo:** Crear la tabla `public.monthly_budgets` con FK simple hacia `public.categories(id)` (para soportar categorías globales de sistema con `user_id IS NULL`), formato `year_month` (`^[0-9]{4}-(0[1-9]|1[0-2])$`), precisión `DECIMAL(14,2)` con `CHECK (amount > 0)`, `alert_threshold_percent` (`1..100`, default `80`), clave única `(user_id, category_id, currency, year_month)`, índice compuesto `(user_id, year_month, currency)` y trigger `updated_at`.
- **Dependencias:** `0003_financial_core.sql` aplicada (`public.users`, `public.categories`, `currency_code` y `set_updated_at_timestamp()`).
- **Comando de ejecución:**
  ```powershell
  Get-Content -LiteralPath db/migrations/0008_monthly_budgets.sql -Raw | docker exec -i moneyflow-postgres psql -U postgres -d moneyflow_dev -v ON_ERROR_STOP=1
  ```
- **Validación:**
  ```powershell
  docker exec -i moneyflow-postgres psql -U postgres -d moneyflow_dev -c "\d public.monthly_budgets"
  ```
- **Rollback:**
  ```sql
  DROP TRIGGER IF EXISTS trg_monthly_budgets_set_updated_at ON public.monthly_budgets;
  DROP TABLE IF EXISTS public.monthly_budgets;
  ```

### `0009_savings_goals.sql`
- **Motivo:** Crear el enum `public.goal_status` (`ACTIVE`, `COMPLETED`, `ARCHIVED`) y la tabla `public.savings_goals` vinculada a `public.users(id)` y `public.funds(id)` (`ON DELETE RESTRICT`), con precisión `NUMERIC(14,2)` (`CHECK (target_amount > 0)`), validación de nombre (`CHECK (char_length(btrim(name)) BETWEEN 1 AND 100)`), índice único parcial `uq_savings_goals_active_fund` (`ON (fund_id) WHERE status = 'ACTIVE'`), índice compuesto `(user_id, status)` y trigger `updated_at`. Sin columna `currency` duplicada (se hereda de `funds`).
- **Dependencias:** `0003_financial_core.sql` aplicada (`public.users`, `public.funds` y `set_updated_at_timestamp()`).
- **Comando de ejecución:**
  ```powershell
  Get-Content -LiteralPath db/migrations/0009_savings_goals.sql -Raw | docker exec -i moneyflow-postgres psql -U postgres -d moneyflow_dev -v ON_ERROR_STOP=1
  ```
- **Validación:**
  ```powershell
  docker exec -i moneyflow-postgres psql -U postgres -d moneyflow_dev -c "\d public.savings_goals"
  ```
- **Rollback:**
  ```sql
  DROP TRIGGER IF EXISTS trg_savings_goals_set_updated_at ON public.savings_goals;
  DROP TABLE IF EXISTS public.savings_goals;
  DROP TYPE IF EXISTS public.goal_status;
  ```

