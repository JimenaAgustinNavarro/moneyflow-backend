# Contrato API — Tarjetas de Crédito (`MF-025` + `MF-026`)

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
| `POST /api/v1/cards/:id/purchases` | `201` | `cards.recordPurchase` | Registra una compra con tarjeta (1..60 cuotas) de forma atómica ACID. Requiere header `Idempotency-Key` (`1..128` chars). |
| `POST /api/v1/cards/:id/payments` | `201` | `cards.recordPayment` | Registra un pago de tarjeta desde un fondo de la misma moneda de forma atómica ACID. Requiere header `Idempotency-Key` (`1..128` chars). |
| `GET /api/v1/cards/:id/operations` | `200` | `cards.listOperations` | Lista paginada de compras y pagos (`kind`, `status`, `fromDate`, `toDate`, `page`, `limit`). |
| `GET /api/v1/cards/:id/installments` | `200` | `cards.listInstallments` | Lista paginada de cuotas programadas/anuladas (`status`, `fromDueDate`, `toDueDate`, `page`, `limit`). |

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
| `400 Bad Request` | Campo requerido ausente, header `Idempotency-Key` ausente/inválido (`>128` chars), formato inválido, monto no positivo o numérico en vez de string, fecha gregoriana inválida (`2026-02-31`), categoría no `EXPENSE`, moneda distinta entre fondo y tarjeta en pago, monto `< 0.01` por cuota, `fromDate > toDate` |
| `401 Unauthorized` | Token JWT ausente o inválido |
| `404 Not Found` | Tarjeta, categoría o fondo no encontrado o perteneciente a otro usuario |
| `409 Conflict` | Nombre duplicado activo; tarjeta/categoría/fondo archivado; `creditLimit < currentDebt` en PATCH; `currentDebt > 0` al archivar; compra supera `availableCredit`; sobrepago (`amount > currentDebt` o `currentDebt === "0.00"`); saldo insuficiente en fondo (`!allowNegativeBalance`); conflicto de `Idempotency-Key` (parámetros distintos o transacción `VOIDED`); `VOID` inválido (`debt - amount < 0` en compra, `debt + amount > creditLimit` en pago); `REFUND` sobre compra con tarjeta en v1 |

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
4. credit_cards            (MF-025 / MF-026 — cards)
   ↓
