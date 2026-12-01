import Decimal from 'decimal.js';
import {
  BUDGET_VALIDATION,
  BudgetAlertStatus,
  BudgetCurrencyTotalsView,
  BudgetView,
} from '../contracts/budgets.contract';
import { FundCurrencyCode } from '../contracts/funds.contract';
import { getLimaCurrentMonth } from '../date/lima-date.util';
import { formatMoney, MoneyInput, parseMoney } from '../decimal/decimal.util';

const CURRENCY_DISPLAY_ORDER: readonly FundCurrencyCode[] = ['PEN', 'USD'];

export interface BudgetMetricsResult {
  spentAmount: string;
  remainingAmount: string;
  exceededAmount: string;
  usagePercent: string;
  alertStatus: BudgetAlertStatus;
}

/**
 * Validates that a string strictly matches "YYYY-MM" with month 01..12.
 */
export function isValidYearMonth(value: string): boolean {
  return BUDGET_VALIDATION.YEAR_MONTH_REGEX.test(value);
}

/**
 * Resolves the target "YYYY-MM" in America/Lima when omitted.
 */
export function resolveBudgetYearMonth(yearMonth?: string, now: Date = new Date()): string {
  if (yearMonth === undefined) {
    return getLimaCurrentMonth(now);
  }
  const trimmed = yearMonth.trim();
  if (!isValidYearMonth(trimmed)) {
    throw new Error(`Invalid yearMonth "${yearMonth}"; expected YYYY-MM`);
  }
  return trimmed;
}

/**
 * Returns the inclusive Gregorian calendar bounds [fromDate, toDate] for a "YYYY-MM" month.
 */
export function getGregorianMonthDateBounds(yearMonth: string): {
  fromDate: string;
  toDate: string;
} {
  if (!isValidYearMonth(yearMonth)) {
    throw new Error(`Invalid yearMonth "${yearMonth}"; expected YYYY-MM`);
  }

  const [yearPart, monthPart] = yearMonth.split('-');
  const year = Number(yearPart);
  const month = Number(monthPart);
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const dayPart = String(lastDay).padStart(2, '0');

  return {
    fromDate: `${yearMonth}-01`,
    toDate: `${yearMonth}-${dayPart}`,
  };
}

/**
 * Converts a business calendar date ("YYYY-MM-DD") to UTC midnight Date for Prisma @db.Date queries.
 */
export function toLimaCalendarDateUtc(limaDateStr: string): Date {
  return new Date(`${limaDateStr}T00:00:00.000Z`);
}

/**
 * Computes the immediately preceding calendar month ("YYYY-MM") crossing year boundaries cleanly.
 */
export function getPreviousYearMonth(yearMonth: string): string {
  if (!isValidYearMonth(yearMonth)) {
    throw new Error(`Invalid yearMonth "${yearMonth}"; expected YYYY-MM`);
  }

  const [yearPart, monthPart] = yearMonth.split('-');
  const year = Number(yearPart);
  const month = Number(monthPart);

  if (month === 1) {
    return `${String(year - 1).padStart(4, '0')}-12`;
  }

  return `${String(year).padStart(4, '0')}-${String(month - 1).padStart(2, '0')}`;
}

/**
 * Computes exact budget metrics using Decimal arithmetic (ROUND_HALF_UP) and cross-multiplication
 * for alertStatus boundaries without floating-point rounding drift.
 */
export function computeBudgetMetrics(
  amountInput: MoneyInput,
  rawNetSpentInput: MoneyInput,
  alertThresholdPercent: number,
): BudgetMetricsResult {
  const limit = parseMoney(amountInput);
  if (limit.lessThanOrEqualTo(0)) {
    throw new Error('Budget amount must be greater than 0');
  }

  if (
    !Number.isInteger(alertThresholdPercent) ||
    alertThresholdPercent < BUDGET_VALIDATION.THRESHOLD_MIN ||
    alertThresholdPercent > BUDGET_VALIDATION.THRESHOLD_MAX
  ) {
    throw new Error(
      `alertThresholdPercent must be an integer between ${BUDGET_VALIDATION.THRESHOLD_MIN} and ${BUDGET_VALIDATION.THRESHOLD_MAX}`,
    );
  }

  const rawNet = parseMoney(rawNetSpentInput);
  const spent = rawNet.isNegative() ? new Decimal(0) : rawNet;

  const remaining = limit.minus(spent);
  const exceeded = spent.minus(limit);

  const usagePercent = formatMoney(spent.times(100).dividedBy(limit));

  let alertStatus: BudgetAlertStatus = 'OK';
  if (spent.greaterThan(limit)) {
    alertStatus = 'EXCEEDED';
  } else if (spent.times(100).greaterThanOrEqualTo(limit.times(alertThresholdPercent))) {
    alertStatus = 'WARNING';
  }

  return {
    spentAmount: formatMoney(spent),
    remainingAmount: remaining.isNegative() ? '0.00' : formatMoney(remaining),
    exceededAmount: exceeded.isNegative() ? '0.00' : formatMoney(exceeded),
    usagePercent,
    alertStatus,
  };
}

/**
 * Aggregates per-currency totals strictly separated (PEN first, USD second).
 */
export function computeBudgetTotalsByCurrency(
  budgets: ReadonlyArray<BudgetView>,
): BudgetCurrencyTotalsView[] {
  const result: BudgetCurrencyTotalsView[] = [];

  for (const currency of CURRENCY_DISPLAY_ORDER) {
    const items = budgets.filter((item) => item.currency === currency);
    if (items.length === 0) {
      continue;
    }

    let totalBudgeted = new Decimal(0);
    let totalSpent = new Decimal(0);
    let warningCount = 0;
    let exceededCount = 0;

    for (const item of items) {
      totalBudgeted = totalBudgeted.plus(parseMoney(item.amount));
      totalSpent = totalSpent.plus(parseMoney(item.spentAmount));

      if (item.alertStatus === 'WARNING') {
        warningCount += 1;
      } else if (item.alertStatus === 'EXCEEDED') {
        exceededCount += 1;
      }
    }

    const totalRemaining = totalBudgeted.minus(totalSpent);
    const totalExceeded = totalSpent.minus(totalBudgeted);
    const usagePercent = totalBudgeted.greaterThan(0)
      ? formatMoney(totalSpent.times(100).dividedBy(totalBudgeted))
      : '0.00';

    result.push({
      currency,
      totalBudgeted: formatMoney(totalBudgeted),
      totalSpent: formatMoney(totalSpent),
      totalRemaining: totalRemaining.isNegative() ? '0.00' : formatMoney(totalRemaining),
      totalExceeded: totalExceeded.isNegative() ? '0.00' : formatMoney(totalExceeded),
      usagePercent,
      budgetCount: items.length,
      warningCount,
      exceededCount,
    });
  }

  return result;
}
