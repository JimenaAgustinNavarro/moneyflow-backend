import Decimal from 'decimal.js';
import { FundCurrencyCode } from '../contracts/funds.contract';
import { GoalCurrencyTotalsView, GoalStatus, GoalView } from '../contracts/goals.contract';
import { assertValidGregorianDate, getLimaToday } from '../date/lima-date.util';
import { formatMoney, MoneyInput, parseMoney } from '../decimal/decimal.util';

const CURRENCY_DISPLAY_ORDER: readonly FundCurrencyCode[] = ['PEN', 'USD'];

export interface GoalMetricsResult {
  currentAmount: string;
  remainingAmount: string;
  exceededAmount: string;
  progressPercent: string;
  monthlySuggestedAmount: string | null;
  isOverdue: boolean;
}

/**
 * Computes exact savings goal progress and America/Lima schedule metrics using Decimal (ROUND_HALF_UP).
 * - Clamps negative fund balances to "0.00".
 * - Does not cap progressPercent in backend.
 * - For non-ACTIVE goals (COMPLETED/ARCHIVED), always returns isOverdue = false and monthlySuggestedAmount = null.
 */
export function computeGoalMetrics(
  targetAmountInput: MoneyInput,
  rawFundBalanceInput: MoneyInput,
  targetDate: string | null,
  status: GoalStatus,
  now: Date = new Date(),
): GoalMetricsResult {
  const target = parseMoney(targetAmountInput);
  if (target.lessThanOrEqualTo(0)) {
    throw new Error('Goal targetAmount must be greater than 0');
  }

  if (targetDate !== null) {
    assertValidGregorianDate(targetDate);
  }

  const rawBalance = parseMoney(rawFundBalanceInput);
  const current = rawBalance.isNegative() ? new Decimal(0) : rawBalance;

  const remaining = target.minus(current);
  const exceeded = current.minus(target);

  const currentAmount = formatMoney(current);
  const remainingAmount = remaining.isNegative() ? '0.00' : formatMoney(remaining);
  const exceededAmount = exceeded.isNegative() ? '0.00' : formatMoney(exceeded);
  const progressPercent = formatMoney(current.times(100).dividedBy(target));

  if (status !== 'ACTIVE') {
    return {
      currentAmount,
      remainingAmount,
      exceededAmount,
      progressPercent,
      monthlySuggestedAmount: null,
      isOverdue: false,
    };
  }

  if (remainingAmount === '0.00') {
    return {
      currentAmount,
      remainingAmount,
      exceededAmount,
      progressPercent,
      monthlySuggestedAmount: '0.00',
      isOverdue: false,
    };
  }

  if (targetDate === null) {
    return {
      currentAmount,
      remainingAmount,
      exceededAmount,
      progressPercent,
      monthlySuggestedAmount: null,
      isOverdue: false,
    };
  }

  const todayLima = getLimaToday(now);
  if (targetDate < todayLima) {
    return {
      currentAmount,
      remainingAmount,
      exceededAmount,
      progressPercent,
      monthlySuggestedAmount: null,
      isOverdue: true,
    };
  }

  const [currentYearStr, currentMonthStr] = todayLima.split('-');
  const [targetYearStr, targetMonthStr] = targetDate.split('-');
  const currentYear = Number(currentYearStr);
  const currentMonth = Number(currentMonthStr);
  const targetYear = Number(targetYearStr);
  const targetMonth = Number(targetMonthStr);

  const monthsRemaining = Math.max(
    1,
    (targetYear - currentYear) * 12 + (targetMonth - currentMonth) + 1,
  );

  const monthlySuggestedAmount = formatMoney(remaining.dividedBy(monthsRemaining));

  return {
    currentAmount,
    remainingAmount,
    exceededAmount,
    progressPercent,
    monthlySuggestedAmount,
    isOverdue: false,
  };
}

/**
 * Aggregates per-currency goal totals strictly ordered PEN -> USD without mixing currencies.
 * Monetary sums (totalTarget, totalCurrent, totalRemaining, totalExceeded, progressPercent)
 * include ONLY ACTIVE goals to prevent double-counting historical COMPLETED/ARCHIVED goals
 * linked to the same fund, while counts reflect all goals in the list.
 */
export function computeGoalTotalsByCurrency(
  goals: ReadonlyArray<GoalView>,
): GoalCurrencyTotalsView[] {
  const result: GoalCurrencyTotalsView[] = [];

  for (const currency of CURRENCY_DISPLAY_ORDER) {
    const items = goals.filter((item) => item.currency === currency);
    if (items.length === 0) {
      continue;
    }

    let totalTarget = new Decimal(0);
    let totalCurrent = new Decimal(0);
    let totalRemaining = new Decimal(0);
    let totalExceeded = new Decimal(0);
    let activeCount = 0;
    let completedCount = 0;
    let archivedCount = 0;

    for (const item of items) {
      if (item.status === 'ACTIVE') {
        activeCount += 1;
        totalTarget = totalTarget.plus(parseMoney(item.targetAmount));
        totalCurrent = totalCurrent.plus(parseMoney(item.currentAmount));
        totalRemaining = totalRemaining.plus(parseMoney(item.remainingAmount));
        totalExceeded = totalExceeded.plus(parseMoney(item.exceededAmount));
      } else if (item.status === 'COMPLETED') {
        completedCount += 1;
      } else if (item.status === 'ARCHIVED') {
        archivedCount += 1;
      }
    }

    const progressPercent = totalTarget.greaterThan(0)
      ? formatMoney(totalCurrent.times(100).dividedBy(totalTarget))
      : '0.00';

    result.push({
      currency,
      totalTarget: formatMoney(totalTarget),
      totalCurrent: formatMoney(totalCurrent),
      totalRemaining: formatMoney(totalRemaining),
      totalExceeded: formatMoney(totalExceeded),
      progressPercent,
      goalCount: items.length,
      activeCount,
      completedCount,
      archivedCount,
    });
  }

  return result;
}
