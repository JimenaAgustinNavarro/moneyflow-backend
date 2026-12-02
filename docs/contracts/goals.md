# Contrato API — Metas de Ahorro (`MF-030`)

Prefijo HTTP público: `/api/v1/goals` (autenticado con cookie JWT `HttpOnly`; mutaciones protegidas por `OriginCsrfGuard`).  
Patrones TCP internos (`apps/core-service`, módulo `goals`): `GOALS_PATTERNS.*`.

---

## Endpoints

| Método y Ruta | Status | Patrón TCP | Descripción |
|---|---|---|---|
| `GET /api/v1/goals` | `200` | `goals.list` | Lista metas de ahorro del usuario con filtro opcional `status` (`ACTIVE` \| `COMPLETED` \| `ARCHIVED`) y `currency` (`PEN` \| `USD`), más `totalsByCurrency`. |
| `GET /api/v1/goals/:id` | `200` | `goals.getById` | Obtiene el detalle actualizado de una meta de ahorro propia por UUID v4. |
| `POST /api/v1/goals` | `201` | `goals.create` | Crea una meta de ahorro en estado `ACTIVE` vinculada a un fondo activo propio (`fundId`). |
| `PATCH /api/v1/goals/:id` | `200` | `goals.update` | Actualiza `name`, `targetAmount`, `targetDate` (acepta `null` para limpiar), `notes` (acepta `null` para limpiar) y/o `status` (`ACTIVE` \| `COMPLETED` \| `ARCHIVED`). |

> **Ausencia de `DELETE`:** No existe `DELETE /api/v1/goals/:id` (retorna `404 Not Found`). Las metas de ahorro no se eliminan físicamente; su ciclo de vida se gestiona cambiando `status` a `COMPLETED` o `ARCHIVED`.

---

## Vistas (`GoalView` y `GoalCurrencyTotalsView`)

```typescript
type FundCurrencyCode = 'PEN' | 'USD';
type FundTypeValue = 'CASH' | 'BANK' | 'DIGITAL' | 'SAVINGS' | 'OTHER';
type GoalStatus = 'ACTIVE' | 'COMPLETED' | 'ARCHIVED';

interface GoalView {
  id: string;                            // UUID
  fundId: string;                        // UUID del fondo vinculado
  fundName: string;
  fundType: FundTypeValue;
  fundColor: string | null;
  fundIcon: string | null;
  fundIsArchived: boolean;
  currency: FundCurrencyCode;
  name: string;                          // 1..100 caracteres (trimmed)
  targetAmount: string;                  // DECIMAL(14,2) como string exacto "5000.00"
  currentAmount: string;                 // saldo del fondo vinculado (piso "0.00")
  remainingAmount: string;               // max(0, targetAmount - currentAmount)
  exceededAmount: string;                // max(0, currentAmount - targetAmount)
  progressPercent: string;               // currentAmount * 100 / targetAmount (ROUND_HALF_UP, 2 decimales, sin tope)
  targetDate: string | null;             // "YYYY-MM-DD" o null
  monthlySuggestedAmount: string | null; // cuota mensual sugerida o null
  isOverdue: boolean;                    // true solo si ACTIVE, remainingAmount > "0.00" y targetDate < hoy Lima
  notes: string | null;                  // hasta 500 caracteres o null
  status: GoalStatus;
  completedAt: string | null;            // ISO-8601 TIMESTAMPTZ o null
  archivedAt: string | null;             // ISO-8601 TIMESTAMPTZ o null
  createdAt: string;                     // ISO-8601 TIMESTAMPTZ
  updatedAt: string;                     // ISO-8601 TIMESTAMPTZ
}

interface GoalCurrencyTotalsView {
  currency: FundCurrencyCode;            // orden estricto: PEN primero, luego USD
  totalTarget: string;                   // suma solo sobre metas ACTIVE
  totalCurrent: string;                  // suma solo sobre metas ACTIVE
  totalRemaining: string;                // suma solo sobre metas ACTIVE
  totalExceeded: string;                 // suma solo sobre metas ACTIVE
  progressPercent: string;               // totalCurrent * 100 / totalTarget (ROUND_HALF_UP; "0.00" si totalTarget == 0)
  goalCount: number;                     // conteo total en la lista (todos los estados)
  activeCount: number;
  completedCount: number;
  archivedCount: number;
}
```

---

## Payloads y Respuestas HTTP

### 1. `GET /api/v1/goals`
**Query params (opcionales):**
- `status?: 'ACTIVE' | 'COMPLETED' | 'ARCHIVED'`
- `currency?: 'PEN' | 'USD'`

**Respuesta `200 OK`:**
```json
{
  "goals": [
    {
      "id": "77777777-7777-4777-8777-777777777777",
      "fundId": "44444444-4444-4444-8444-444444444444",
      "fundName": "Fondo Emergencia",
      "fundType": "SAVINGS",
      "fundColor": "#0EA5E9",
      "fundIcon": "piggy-bank",
      "fundIsArchived": false,
      "currency": "PEN",
      "name": "Fondo de Emergencia",
      "targetAmount": "6000.00",
      "currentAmount": "1500.00",
      "remainingAmount": "4500.00",
      "exceededAmount": "0.00",
      "progressPercent": "25.00",
      "targetDate": "2026-12-31",
      "monthlySuggestedAmount": "450.00",
      "isOverdue": false,
      "notes": "Meta anual prioritaria",
      "status": "ACTIVE",
      "completedAt": null,
      "archivedAt": null,
      "createdAt": "2026-03-01T10:00:00.000Z",
      "updatedAt": "2026-03-01T10:00:00.000Z"
    }
  ],
  "totalsByCurrency": [
    {
      "currency": "PEN",
      "totalTarget": "6000.00",
      "totalCurrent": "1500.00",
      "totalRemaining": "4500.00",
      "totalExceeded": "0.00",
      "progressPercent": "25.00",
      "goalCount": 1,
      "activeCount": 1,
      "completedCount": 0,
      "archivedCount": 0
    }
  ]
}
```

