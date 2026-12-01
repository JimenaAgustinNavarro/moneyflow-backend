import { BudgetView } from '../contracts/budgets.contract';
import {
  computeBudgetMetrics,
  computeBudgetTotalsByCurrency,
  getGregorianMonthDateBounds,
  getPreviousYearMonth,
  isValidYearMonth,
  resolveBudgetYearMonth,
  toLimaCalendarDateUtc,
} from './budget-metrics.util';

describe('budget-metrics.util (MF-028-01)', () => {
  it('validates YYYY-MM format and computes exact Gregorian bounds for leap and non-leap months', () => {
    expect(isValidYearMonth('2026-01')).toBe(true);
    expect(isValidYearMonth('2026-12')).toBe(true);
    expect(isValidYearMonth('2026-00')).toBe(false);
    expect(isValidYearMonth('2026-13')).toBe(false);
    expect(isValidYearMonth('2026-3')).toBe(false);

    expect(getGregorianMonthDateBounds('2024-02')).toEqual({
      fromDate: '2024-02-01',
      toDate: '2024-02-29',
    });
    expect(getGregorianMonthDateBounds('2026-02')).toEqual({
      fromDate: '2026-02-01',
      toDate: '2026-02-28',
    });
    expect(getGregorianMonthDateBounds('2026-03')).toEqual({
      fromDate: '2026-03-01',
      toDate: '2026-03-31',
    });
    expect(toLimaCalendarDateUtc('2026-03-01').toISOString()).toBe('2026-03-01T00:00:00.000Z');
  });

  it('computes previous yearMonth across year boundary (2026-01 -> 2025-12)', () => {
    expect(getPreviousYearMonth('2026-01')).toBe('2025-12');
    expect(getPreviousYearMonth('2026-03')).toBe('2026-02');
  });

  it('resolves default yearMonth in America/Lima during 19:00-23:59 UTC-5 window without UTC rollover', () => {
    const lateNightLimaUtc = new Date('2026-04-01T03:30:00.000Z');
    expect(resolveBudgetYearMonth(undefined, lateNightLimaUtc)).toBe('2026-03');
  });

  it('evaluates exact alertStatus boundaries without floats for 79.99, 80.00, 100.00, and 100.01', () => {
    expect(computeBudgetMetrics('100.00', '79.99', 80)).toEqual({
      spentAmount: '79.99',
      remainingAmount: '20.01',
      exceededAmount: '0.00',
      usagePercent: '79.99',
      alertStatus: 'OK',
    });

    expect(computeBudgetMetrics('100.00', '80.00', 80)).toEqual({
      spentAmount: '80.00',
      remainingAmount: '20.00',
      exceededAmount: '0.00',
      usagePercent: '80.00',
      alertStatus: 'WARNING',
    });

    expect(computeBudgetMetrics('100.00', '100.00', 80)).toEqual({
      spentAmount: '100.00',
      remainingAmount: '0.00',
      exceededAmount: '0.00',
      usagePercent: '100.00',
      alertStatus: 'WARNING',
    });

    expect(computeBudgetMetrics('100.00', '100.01', 80)).toEqual({
      spentAmount: '100.01',
      remainingAmount: '0.00',
      exceededAmount: '0.01',
      usagePercent: '100.01',
      alertStatus: 'EXCEEDED',
    });
  });

  it('floors negative net spentAmount at 0.00 when refunds exceed expenses', () => {
    expect(computeBudgetMetrics('200.00', '-50.00', 80)).toEqual({
      spentAmount: '0.00',
      remainingAmount: '200.00',
      exceededAmount: '0.00',
      usagePercent: '0.00',
      alertStatus: 'OK',
    });
  });

  it('aggregates totalsByCurrency with mixed PEN budgets (1 OK + 1 EXCEEDED) and keeps PEN before USD', () => {
    const baseMeta = {
      categoryColor: '#334155',
      categoryIcon: 'utensils',
      categoryIsArchived: false,
      yearMonth: '2026-03',
      alertThresholdPercent: 80,
      createdAt: '2026-03-01T05:00:00.000Z',
      updatedAt: '2026-03-01T05:00:00.000Z',
    };

    const budgets: BudgetView[] = [
      {
        ...baseMeta,
        id: 'b-usd-1',
        categoryId: 'c-usd',
        categoryName: 'Suscripciones',
        currency: 'USD',
        amount: '100.00',
        spentAmount: '85.00',
        remainingAmount: '15.00',
        exceededAmount: '0.00',
        usagePercent: '85.00',
        alertStatus: 'WARNING',
      },
      {
        ...baseMeta,
        id: 'b-pen-ok',
        categoryId: 'c-pen-1',
        categoryName: 'Alimentación',
        currency: 'PEN',
        amount: '500.00',
        spentAmount: '200.00',
        remainingAmount: '300.00',
        exceededAmount: '0.00',
        usagePercent: '40.00',
        alertStatus: 'OK',
      },
      {
        ...baseMeta,
        id: 'b-pen-exceeded',
        categoryId: 'c-pen-2',
        categoryName: 'Transporte',
        currency: 'PEN',
        amount: '100.00',
        spentAmount: '150.00',
        remainingAmount: '0.00',
        exceededAmount: '50.00',
        usagePercent: '150.00',
        alertStatus: 'EXCEEDED',
      },
    ];

    expect(computeBudgetTotalsByCurrency(budgets)).toEqual([
      {
        currency: 'PEN',
        totalBudgeted: '600.00',
        totalSpent: '350.00',
        totalRemaining: '250.00',
        totalExceeded: '0.00',
        usagePercent: '58.33',
        budgetCount: 2,
        warningCount: 0,
        exceededCount: 1,
      },
      {
        currency: 'USD',
        totalBudgeted: '100.00',
        totalSpent: '85.00',
        totalRemaining: '15.00',
        totalExceeded: '0.00',
        usagePercent: '85.00',
        budgetCount: 1,
        warningCount: 1,
        exceededCount: 0,
      },
    ]);
  });
});
