import { GoalView } from '../contracts/goals.contract';
import { computeGoalMetrics, computeGoalTotalsByCurrency } from './goal-metrics.util';

describe('goal-metrics.util', () => {
  const baseNow = new Date('2026-12-02T15:00:00.000Z'); // 2026-12-02 10:00 America/Lima

  it('clamps negative fund balances to 0.00 and computes remaining and monthly suggestion accurately', () => {
    const result = computeGoalMetrics('1000.00', '-150.25', '2026-12-31', 'ACTIVE', baseNow);

    expect(result).toEqual({
      currentAmount: '0.00',
      remainingAmount: '1000.00',
      exceededAmount: '0.00',
      progressPercent: '0.00',
      monthlySuggestedAmount: '1000.00',
      isOverdue: false,
    });
  });

  it('computes exceededAmount and uncapped progressPercent > 100% with monthlySuggestedAmount 0.00 and isOverdue false even if targetDate is in the past', () => {
    const result = computeGoalMetrics('500.00', '625.50', '2026-11-01', 'ACTIVE', baseNow);

    expect(result).toEqual({
      currentAmount: '625.50',
      remainingAmount: '0.00',
      exceededAmount: '125.50',
      progressPercent: '125.10',
      monthlySuggestedAmount: '0.00',
      isOverdue: false,
    });
  });

  it('uses monthsRemaining = 1 when targetDate falls in the current America/Lima month', () => {
    const result = computeGoalMetrics('1200.00', '350.00', '2026-12-02', 'ACTIVE', baseNow);

    expect(result).toEqual({
      currentAmount: '350.00',
      remainingAmount: '850.00',
      exceededAmount: '0.00',
      progressPercent: '29.17',
      monthlySuggestedAmount: '850.00',
      isOverdue: false,
    });
  });

  it('computes multi-month cross-year monthlySuggestedAmount using ROUND_HALF_UP including .005 tie-breaking', () => {
    const threeMonths = computeGoalMetrics('1000.00', '0.00', '2027-02-15', 'ACTIVE', baseNow);
    expect(threeMonths.monthlySuggestedAmount).toBe('333.33');
    expect(threeMonths.isOverdue).toBe(false);

    const halfUpTie = computeGoalMetrics('100.01', '0.00', '2027-01-10', 'ACTIVE', baseNow);
    expect(halfUpTie.monthlySuggestedAmount).toBe('50.01');
    expect(halfUpTie.isOverdue).toBe(false);
  });

  it('evaluates targetDate overdue boundaries strictly in America/Lima during the 19:00-23:59 local window', () => {
    // 2026-12-03T02:30:00.000Z === 2026-12-02 21:30:00 America/Lima (todayLima = 2026-12-02)
    const lateNightLima = new Date('2026-12-03T02:30:00.000Z');

    const dueTodayLima = computeGoalMetrics(
      '400.00',
      '100.00',
      '2026-12-02',
      'ACTIVE',
      lateNightLima,
    );
    expect(dueTodayLima.isOverdue).toBe(false);
    expect(dueTodayLima.monthlySuggestedAmount).toBe('300.00');

    const overdueYesterdayLima = computeGoalMetrics(
      '400.00',
      '100.00',
      '2026-12-01',
      'ACTIVE',
      lateNightLima,
    );
    expect(overdueYesterdayLima.isOverdue).toBe(true);
    expect(overdueYesterdayLima.monthlySuggestedAmount).toBeNull();
  });

  it('returns null monthlySuggestedAmount and isOverdue false when targetDate is null', () => {
    const result = computeGoalMetrics('2500.00', '500.00', null, 'ACTIVE', baseNow);

    expect(result).toEqual({
      currentAmount: '500.00',
      remainingAmount: '2000.00',
      exceededAmount: '0.00',
      progressPercent: '20.00',
      monthlySuggestedAmount: null,
      isOverdue: false,
    });
  });

  it('always returns isOverdue false and monthlySuggestedAmount null for COMPLETED and ARCHIVED goals', () => {
    const completedPast = computeGoalMetrics(
      '1000.00',
      '600.00',
      '2026-10-01',
      'COMPLETED',
      baseNow,
    );
    expect(completedPast.isOverdue).toBe(false);
    expect(completedPast.monthlySuggestedAmount).toBeNull();
    expect(completedPast.remainingAmount).toBe('400.00');

    const archivedPast = computeGoalMetrics(
      '1000.00',
      '1000.00',
      '2026-10-01',
      'ARCHIVED',
      baseNow,
    );
    expect(archivedPast.isOverdue).toBe(false);
    expect(archivedPast.monthlySuggestedAmount).toBeNull();
    expect(archivedPast.progressPercent).toBe('100.00');
  });

  it('rejects non-positive targetAmount and invalid Gregorian targetDate (e.g. 2026-02-31)', () => {
    expect(() => computeGoalMetrics('0.00', '10.00', null, 'ACTIVE', baseNow)).toThrow(
      'Goal targetAmount must be greater than 0',
    );
    expect(() => computeGoalMetrics('-5.00', '10.00', null, 'ACTIVE', baseNow)).toThrow(
      'Goal targetAmount must be greater than 0',
    );
    expect(() => computeGoalMetrics('500.00', '10.00', '2026-02-31', 'ACTIVE', baseNow)).toThrow(
      'Invalid Gregorian calendar date: "2026-02-31"',
    );
  });

  it('aggregates totalsByCurrency strictly ordered PEN -> USD summing ONLY ACTIVE goals without double-counting historical goals on the same fund', () => {
    const makeGoal = (overrides: Partial<GoalView>): GoalView => ({
      id: '00000000-0000-4000-8000-000000000001',
      fundId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      fundName: 'Ahorro PEN',
      fundType: 'SAVINGS',
      fundColor: null,
      fundIcon: null,
      fundIsArchived: false,
      currency: 'PEN',
      name: 'Meta',
      targetAmount: '1000.00',
      currentAmount: '400.00',
      remainingAmount: '600.00',
      exceededAmount: '0.00',
      progressPercent: '40.00',
      targetDate: '2027-01-31',
      monthlySuggestedAmount: '300.00',
      isOverdue: false,
      notes: null,
      status: 'ACTIVE',
      completedAt: null,
      archivedAt: null,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
      ...overrides,
    });

    const goals: GoalView[] = [
      // USD goal placed first in input to verify PEN -> USD output ordering
      makeGoal({
        id: '00000000-0000-4000-8000-000000000010',
        fundId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        fundName: 'Ahorro USD',
        currency: 'USD',
        targetAmount: '500.00',
        currentAmount: '600.00',
        remainingAmount: '0.00',
        exceededAmount: '100.00',
        progressPercent: '120.00',
        status: 'ACTIVE',
      }),
      // PEN ACTIVE goal on fund A
      makeGoal({
        id: '00000000-0000-4000-8000-000000000001',
        fundId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        currency: 'PEN',
        targetAmount: '1000.00',
        currentAmount: '400.00',
        remainingAmount: '600.00',
        exceededAmount: '0.00',
        status: 'ACTIVE',
      }),
      // Historical ARCHIVED goal on the SAME fund A (must NOT be double-counted in amounts)
      makeGoal({
        id: '00000000-0000-4000-8000-000000000002',
        fundId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        currency: 'PEN',
        targetAmount: '800.00',
        currentAmount: '400.00',
        remainingAmount: '400.00',
        exceededAmount: '0.00',
        monthlySuggestedAmount: null,
        status: 'ARCHIVED',
      }),
      // Historical COMPLETED goal on PEN (must NOT be double-counted in amounts)
      makeGoal({
        id: '00000000-0000-4000-8000-000000000003',
        fundId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
        currency: 'PEN',
        targetAmount: '2000.00',
        currentAmount: '2000.00',
        remainingAmount: '0.00',
        exceededAmount: '0.00',
        monthlySuggestedAmount: null,
        status: 'COMPLETED',
      }),
    ];

    const totals = computeGoalTotalsByCurrency(goals);

    expect(totals).toEqual([
      {
        currency: 'PEN',
        totalTarget: '1000.00',
        totalCurrent: '400.00',
        totalRemaining: '600.00',
        totalExceeded: '0.00',
        progressPercent: '40.00',
        goalCount: 3,
        activeCount: 1,
        completedCount: 1,
        archivedCount: 1,
      },
      {
        currency: 'USD',
        totalTarget: '500.00',
        totalCurrent: '600.00',
        totalRemaining: '0.00',
        totalExceeded: '100.00',
        progressPercent: '120.00',
        goalCount: 1,
        activeCount: 1,
        completedCount: 0,
        archivedCount: 0,
      },
    ]);
  });
});
