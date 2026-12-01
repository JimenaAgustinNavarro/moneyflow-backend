# Contrato API — Presupuestos Mensuales (`MF-028`)

Prefijo HTTP público: `/api/v1/budgets` (autenticado con cookie JWT `HttpOnly`; mutaciones protegidas por `OriginCsrfGuard`).  
Patrones TCP internos (`apps/core-service`, módulo `budgets`): `BUDGETS_PATTERNS.*`.

---

## Endpoints

| Método y Ruta | Status | Patrón TCP | Descripción |
|---|---|---|---|
| `GET /api/v1/budgets` | `200` | `budgets.list` | Lista presupuestos del mes (`yearMonth` opcional, default mes actual en `America/Lima`) y filtro opcional `currency` (`PEN` \| `USD`), con consumo neto real y `totalsByCurrency`. |
| `POST /api/v1/budgets` | `201` | `budgets.create` | Crea un presupuesto mensual para una categoría `EXPENSE` activa (sistema o propia) y retorna el presupuesto con su consumo neto real del mes. |
| `POST /api/v1/budgets/copy-from-previous` | `200` | `budgets.copyFromPrevious` | Copia presupuestos del mes calendario anterior al `targetYearMonth` (default mes actual `America/Lima`), omitiendo categorías archivadas y duplicados existentes. |
| `PATCH /api/v1/budgets/:id` | `200` | `budgets.update` | Actualiza `amount` y/o `alertThresholdPercent` de un presupuesto propio (al menos uno requerido). |
| `DELETE /api/v1/budgets/:id` | `200` | `budgets.delete` | Elimina permanentemente el presupuesto y retorna `{ deleted: true, id }`. |

---

## Vistas (`BudgetView` y `BudgetCurrencyTotalsView`)

```typescript
type FundCurrencyCode = 'PEN' | 'USD';
type BudgetAlertStatus = 'OK' | 'WARNING' | 'EXCEEDED';

interface BudgetView {
  id: string;                     // UUID
  categoryId: string;             // UUID
  categoryName: string;
  categoryColor: string | null;
  categoryIcon: string | null;
  categoryIsArchived: boolean;
  currency: FundCurrencyCode;
  yearMonth: string;              // "YYYY-MM"
  amount: string;                 // DECIMAL(14,2) como string exacto "500.00"
  alertThresholdPercent: number;  // entero 1..100 (default 80)
  spentAmount: string;            // consumo neto real con piso "0.00"
  remainingAmount: string;        // max(0, amount - spentAmount)
  exceededAmount: string;         // max(0, spentAmount - amount)
  usagePercent: string;           // spentAmount * 100 / amount (ROUND_HALF_UP, 2 decimales)
  alertStatus: BudgetAlertStatus; // 'OK' | 'WARNING' | 'EXCEEDED'
  createdAt: string;              // ISO-8601 TIMESTAMPTZ
  updatedAt: string;              // ISO-8601 TIMESTAMPTZ
}

interface BudgetCurrencyTotalsView {
  currency: FundCurrencyCode;     // orden: PEN primero, luego USD
  totalBudgeted: string;
  totalSpent: string;
  totalRemaining: string;
  totalExceeded: string;
  usagePercent: string;
  budgetCount: number;
  warningCount: number;
  exceededCount: number;
}
```

---

## Payloads y Respuestas HTTP

### 1. `GET /api/v1/budgets`
**Query params (opcionales):**
- `yearMonth?: string` — formato estricto `YYYY-MM` (`01..12`). Default: mes actual en `America/Lima`.
- `currency?: 'PEN' | 'USD'` — filtra por moneda.

**Respuesta `200 OK`:**
```json
{
  "yearMonth": "2026-03",
  "budgets": [
    {
      "id": "66666666-6666-4666-8666-666666666666",
      "categoryId": "33333333-3333-4333-8333-333333333333",
      "categoryName": "Alimentación",
      "categoryColor": "#10B981",
      "categoryIcon": "utensils",
      "categoryIsArchived": false,
      "currency": "PEN",
      "yearMonth": "2026-03",
      "amount": "500.00",
      "alertThresholdPercent": 80,
      "spentAmount": "400.00",
      "remainingAmount": "100.00",
      "exceededAmount": "0.00",
      "usagePercent": "80.00",
      "alertStatus": "WARNING",
      "createdAt": "2026-03-01T10:00:00.000Z",
      "updatedAt": "2026-03-01T10:00:00.000Z"
    }
  ],
  "totalsByCurrency": [
    {
      "currency": "PEN",
      "totalBudgeted": "500.00",
      "totalSpent": "400.00",
      "totalRemaining": "100.00",
      "totalExceeded": "0.00",
      "usagePercent": "80.00",
      "budgetCount": 1,
      "warningCount": 1,
      "exceededCount": 0
    }
  ]
}
```

