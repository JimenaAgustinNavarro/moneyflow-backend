import { CARD_VALIDATION } from '../contracts/cards.contract';
import { formatMoney, parseMoney } from '../decimal/decimal.util';
import { calculateCardBillingCycle } from './card-cycle.util';
import { assertValidGregorianDate } from './lima-date.util';

const POSITIVE_MONEY_REGEX = /^\d{1,12}(\.\d{1,2})?$/;

export interface BuildCardInstallmentScheduleParams {
  totalAmount: string;
  installmentsCount: number;
  occurredOn: string; // YYYY-MM-DD (America/Lima)
  billingCloseDay: number; // 1..28
  paymentDueDay: number; // 1..28
}

export interface CardInstallmentScheduleItem {
  installmentNumber: number;
  totalInstallments: number;
  amount: string; // exact DECIMAL(14,2) string "0.00"
  billingStart: string; // YYYY-MM-DD
  billingEnd: string; // YYYY-MM-DD
  paymentDueDate: string; // YYYY-MM-DD
}

function formatCents(cents: bigint): string {
  const whole = cents / 100n;
  const fraction = cents % 100n;
  return `${whole.toString()}.${fraction.toString().padStart(2, '0')}`;
}

function addCalendarMonths(
  year: number,
  month: number,
  deltaMonths: number,
): { year: number; month: number } {
  const totalMonths = year * 12 + (month - 1) + deltaMonths;
  return {
    year: Math.floor(totalMonths / 12),
    month: (totalMonths % 12) + 1,
  };
}

function formatIsoDate(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Splits a positive monetary amount across N installments without TEA using exact
 * integer cents (BigInt). Remainder cents are distributed equitably (+0.01)
 * across the first `rem` installments so the exact sum equals `totalAmount`
 * and the maximum difference between any two installments is 0.01.
 */
export function splitInstallmentAmounts(totalAmount: string, installmentsCount: number): string[] {
  if (typeof totalAmount !== 'string' || !POSITIVE_MONEY_REGEX.test(totalAmount.trim())) {
    throw new Error('totalAmount must be a positive decimal string with up to 2 decimal places');
  }

  if (
    !Number.isInteger(installmentsCount) ||
    installmentsCount < CARD_VALIDATION.INSTALLMENTS_MIN ||
    installmentsCount > CARD_VALIDATION.INSTALLMENTS_MAX
  ) {
    throw new Error(
      `installmentsCount must be an integer between ${CARD_VALIDATION.INSTALLMENTS_MIN} and ${CARD_VALIDATION.INSTALLMENTS_MAX}`,
    );
  }

  const normalizedAmount = formatMoney(totalAmount.trim());
  const parsed = parseMoney(normalizedAmount);
  if (parsed.lessThanOrEqualTo(0)) {
    throw new Error('totalAmount must be greater than 0.00');
  }

  const totalCents = BigInt(parsed.times(100).toFixed(0));
  const countBigInt = BigInt(installmentsCount);

  if (totalCents < countBigInt) {
    throw new Error('Amount must be at least 0.01 per installment');
  }

  const baseCents = totalCents / countBigInt;
  const remainderCents = totalCents % countBigInt;

  const amounts: string[] = [];
  for (let index = 0; index < installmentsCount; index += 1) {
    const installmentCents = BigInt(index) < remainderCents ? baseCents + 1n : baseCents;
    amounts.push(formatCents(installmentCents));
  }

  return amounts;
}

/**
 * Builds the deterministic installment schedule (amounts + billing cycles) for
 * a credit card purchase in America/Lima, reusing `calculateCardBillingCycle`.
 */
export function buildCardInstallmentSchedule(
  params: BuildCardInstallmentScheduleParams,
): CardInstallmentScheduleItem[] {
  const { totalAmount, installmentsCount, occurredOn, billingCloseDay, paymentDueDay } = params;

  assertValidGregorianDate(occurredOn);

  const amounts = splitInstallmentAmounts(totalAmount, installmentsCount);
  const firstCycle = calculateCardBillingCycle({
    referenceDateLima: occurredOn,
    billingCloseDay,
    paymentDueDay,
  }).currentCycle;

  const [firstCloseYearStr, firstCloseMonthStr] = firstCycle.billingEnd.split('-');
  const firstCloseYear = Number(firstCloseYearStr);
  const firstCloseMonth = Number(firstCloseMonthStr);

  const schedule: CardInstallmentScheduleItem[] = [];

  for (let index = 0; index < installmentsCount; index += 1) {
    const cycle =
      index === 0
        ? firstCycle
        : (() => {
            const { year, month } = addCalendarMonths(firstCloseYear, firstCloseMonth, index);
            const referenceDateLima = formatIsoDate(year, month, billingCloseDay);
            return calculateCardBillingCycle({
              referenceDateLima,
              billingCloseDay,
              paymentDueDay,
            }).currentCycle;
          })();

    schedule.push({
      installmentNumber: index + 1,
      totalInstallments: installmentsCount,
      amount: amounts[index],
      billingStart: cycle.billingStart,
      billingEnd: cycle.billingEnd,
      paymentDueDate: cycle.paymentDueDate,
    });
  }

  return schedule;
}
