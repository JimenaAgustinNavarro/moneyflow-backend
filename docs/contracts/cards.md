# Contrato API — Tarjetas de Crédito (`MF-025`)

Prefijo HTTP público: `/api/v1/cards` (autenticado con cookie JWT `HttpOnly`; mutaciones protegidas por `OriginCsrfGuard`).  
Patrones TCP internos (`apps/core-service`, módulo `cards`): `CARDS_PATTERNS.*`.

---

## Endpoints

| Método y Ruta | Status | Patrón TCP | Descripción |
|---|---|---|---|
| `POST /api/v1/cards` | `201` | `cards.create` | Crea una nueva tarjeta de crédito. `currentDebt` siempre inicia en `"0.00"`. |
| `GET /api/v1/cards` | `200` | `cards.list` | Lista tarjetas con filtros opcionales (`includeArchived`, `currency`). |
| `GET /api/v1/cards/:id` | `200` | `cards.getById` | Obtiene detalle de una tarjeta propia. |
| `PATCH /api/v1/cards/:id` | `200` | `cards.update` | Actualiza tarjeta (`currency` y `currentDebt` son inmutables). |
| `POST /api/v1/cards/:id/archive` | `200` | `cards.archive` | Archiva la tarjeta si `currentDebt = 0`. |

---

## Vista `CardView`

```typescript
interface CardView {
  id: string;               // UUID
  name: string;             // VARCHAR(100)
  issuer: string | null;    // VARCHAR(80) — entidad emisora
  lastFour: string | null;  // VARCHAR(4) — últimos 4 dígitos (solo dígitos 0-9)
  currency: 'PEN' | 'USD';
  creditLimit: string;      // DECIMAL(14,2) como string exacto "0.00"
  currentDebt: string;      // DECIMAL(14,2) como string exacto
  availableCredit: string;  // = creditLimit - currentDebt (ROUND_HALF_UP, normaliza -0 → "0.00")
  billingCloseDay: number;  // 1..28 — día del mes en que cierra el ciclo
  paymentDueDay: number;    // 1..28 — día del mes límite de pago
  isArchived: boolean;
  createdAt: string;        // ISO-8601 TIMESTAMPTZ
  updatedAt: string;        // ISO-8601 TIMESTAMPTZ
}
```

---

## Vista `totalsByCurrency`

Presente en la respuesta de `GET /api/v1/cards`.

> **Regla crítica:** `totalsByCurrency` agrega **únicamente tarjetas activas** (`isArchived = false`), incluso cuando se llama con `includeArchived=true`.  
> El orden siempre es `PEN` primero, luego `USD` (sin ternarios binarios; usa array de orden explícito).

```typescript
interface CardCurrencyTotalsView {
  currency: 'PEN' | 'USD';
  totalCreditLimit: string;      // suma de creditLimit de tarjetas activas
  totalCurrentDebt: string;      // suma de currentDebt de tarjetas activas
  totalAvailableCredit: string;  // = totalCreditLimit - totalCurrentDebt
  cardCount: number;             // cantidad de tarjetas activas con esa moneda
}
```

---

## Reglas de Ciclo de Facturación (America/Lima)

Implementado en `libs/shared/src/date/card-cycle.util.ts`.

| Condición | Fecha límite de pago (`paymentDueDate`) |
|---|---|
| `paymentDueDay > billingCloseDay` | Mismo mes del cierre |
| `paymentDueDay <= billingCloseDay` | Mes **siguiente** al cierre (incluye `===` y cruce Dic→Ene) |

- Ambos días se clampean al último día válido del mes destino (manejo correcto de febrero bisiesto/no bisiesto y meses de 30 días).
- `nextPaymentDueDate` = `previousCycle.paymentDueDate` si esta fecha es `>= referenceDateLima`, de lo contrario `currentCycle.paymentDueDate`.
- Prohibido: `toISOString().slice(0,10)`, `new Date().setHours()`, `getUTCDay()`.

---

## Códigos de Error

| HTTP | Situación |
|---|---|
| `400 Bad Request` | Campo requerido ausente, formato inválido, tipo incorrecto (`billingCloseDay` como string rechaza), cuerpo vacío en PATCH |
| `401 Unauthorized` | Token JWT ausente o inválido |
| `404 Not Found` | Tarjeta no encontrada o pertenece a otro usuario |
| `409 Conflict` | Nombre duplicado activo; tarjeta ya archivada; `creditLimit < currentDebt` en PATCH; `currentDebt > 0` al archivar |

---

## DAG Global de Locks `FOR UPDATE`

Orden obligatorio de adquisición de locks dentro de transacciones ACID para evitar deadlocks:

```
1. financial_transactions  (MF-011 — ledger)
   ↓
2. recurring_rules         (MF-023 — planning)
   ↓
3. recurring_occurrences   (MF-023 — planning)
   ↓
4. credit_cards            (MF-025 — cards)   ← este módulo
   ↓
5. funds                   (MF-011 — ledger)
```

**Regla:** ninguna transacción debe adquirir un lock en un nivel superior (número menor) después de haber adquirido uno en un nivel inferior. Las operaciones del módulo `cards` solo necesitan bloquear `credit_cards` (nivel 4).

---

## Inmutabilidad de Campos

Los siguientes campos son **inmutables** tras la creación y no pueden modificarse con `PATCH /:id`:

- `currency` — moneda de la tarjeta
- `currentDebt` — saldo deudor (solo modificable por transacciones del ledger en MF-026)