5. funds                   (MF-011 / MF-026 — ledger / cards)
```

**Regla:** ninguna transacción debe adquirir un lock en un nivel superior (número menor) después de haber adquirido uno en un nivel inferior:
- `recordPurchase`: Nivel 4 (`credit_cards`).
- `recordPayment`: Nivel 4 (`credit_cards`) → Nivel 5 (`funds`).
- `voidTransaction` (compra): Nivel 1 (`financial_transactions`) → Nivel 3 (`recurring_occurrences`) → Nivel 4 (`credit_cards`).
- `voidTransaction` (pago): Nivel 1 (`financial_transactions`) → Nivel 3 (`recurring_occurrences`) → Nivel 4 (`credit_cards`) → Nivel 5 (`funds`).

---

## Inmutabilidad de Campos

Los siguientes campos son **inmutables** tras la creación y no pueden modificarse con `PATCH /:id`:

- `currency` — moneda de la tarjeta
- `currentDebt` — saldo deudor (solo modificable por compras, pagos y anulaciones ACID de MF-026)

---

## Operaciones Transaccionales (`MF-026`)

### 1. Registrar Compra — `POST /api/v1/cards/:id/purchases`

Header obligatorio: `Idempotency-Key: <1..128 chars>`

**Request JSON:**
```json
{
  "amount": "300.00",
  "categoryId": "22222222-2222-4222-8222-222222222222",
  "description": "Laptop accesorios",
  "installments": 3,
  "occurredOn": "2026-04-15",
  "notes": "Compra en cuotas sin intereses"
}
```

- Crea `financial_transactions` (`type: "EXPENSE"`, `status: "POSTED"`, **0** `fund_entries`).
- Crea `credit_card_operations` (`kind: "PURCHASE"`, `status: "POSTED"`, `fundId: null`).
- Genera `installments` (default `1`, rango `1..60`) en `credit_card_installments` (`status: "SCHEDULED"`), prorrateando centavos sobrantes en la última cuota.
- Incrementa `credit_cards.current_debt += amount` (rechaza con `409` si excede `creditLimit`).
- Computa en `GET /api/v1/transactions/summary/monthly` global, y **no** computa cuando se filtra por `?fundId=...`.

**Response `201 Created`:**
```json
{
  "operation": {
    "id": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    "creditCardId": "11111111-1111-4111-8111-111111111111",
    "transactionId": "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    "kind": "PURCHASE",
    "status": "POSTED",
    "amount": "300.00",
    "currency": "PEN",
    "occurredOn": "2026-04-15",
    "description": "Laptop accesorios",
    "notes": "Compra en cuotas sin intereses",
    "categoryId": "22222222-2222-4222-8222-222222222222",
    "fundId": null,
    "installmentsCount": 3,
    "createdAt": "2026-04-15T18:00:00.000Z",
    "updatedAt": "2026-04-15T18:00:00.000Z"
  },
  "installments": [
    {
      "id": "cccccccc-cccc-4ccc-8ccc-ccccccccccc1",
      "operationId": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      "creditCardId": "11111111-1111-4111-8111-111111111111",
      "installmentNumber": 1,
      "totalInstallments": 3,
      "amount": "100.00",
      "currency": "PEN",
      "billingStart": "2026-03-21",
      "billingEnd": "2026-04-20",
      "paymentDueDate": "2026-05-05",
      "status": "SCHEDULED",
      "createdAt": "2026-04-15T18:00:00.000Z",
      "updatedAt": "2026-04-15T18:00:00.000Z"
    }
  ],
  "transaction": {
    "id": "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    "type": "EXPENSE",
    "status": "POSTED",
    "amount": "300.00",
    "currency": "PEN",
    "occurredOn": "2026-04-15",
    "recordedAt": "2026-04-15T18:00:00.000Z",
    "description": "Laptop accesorios",
    "notes": "Compra en cuotas sin intereses",
    "categoryId": "22222222-2222-4222-8222-222222222222",
    "relatedTransactionId": null,
    "idempotencyKey": "purchase-001",
    "createdAt": "2026-04-15T18:00:00.000Z",
    "updatedAt": "2026-04-15T18:00:00.000Z",
    "entries": [],
    "splits": []
  },
  "card": {
    "id": "11111111-1111-4111-8111-111111111111",
    "name": "Visa Oro",
    "issuer": "BCP",
    "lastFour": "4242",
    "currency": "PEN",
    "creditLimit": "5000.00",
    "currentDebt": "300.00",
    "availableCredit": "4700.00",
    "billingCloseDay": 20,
    "paymentDueDay": 5,
    "isArchived": false,
    "createdAt": "2026-01-01T10:00:00.000Z",
    "updatedAt": "2026-04-15T18:00:00.000Z"
  }
}
```

### 2. Registrar Pago — `POST /api/v1/cards/:id/payments`

Header obligatorio: `Idempotency-Key: <1..128 chars>`

**Request JSON:**
```json
{
  "fundId": "33333333-3333-4333-8333-333333333333",
  "amount": "150.00",
  "occurredOn": "2026-04-20",
  "description": "Pago parcial estado de cuenta",
  "notes": "Transferencia desde cuenta sueldo"
}
```

- `occurredOn` opcional (default: fecha actual en `America/Lima`).
- `description` opcional (`1..200` chars); si se omite, se genera de forma determinista `"Pago de tarjeta: <card.name>"` acotada a 200 caracteres.
- Crea `financial_transactions` (`type: "CARD_PAYMENT"`, `status: "POSTED"`, `categoryId: null`).
- Crea 1 `fund_entries` con `signedAmount: "-150.00"` (descuenta saldo del fondo pagador sin duplicar gasto en el resumen mensual, ya que `CARD_PAYMENT` se excluye de `getMonthlySummary`).
- Crea `credit_card_operations` (`kind: "PAYMENT"`, `status: "POSTED"`, `fundId`, `categoryId: null`, `installmentsCount: null`).
- Reduce `credit_cards.current_debt -= amount`.
- Visible en `GET /api/v1/transactions?type=CARD_PAYMENT`.

**Response `201 Created`:**
```json
{
  "operation": {
    "id": "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
    "creditCardId": "11111111-1111-4111-8111-111111111111",
    "transactionId": "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
    "kind": "PAYMENT",
    "status": "POSTED",
    "amount": "150.00",
    "currency": "PEN",
    "occurredOn": "2026-04-20",
    "description": "Pago parcial estado de cuenta",
    "notes": "Transferencia desde cuenta sueldo",
    "categoryId": null,
    "fundId": "33333333-3333-4333-8333-333333333333",
    "installmentsCount": null,
    "createdAt": "2026-04-20T18:00:00.000Z",
    "updatedAt": "2026-04-20T18:00:00.000Z"
  },
  "transaction": {
    "id": "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
    "type": "CARD_PAYMENT",
    "status": "POSTED",
    "amount": "150.00",
    "currency": "PEN",
    "occurredOn": "2026-04-20",
    "recordedAt": "2026-04-20T18:00:00.000Z",
    "description": "Pago parcial estado de cuenta",
    "notes": "Transferencia desde cuenta sueldo",
    "categoryId": null,
    "relatedTransactionId": null,
    "idempotencyKey": "payment-001",
    "createdAt": "2026-04-20T18:00:00.000Z",
    "updatedAt": "2026-04-20T18:00:00.000Z",
    "entries": [
      {
        "id": "ffffffff-ffff-4fff-8fff-ffffffffffff",
        "fundId": "33333333-3333-4333-8333-333333333333",
        "signedAmount": "-150.00",
        "currency": "PEN",
        "occurredOn": "2026-04-20",
        "createdAt": "2026-04-20T18:00:00.000Z"
      }
    ],
    "splits": []
  },
  "card": {
    "id": "11111111-1111-4111-8111-111111111111",
    "name": "Visa Oro",
    "issuer": "BCP",
    "lastFour": "4242",
    "currency": "PEN",
    "creditLimit": "5000.00",
    "currentDebt": "150.00",
    "availableCredit": "4850.00",
    "billingCloseDay": 20,
    "paymentDueDay": 5,
    "isArchived": false,
    "createdAt": "2026-01-01T10:00:00.000Z",
    "updatedAt": "2026-04-20T18:00:00.000Z"
  },
  "fundBalanceAfter": "850.00"
}
```

### 3. Listar Operaciones y Cuotas

- `GET /api/v1/cards/:id/operations?kind=PURCHASE|PAYMENT&status=POSTED|VOIDED&fromDate=YYYY-MM-DD&toDate=YYYY-MM-DD&page=1&limit=20`
  Retorna `{ items: CardOperationView[], page, limit, total, totalPages }`.
- `GET /api/v1/cards/:id/installments?status=SCHEDULED|VOIDED&fromDueDate=YYYY-MM-DD&toDueDate=YYYY-MM-DD&page=1&limit=20`
  Retorna `{ items: CardInstallmentView[], page, limit, total, totalPages }`.

### 4. Comportamiento de `VOID` y `REFUND` en Ledger

- **`POST /api/v1/transactions/:id/void` sobre Compra con Tarjeta (`PURCHASE`):**
  - Valida tarjeta no archivada y `currentDebt - amount >= 0` (si ya fue pagada parcialmente/totalmente y la deuda restante es menor al monto de la compra, retorna `409 Conflict`).
  - Marca transacción original y `credit_card_operations` como `VOIDED`, y todas sus `credit_card_installments` como `VOIDED`.
  - Crea transacción `VOID` con `0` `fund_entries`, decrementa `credit_cards.current_debt -= amount`, y retorna `affectedFundBalances: []` + `affectedCard: { cardId, currentDebtAfter, availableCreditAfter }`.
- **`POST /api/v1/transactions/:id/void` sobre Pago con Tarjeta (`PAYMENT`):**
  - Bloquea `credit_cards` (Nivel 4) **antes** de `funds` (Nivel 5).
  - Valida tarjeta y fondo no archivados, y `currentDebt + amount <= creditLimit` (sino `409 Conflict`).
  - Marca transacción original y `credit_card_operations` como `VOIDED`, crea transacción `VOID` con contra-asiento `+amount` en el fondo pagador, incrementa `credit_cards.current_debt += amount`, y retorna `affectedFundBalances` + `affectedCard`.
- **`POST /api/v1/transactions/:id/refund` sobre Compra con Tarjeta (`PURCHASE`):**
  - Bloqueado en v1 con `409 Conflict`: `"Credit card purchases cannot be refunded in v1; void the purchase instead"`.
