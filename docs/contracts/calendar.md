# Contrato de API y TCP — Calendario Financiero Mensual (MF-035)

Endpoint unificado de solo lectura que consolida por mes en zona horaria `America/Lima`:
1. Movimientos activos del ledger (`TRANSACTION`).
2. Obligaciones recurrentes pendientes o vencidas (`RECURRING`), incluyendo proyección de solo lectura para meses futuros sin duplicar ocurrencias `PAID` ni `SKIPPED`.
3. Hitos informativos de tarjetas de crédito activas (`CARD_CLOSING` y `CARD_DUE`).

---

## 1. Endpoint HTTP

- **Método y ruta:** `GET /api/v1/calendar`
- **Autenticación:** Obligatoria (`JwtAuthGuard` vía cookie `HttpOnly` `mf_access_token`). El `user_id` se extrae exclusivamente del JWT firmado.
- **Query Params (`GetCalendarQueryDto`):**
  - `month` (opcional, `string`, formato estricto `YYYY-MM`, regex `/^[0-9]{4}-(0[1-9]|1[0-2])$/`). Si se omite, se resuelve al mes actual en `America/Lima` (`getLimaCurrentMonth`).
  - `ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true })`: cualquier parámetro no declarado (ej. `userId`, `extra`) o formato inválido responde `400 Bad Request`.
- **Patrón TCP interno:** `CALENDAR_PATTERNS.GET_MONTH = 'calendar.getMonth'` (`GetCalendarMonthTcpPayload = { month?: string }`).

---

## 2. Reglas de dominio e invariantes

1. **Solo lectura:** Cero escrituras en PostgreSQL y cero locks `FOR UPDATE`.
2. **Aislamiento estricto por usuario:** Las 4 consultas Prisma (`financialTransaction`, `recurringOccurrence`, `recurringRule`, `creditCard`) filtran explícitamente por `userId` del `InternalAuthContext`.
3. **Semántica de transacciones (`TRANSACTION`):**
   - Incluye únicamente `status = 'POSTED'` y `type != 'VOID'` con `occurredOn` dentro de `[fromDate, toDate]`.
   - `INCOME` suma a `executed.income`.
   - `EXPENSE` suma a `executed.expenseGross`.
   - `REFUND` suma a `executed.refunds` (`executed.expenseNet = expenseGross - refunds`; `executed.net = income - expenseNet`).
   - `TRANSFER`, `CARD_PAYMENT` y `ADJUSTMENT` aparecen como eventos visibles del día y contabilizan en `executed.transactionCount`, pero aportan `"0.00"` a `income`, `expenseGross`, `refunds`, `expenseNet` y `net`.
4. **Semántica de recurrentes (`RECURRING`) y cero doble conteo:**
   - Ocurrencias materializadas en `recurring_occurrences` dentro del mes: solo se emiten las `status = 'PENDING'` (paridad exacta con `planning.service.ts` para reglas pausadas/archivadas con ocurrencias pendientes existentes). `PAID` y `SKIPPED` se excluyen y bloquean cualquier proyección para el mismo `(ruleId, date)`.
   - `isOverdue = date < todayLima`.
   - Para fechas `>= todayLima` dentro del mes, las reglas activas (`isActive = true, isArchived = false`) se proyectan en memoria (`generateOccurrenceDatesInWindow`) solo si `(ruleId, date)` no existe en `recurring_occurrences`, con `isProjected: true`, `occurrenceId: null`, `isOverdue: false`.
5. **Hitos de tarjetas (`CARD_CLOSING` y `CARD_DUE`):**
   - Solo tarjetas activas (`isArchived = false`), proyectadas al mes consultado reutilizando `calculateCardBillingCycle`.
   - `amount` es siempre `null` y **nunca** modifican totales `executed` ni `pending` ni generan un bloque de totales todo en `"0.00"` para una moneda sin `TRANSACTION` ni `RECURRING`.
6. **Precisión monetaria y monedas:**
   - Cálculo con `Prisma.Decimal` (`ROUND_HALF_UP`), serializado como `string` exacto `"0.00"`.
   - `summary.byCurrency` y `days[].totalsByCurrency` separan estrictamente `PEN` y `USD` (en ese orden determinista) e incluyen únicamente monedas con al menos 1 evento `TRANSACTION` o `RECURRING`.
7. **IDs deterministas de eventos:**
   - `TRANSACTION`: `tx:${tx.id}` (incluye además `transactionId: tx.id`).
   - `RECURRING` materializado: `occ:${occ.id}`.
   - `RECURRING` proyectado: `proj:${rule.id}:${date}`.
   - `CARD_CLOSING`: `card-close:${card.id}:${date}`.
   - `CARD_DUE`: `card-due:${card.id}:${date}`.
8. **Orden determinista:**
   - `days` ordenados ascendentemente por `date` (`YYYY-MM-DD`), incluyendo solo días con al menos 1 evento.
   - `events` dentro de cada día ordenados por prioridad:
     1. `RECURRING` vencido (`isOverdue: true`)
     2. `RECURRING` pendiente (`isOverdue: false`)
     3. `CARD_DUE`
     4. `CARD_CLOSING`
     5. `TRANSACTION`
     Desempate determinista ascendente por `id`.

---

## 3. Respuesta `200 OK` (`CalendarMonthResponse`)

```json
{
  "month": "2026-03",
  "fromDate": "2026-03-01",
  "toDate": "2026-03-31",
  "todayLima": "2026-03-15",
  "summary": {
    "byCurrency": [
      {
        "currency": "PEN",
        "executed": {
          "income": "1000.00",
          "expenseGross": "300.00",
          "refunds": "50.00",
          "expenseNet": "250.00",
          "net": "750.00",
          "transactionCount": 4
        },
        "pending": {
          "income": "0.00",
          "expense": "80.00",
          "net": "-80.00",
          "recurringCount": 1,
          "overdueCount": 0
        }
      }
    ]
  },
  "days": [
    {
      "date": "2026-03-15",
      "isToday": true,
      "totalsByCurrency": [
        {
          "currency": "PEN",
          "executed": {
            "income": "0.00",
            "expenseGross": "0.00",
            "refunds": "0.00",
            "expenseNet": "0.00",
            "net": "0.00",
            "transactionCount": 0
          },
          "pending": {
            "income": "0.00",
            "expense": "80.00",
            "net": "-80.00",
            "recurringCount": 1,
            "overdueCount": 0
          }
        }
      ],
      "events": [
        {
          "kind": "RECURRING",
          "id": "occ:44444444-4444-4444-8444-444444444444",
          "occurrenceId": "44444444-4444-4444-8444-444444444444",
          "ruleId": "55555555-5555-4555-8555-555555555555",
          "date": "2026-03-15",
          "currency": "PEN",
          "amount": "80.00",
          "recurringKind": "EXPENSE",
          "title": "Internet fibra",
          "isOverdue": false,
          "isProjected": false,
          "categoryId": "33333333-3333-4333-8333-333333333333",
          "categoryName": "Servicios",
          "categoryColor": "#0ea5e9",
          "categoryIcon": "wifi"
        }
      ]
    }
  ]
}
```

## 4. Errores estándar

| Código HTTP | Motivo |
| --- | --- |
| `400 Bad Request` | `month` inválido (fuera de `YYYY-MM` o mes `00`/`13`) o parámetro query no permitido |
| `401 Unauthorized` | Cookie JWT ausente, expirada o inválida |
