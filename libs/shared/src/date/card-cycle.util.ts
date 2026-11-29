/**
 * Motor determinista de ciclo de facturación para tarjetas de crédito.
 *
 * Reglas de negocio (America/Lima):
 * - El ciclo de facturación cierra el día `billingCloseDay` de cada mes.
 * - Si `paymentDueDay > billingCloseDay`  → la fecha límite de pago cae en el
 *   MISMO MES que el cierre.
 * - Si `paymentDueDay <= billingCloseDay` → la fecha límite de pago cae en el
 *   MES SIGUIENTE al cierre (incluye el caso `===` y el cruce Dic → Ene).
 * - Ambos días se clampean al último día válido del mes destino (manejo de
 *   febrero bisiesto/no bisiesto y meses de 30 días).
 * - `nextPaymentDueDate` toma `previousCycle.paymentDueDate` cuando ésa fecha
 *   es >= `referenceDateLima`, de lo contrario avanza al ciclo siguiente.
 *
 * Prohibido: toISOString().slice(0,10), new Date().setHours(), getUTCDay().
 */

import { assertValidGregorianDate, getLimaToday } from './lima-date.util';
import { addDaysToIsoDate, getDaysInGregorianMonth } from './recurring-schedule.util';

// ---------------------------------------------------------------------------
// Helpers internos
// ---------------------------------------------------------------------------

function clampDay(year: number, month: number, day: number): number {
  return Math.min(day, getDaysInGregorianMonth(year, month));
}