### 2. `POST /api/v1/budgets`
**Body JSON:**
```typescript
interface CreateBudgetRequest {
  categoryId: string;             // UUID v4
  currency: 'PEN' | 'USD';
  yearMonth: string;              // "YYYY-MM"
  amount: string;                 // decimal string > "0.00", máx 2 decimales, <= "999999999999.99"
  alertThresholdPercent?: number; // entero 1..100 (no acepta string "80"); default 80
}
```
**Respuesta `201 Created`:** `{ "budget": BudgetView }`

### 3. `POST /api/v1/budgets/copy-from-previous`
**Body JSON (opcional u `{}`):**
```typescript
interface CopyBudgetsFromPreviousRequest {
  targetYearMonth?: string; // "YYYY-MM"; default mes actual en America/Lima
}
```
**Respuesta `200 OK`:**
```typescript
interface CopyBudgetsResponse {
  sourceYearMonth: string;            // mes calendario inmediatamente anterior (maneja cruce YYYY-01 -> (YYYY-1)-12)
  targetYearMonth: string;
  createdCount: number;
  skippedExistingCount: number;       // omitidos por duplicado en (userId, categoryId, currency, targetYearMonth)
  skippedInactiveCategoryCount: number; // omitidos porque su categoría fue archivada
  createdBudgets: BudgetView[];       // ordenados PEN -> USD, luego categoryName, con consumo neto real
}
```

### 4. `PATCH /api/v1/budgets/:id`
**Body JSON (al menos uno obligatorio; `{}` retorna `400 Bad Request`):**
```typescript
interface UpdateBudgetRequest {
  amount?: string;                 // decimal string > "0.00", máx 2 decimales
  alertThresholdPercent?: number;  // entero 1..100
}
```
**Respuesta `200 OK`:** `{ "budget": BudgetView }`  
Nota: permite actualizar el presupuesto incluso si la categoría fue archivada posteriormente.

### 5. `DELETE /api/v1/budgets/:id`
**Respuesta `200 OK`:**
```json
{
  "deleted": true,
  "id": "66666666-6666-4666-8666-666666666666"
}
```

---

## Reglas de Negocio y Consumo Neto Real (`America/Lima`)

1. **Ventana del mes calendario:**
   - Se calcula en `America/Lima` usando `getGregorianMonthDateBounds(yearMonth)` (`[YYYY-MM-01, YYYY-MM-DD]`) sobre `occurred_on` (`@db.Date`).
   - Cuando `yearMonth` o `targetYearMonth` se omite, el mes actual se resuelve en `America/Lima` (`getLimaCurrentMonth`), evitando desfases entre `19:00` y `23:59` hora Lima.
2. **Fórmula de consumo neto real (`spentAmount`):**
   - **Suma:**
     - Transacciones `EXPENSE` en estado `POSTED` del usuario sin `transaction_splits` (incluye compras con tarjeta de crédito registradas como `EXPENSE` en el ledger).
     - Filas de `transaction_splits` cuya transacción padre es `EXPENSE` en estado `POSTED` del usuario en el mismo mes y moneda (sin doble conteo con la transacción padre).
   - **Resta:**
     - Transacciones `REFUND` en estado `POSTED` del usuario de la misma categoría, moneda y mes (`REFUND` no posee splits).
   - **Exclusiones estrictas:** `VOIDED`, `INCOME`, `TRANSFER`, `ADJUSTMENT`, `VOID` y `CARD_PAYMENT`.
   - **Piso `"0.00"`:** Si los reembolsos superan los gastos del mes, `spentAmount` se fija en `"0.00"`.
3. **Semántica de alertas (`alertStatus`):**
   - `EXCEEDED`: `spentAmount > amount` (`exceededAmount > "0.00"`).
   - `WARNING`: `spentAmount <= amount` y `spentAmount * 100 >= amount * alertThresholdPercent`.
   - `OK`: en caso contrario.

---

## Códigos de Error

| HTTP Status | Causa |
|---|---|
| `400 Bad Request` | `yearMonth`/`targetYearMonth` inválido, `currency` distinto de `PEN`/`USD`, `amount` no positivo o > 2 decimales, `alertThresholdPercent` fuera de `1..100` o no entero, UUID inválido, `PATCH` sin campos (`{}`), categoría `INCOME`, o propiedades no permitidas (`forbidNonWhitelisted`). |
| `401 Unauthorized` | Cookie `mf_access_token` ausente, expirada o inválida. |
| `403 Forbidden` | `Origin`/`Referer` inválido en mutaciones (`OriginCsrfGuard`). |
| `404 Not Found` | Categoría inexistente o de otro usuario (`POST`), o presupuesto inexistente o de otro usuario (`PATCH` / `DELETE`). |
| `409 Conflict` | Categoría archivada al crear (`POST`), o presupuesto duplicado para `(userId, categoryId, currency, yearMonth)`. |