### 2. `GET /api/v1/goals/:id`
**Parámetro de ruta:** `id` (UUID v4).  
**Respuesta `200 OK`:** `{ "goal": GoalView }`

### 3. `POST /api/v1/goals`
**Body JSON:**
```typescript
interface CreateGoalRequest {
  fundId: string;           // UUID v4 de fondo propio no archivado sin otra meta ACTIVE
  name: string;             // trimmed, 1..100 caracteres
  targetAmount: string;     // decimal string > "0.00", máx 2 decimales, <= "999999999999.99"
  targetDate?: string | null; // "YYYY-MM-DD" gregoriana válida o null
  notes?: string | null;    // hasta 500 caracteres (string vacío se normaliza a null)
}
```
**Respuesta `201 Created`:** `{ "goal": GoalView }`

### 4. `PATCH /api/v1/goals/:id`
**Body JSON (al menos un campo obligatorio; `{}` retorna `400 Bad Request`):**
```typescript
interface UpdateGoalRequest {
  name?: string;              // no acepta null; trimmed 1..100 caracteres
  targetAmount?: string;      // no acepta null; decimal string > "0.00", máx 2 decimales
  targetDate?: string | null; // acepta null para limpiar la fecha objetivo
  notes?: string | null;      // acepta null para limpiar las notas (máx 500 caracteres)
  status?: 'ACTIVE' | 'COMPLETED' | 'ARCHIVED'; // no acepta null
}
```
**Respuesta `200 OK`:** `{ "goal": GoalView }`

---

## Reglas de Negocio y Métricas (`America/Lima`)

1. **Progreso y saldos (`computeGoalMetrics`):**
   - `currentAmount` se deriva del saldo del fondo vinculado (`SUM(fund_entries)`), con piso `"0.00"` si el saldo es negativo.
   - `progressPercent` = `currentAmount * 100 / targetAmount` (`ROUND_HALF_UP`, 2 decimales, **sin tope** en `100.00`).
2. **Metas `COMPLETED` o `ARCHIVED`:**
   - Siempre retornan `isOverdue: false` y `monthlySuggestedAmount: null`.
   - `completedAt` / `archivedAt` se registran al transicionar a dichos estados y se limpian si la meta se reactiva a `ACTIVE`.
3. **Metas `ACTIVE`:**
   - Si `remainingAmount === "0.00"`: `monthlySuggestedAmount: "0.00"`, `isOverdue: false`.
   - Si `targetDate === null`: `monthlySuggestedAmount: null`, `isOverdue: false`.
   - Si `targetDate < hoyLima` (`America/Lima`): `monthlySuggestedAmount: null`, `isOverdue: true`.
   - Si `targetDate >= hoyLima`: `monthsRemaining = max(1, (targetYear - currentYear) * 12 + (targetMonth - currentMonth) + 1)` y `monthlySuggestedAmount = remainingAmount / monthsRemaining` (`ROUND_HALF_UP`).
4. **Totales por moneda (`totalsByCurrency`):**
   - Ordenados estrictamente `PEN -> USD`, sin mezclar monedas.
   - Las sumas monetarias (`totalTarget`, `totalCurrent`, `totalRemaining`, `totalExceeded`, `progressPercent`) incluyen **únicamente** metas `ACTIVE` para evitar doble conteo de metas históricas sobre el mismo fondo; los contadores (`goalCount`, `activeCount`, `completedCount`, `archivedCount`) contabilizan todas las metas de la lista.
5. **Restricción de unicidad y archivado de fondo:**
   - Un fondo solo puede tener **una** meta `ACTIVE` a la vez.
   - No se puede crear ni reactivar una meta `ACTIVE` sobre un fondo archivado.
   - No se puede archivar un fondo que tenga una meta `ACTIVE` (`FundsService.archive` retorna `409`).

---

## Códigos de Error

| HTTP Status | Mensajes Literales / Causa |
|---|---|
| `400 Bad Request` | `status must be ACTIVE, COMPLETED, or ARCHIVED`<br>`currency must be PEN or USD`<br>`fundId must be a valid UUID`<br>`Validation failed (uuid v4 is expected)` (en `:id` de ruta)<br>`name must be between 1 and 100 characters`<br>`targetAmount must be a positive decimal string with up to 2 decimal places`<br>`targetAmount must be greater than 0 and within DECIMAL(14,2) range`<br>`targetDate must be a valid Gregorian calendar date (YYYY-MM-DD)`<br>`notes must not exceed 500 characters`<br>`At least one field must be provided to update a savings goal` (body `{}` en `PATCH`)<br>`property <campo> should not exist` (`forbidNonWhitelisted`, ej. `userId`) |
| `401 Unauthorized` | Cookie `mf_access_token` ausente, expirada o inválida; o `Authenticated user context is required`. |
| `403 Forbidden` | `Origin`/`Referer` inválido en mutaciones (`OriginCsrfGuard`). |
| `404 Not Found` | `Savings goal not found` (`GET :id`, `PATCH :id`)<br>`Fund not found` (`POST`, `PATCH`)<br>Ruta `DELETE /api/v1/goals/:id` inexistente. |
| `409 Conflict` | `Cannot create a savings goal on an archived fund`<br>`Fund already has an active savings goal`<br>`Cannot reactivate a savings goal linked to an archived fund`<br>`Cannot archive a fund with an active savings goal. Complete or archive the active goal first.` (desde `PATCH /api/v1/funds/:id/archive`) |