function formatIso(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function parseIso(dateStr: string): { year: number; month: number; day: number } {
  assertValidGregorianDate(dateStr);
  const [y, m, d] = dateStr.split('-').map(Number);
  return { year: y, month: m, day: d };
}

function addMonths(year: number, month: number, delta: number): { year: number; month: number } {
  // month is 1-based
  const totalMonths = year * 12 + (month - 1) + delta;
  const newYear = Math.floor(totalMonths / 12);
  const newMonth = (totalMonths % 12) + 1;
  return { year: newYear, month: newMonth };
}

// ---------------------------------------------------------------------------
// Tipos públicos
// ---------------------------------------------------------------------------

export interface CardCyclePeriodResult {
  billingStart: string; // YYYY-MM-DD
  billingEnd: string; // YYYY-MM-DD
  paymentDueDate: string; // YYYY-MM-DD
}

export interface CalculateCardBillingCycleParams {
  referenceDateLima: string; // YYYY-MM-DD  — fecha de referencia en hora Lima
  billingCloseDay: number; // 1..28
  paymentDueDay: number; // 1..28
}

export interface CalculateCardBillingCycleResult {
  referenceDateLima: string;
  currentCycle: CardCyclePeriodResult;
  nextCycle: CardCyclePeriodResult;
  nextPaymentDueDate: string;
}

// ---------------------------------------------------------------------------
// Lógica de ciclo
// ---------------------------------------------------------------------------

/**
 * Construye un período de ciclo dado un mes de cierre (año+mes 1-based).
 *
 * billingEnd  = clamp(billingCloseDay, año_cierre, mes_cierre)
 * billingStart = día siguiente al cierre del período anterior
 * paymentDueDate:
 *   - Si paymentDueDay > billingCloseDay  → mismo mes del cierre
 *   - Si paymentDueDay <= billingCloseDay → mes siguiente al cierre
 */
function buildCyclePeriod(
  closeYear: number,
  closeMonth: number,
  billingCloseDay: number,
  paymentDueDay: number,
): CardCyclePeriodResult {
  const closeDay = clampDay(closeYear, closeMonth, billingCloseDay);
  const billingEnd = formatIso(closeYear, closeMonth, closeDay);

  // billingStart = día siguiente al cierre del período anterior (mes anterior)
  const { year: prevYear, month: prevMonth } = addMonths(closeYear, closeMonth, -1);
  const prevCloseDay = clampDay(prevYear, prevMonth, billingCloseDay);
  const prevCloseDate = formatIso(prevYear, prevMonth, prevCloseDay);
  const billingStart = addDaysToIsoDate(prevCloseDate, 1);

  // paymentDueDate
  let dueYear: number;
  let dueMonth: number;
  if (paymentDueDay > billingCloseDay) {
    // vence en el mismo mes del cierre
    dueYear = closeYear;
    dueMonth = closeMonth;
  } else {
    // vence en el mes siguiente al cierre (incluye === y cruce Dic → Ene)
    const next = addMonths(closeYear, closeMonth, 1);
    dueYear = next.year;
    dueMonth = next.month;
  }
  const dueDay = clampDay(dueYear, dueMonth, paymentDueDay);
  const paymentDueDate = formatIso(dueYear, dueMonth, dueDay);

  return { billingStart, billingEnd, paymentDueDate };
}

/**
 * Determina en qué "mes de cierre" cae la fecha de referencia.
 * El ciclo del mes de cierre X cubre [ closeDay(X-1)+1 .. closeDay(X) ].
 * Si referenceDateLima > billingEnd del mes actual, avanzamos al siguiente.
 */
function resolveCurrentCloseMonth(
  ref: { year: number; month: number; day: number },
  billingCloseDay: number,
): { closeYear: number; closeMonth: number } {
  // Intenta con el mes del ref
  const closeDay = clampDay(ref.year, ref.month, billingCloseDay);

  if (ref.day <= closeDay) {
    // La referencia cae dentro del ciclo que cierra este mes
    return { closeYear: ref.year, closeMonth: ref.month };
  } else {
    // La referencia cae después del cierre de este mes → ciclo del mes siguiente
    const next = addMonths(ref.year, ref.month, 1);
    return { closeYear: next.year, closeMonth: next.month };
  }
}

/**
 * Calcula el ciclo de facturación actual y siguiente para una fecha de
 * referencia explícita en America/Lima.
 *
 * @param params.referenceDateLima  Fecha en Lima en formato YYYY-MM-DD
 * @param params.billingCloseDay    Día de cierre (1..28)
 * @param params.paymentDueDay      Día de pago (1..28)
 */
export function calculateCardBillingCycle(
  params: CalculateCardBillingCycleParams,
): CalculateCardBillingCycleResult {
  const { referenceDateLima, billingCloseDay, paymentDueDay } = params;

  assertValidGregorianDate(referenceDateLima);

  if (!Number.isInteger(billingCloseDay) || billingCloseDay < 1 || billingCloseDay > 28) {
    throw new Error(`billingCloseDay must be between 1 and 28, got: ${billingCloseDay}`);
  }
  if (!Number.isInteger(paymentDueDay) || paymentDueDay < 1 || paymentDueDay > 28) {
    throw new Error(`paymentDueDay must be between 1 and 28, got: ${paymentDueDay}`);
  }

  const ref = parseIso(referenceDateLima);

  // Ciclo actual
  const { closeYear, closeMonth } = resolveCurrentCloseMonth(ref, billingCloseDay);
  const currentCycle = buildCyclePeriod(closeYear, closeMonth, billingCloseDay, paymentDueDay);

  // Ciclo anterior (para no saltar vencimientos inminentes entre cierre anterior y su fecha límite)
  const { year: prevCloseYear, month: prevCloseMonth } = addMonths(closeYear, closeMonth, -1);
  const previousCycle = buildCyclePeriod(
    prevCloseYear,
    prevCloseMonth,
    billingCloseDay,
    paymentDueDay,
  );

  // Ciclo siguiente
  const { year: nextCloseYear, month: nextCloseMonth } = addMonths(closeYear, closeMonth, 1);
  const nextCycle = buildCyclePeriod(nextCloseYear, nextCloseMonth, billingCloseDay, paymentDueDay);

  // nextPaymentDueDate: si el vencimiento del ciclo anterior aún no pasó
  // (>= referenceDateLima), lo usamos; de lo contrario usamos el del ciclo actual.
  const nextPaymentDueDate =
    previousCycle.paymentDueDate >= referenceDateLima
      ? previousCycle.paymentDueDate
      : currentCycle.paymentDueDate;

  return {
    referenceDateLima,
    currentCycle,
    nextCycle,
    nextPaymentDueDate,
  };
}

export interface CalculateCardBillingCycleAtInstantParams {
  now?: Date;
  billingCloseDay: number;
  paymentDueDay: number;
}

/**
 * Calcula el ciclo de facturación usando `now` (o la fecha actual en Lima) como
 * referencia. Wrapper conveniente sobre `calculateCardBillingCycle`.
 */
export function calculateCardBillingCycleAtInstant(
  params: CalculateCardBillingCycleAtInstantParams,
): CalculateCardBillingCycleResult {
  const referenceDateLima = getLimaToday(params.now);
  return calculateCardBillingCycle({
    referenceDateLima,
    billingCloseDay: params.billingCloseDay,
    paymentDueDay: params.paymentDueDay,
  });
}
