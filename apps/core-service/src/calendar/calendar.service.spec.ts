import { RpcException } from '@nestjs/microservices';
import { InternalAuthContext } from '@app/shared';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CalendarService } from './calendar.service';

const USER_A = '11111111-1111-4111-8111-111111111111';
const CAT_INCOME = '22222222-2222-4222-8222-222222222222';
const CAT_EXPENSE = '33333333-3333-4333-8333-333333333333';
const RULE_1 = '44444444-4444-4444-8444-444444444444';
const RULE_2 = '55555555-5555-4555-8555-555555555555';
const OCC_1 = '66666666-6666-4666-8666-666666666666';
const OCC_2 = '77777777-7777-4777-8777-777777777777';
const CARD_1 = '88888888-8888-4888-8888-888888888888';
const CARD_2 = '99999999-9999-4999-8999-999999999999';

function utcDate(isoDate: string): Date {
  return new Date(`${isoDate}T00:00:00.000Z`);
}

function makeAuthContext(userId: string | null = USER_A): InternalAuthContext {
  return {
    requestId: 'req-cal-1',
    userId,
    timestamp: Date.now(),
    signature: 'a'.repeat(64),
  };
}

interface PrismaCalendarMock {
  financialTransaction: { findMany: jest.Mock };
  recurringOccurrence: { findMany: jest.Mock };
  recurringRule: { findMany: jest.Mock };
  creditCard: { findMany: jest.Mock };
}

function createPrismaMock(): PrismaCalendarMock {
  return {
    financialTransaction: { findMany: jest.fn().mockResolvedValue([]) },
    recurringOccurrence: { findMany: jest.fn().mockResolvedValue([]) },
    recurringRule: { findMany: jest.fn().mockResolvedValue([]) },
    creditCard: { findMany: jest.fn().mockResolvedValue([]) },
  };
}

describe('CalendarService', () => {
  let prismaMock: PrismaCalendarMock;
  let service: CalendarService;

  beforeEach(() => {
    prismaMock = createPrismaMock();
    service = new CalendarService(prismaMock as unknown as PrismaService);
  });

  it('defaults to current America/Lima month during 19:00-23:59 Lima window (UTC next day) and marks isToday', async () => {
    // 2026-04-01T03:30:00Z === 2026-03-31 22:30:00 America/Lima
    const limaNightInstant = new Date('2026-04-01T03:30:00.000Z');
    prismaMock.financialTransaction.findMany.mockResolvedValue([
      {
        id: 'tx-night-1',
        type: 'EXPENSE',
        status: 'POSTED',
        amount: new Prisma.Decimal('45.50'),
        currency: 'PEN',
        occurredOn: utcDate('2026-03-31'),
        description: 'Cena tardía',
        categoryId: CAT_EXPENSE,
        category: { id: CAT_EXPENSE, name: 'Comida', color: '#ef4444', icon: 'utensils' },
      },
    ]);

    const result = await service.getCalendarMonth(makeAuthContext(), {}, limaNightInstant);

    expect(result.month).toBe('2026-03');
    expect(result.fromDate).toBe('2026-03-01');
    expect(result.toDate).toBe('2026-03-31');
    expect(result.todayLima).toBe('2026-03-31');
    expect(result.days).toHaveLength(1);
    expect(result.days[0].date).toBe('2026-03-31');
    expect(result.days[0].isToday).toBe(true);
    expect(result.days[0].events[0]).toMatchObject({
      kind: 'TRANSACTION',
      id: 'tx:tx-night-1',
      transactionId: 'tx-night-1',
      amount: '45.50',
    });
  });

  it('rejects invalid month formats with 400 Bad Request', async () => {
    for (const badMonth of ['2026-00', '2026-13', '2026-3', '2026-03-01', 'invalid', '']) {
      await expect(
        service.getCalendarMonth(makeAuthContext(), { month: badMonth }),
      ).rejects.toThrow(RpcException);

      try {
        await service.getCalendarMonth(makeAuthContext(), { month: badMonth });
      } catch (error) {
        expect(error).toBeInstanceOf(RpcException);
        expect((error as RpcException).getError()).toMatchObject({
          statusCode: 400,
          message: 'month must be in YYYY-MM format',
        });
      }
    }
  });

  it('rejects missing authenticated userId with 401 Unauthorized', async () => {
    const emptyCtx = makeAuthContext(null);

    try {
      await service.getCalendarMonth(emptyCtx, { month: '2026-03' });
      fail('Expected RpcException');
    } catch (error) {
      expect(error).toBeInstanceOf(RpcException);
      expect((error as RpcException).getError()).toMatchObject({
        statusCode: 401,
      });
    }
  });

  it('computes executed totals for INCOME, EXPENSE, REFUND and keeps TRANSFER, CARD_PAYMENT, ADJUSTMENT neutral', async () => {
    prismaMock.financialTransaction.findMany.mockResolvedValue([
      {
        id: 't1',
        type: 'INCOME',
        status: 'POSTED',
        amount: new Prisma.Decimal('1000.00'),
        currency: 'PEN',
        occurredOn: utcDate('2026-03-05'),
        description: 'Sueldo',
        categoryId: CAT_INCOME,
        category: { id: CAT_INCOME, name: 'Salario', color: '#22c55e', icon: 'wallet' },
      },
      {
        id: 't2',
        type: 'EXPENSE',
        status: 'POSTED',
        amount: new Prisma.Decimal('300.00'),
        currency: 'PEN',
        occurredOn: utcDate('2026-03-05'),
        description: 'Supermercado',
        categoryId: CAT_EXPENSE,
        category: { id: CAT_EXPENSE, name: 'Comida', color: '#ef4444', icon: 'cart' },
      },
      {
        id: 't3',
        type: 'REFUND',
        status: 'POSTED',
        amount: new Prisma.Decimal('50.00'),
        currency: 'PEN',
        occurredOn: utcDate('2026-03-05'),
        description: 'Devolución parcial',
        categoryId: CAT_EXPENSE,
        category: { id: CAT_EXPENSE, name: 'Comida', color: '#ef4444', icon: 'cart' },
      },
      {
        id: 't4',
        type: 'TRANSFER',
        status: 'POSTED',
        amount: new Prisma.Decimal('200.00'),
        currency: 'PEN',
        occurredOn: utcDate('2026-03-05'),
        description: 'Traspaso interno',
        categoryId: null,
        category: null,
      },
      {
        id: 't5',
        type: 'CARD_PAYMENT',
        status: 'POSTED',
        amount: new Prisma.Decimal('150.00'),
        currency: 'PEN',
        occurredOn: utcDate('2026-03-05'),
        description: 'Pago Visa',
        categoryId: null,
        category: null,
      },
      {
        id: 't6',
        type: 'ADJUSTMENT',
        status: 'POSTED',
        amount: new Prisma.Decimal('25.00'),
        currency: 'PEN',
        occurredOn: utcDate('2026-03-05'),
        description: 'Ajuste arqueo',
        categoryId: null,
        category: null,
      },
    ]);

    const result = await service.getCalendarMonth(
      makeAuthContext(),
      { month: '2026-03' },
      new Date('2026-03-10T15:00:00.000Z'),
    );

    expect(result.summary.byCurrency).toEqual([
      {
        currency: 'PEN',
        executed: {
          income: '1000.00',
          expenseGross: '300.00',
          refunds: '50.00',
          expenseNet: '250.00',
          net: '750.00',
          transactionCount: 6,
        },
        pending: {
          income: '0.00',
          expense: '0.00',
          net: '0.00',
          recurringCount: 0,
          overdueCount: 0,
        },
      },
    ]);
    expect(result.days[0].events).toHaveLength(6);
  });

  it('excludes VOIDED transactions, VOID reversal types, and PAID/SKIPPED recurring occurrences with zero double counting', async () => {
    // Ledger already filters status: POSTED, type: { not: VOID }; verify query args + PAID/SKIPPED exclusion
    prismaMock.financialTransaction.findMany.mockResolvedValue([
      {
        id: 'tx-paid-occ',
        type: 'EXPENSE',
        status: 'POSTED',
        amount: new Prisma.Decimal('100.00'),
        currency: 'PEN',
        occurredOn: utcDate('2026-03-10'),
        description: 'Alquiler pagado',
        categoryId: CAT_EXPENSE,
        category: { id: CAT_EXPENSE, name: 'Vivienda', color: '#3b82f6', icon: 'home' },
      },
    ]);

    prismaMock.recurringOccurrence.findMany.mockResolvedValue([
      {
        id: OCC_1,
        ruleId: RULE_1,
        scheduledDate: utcDate('2026-03-10'),
        expectedAmount: new Prisma.Decimal('100.00'),
        currency: 'PEN',
        status: 'PAID',
        rule: {
          id: RULE_1,
          name: 'Alquiler',
          kind: 'EXPENSE',
          categoryId: CAT_EXPENSE,
          category: { id: CAT_EXPENSE, name: 'Vivienda', color: '#3b82f6', icon: 'home' },
        },
      },
      {
        id: OCC_2,
        ruleId: RULE_2,
        scheduledDate: utcDate('2026-03-20'),
        expectedAmount: new Prisma.Decimal('60.00'),
        currency: 'PEN',
        status: 'SKIPPED',
        rule: {
          id: RULE_2,
          name: 'Gimnasio',
          kind: 'EXPENSE',
          categoryId: CAT_EXPENSE,
          category: { id: CAT_EXPENSE, name: 'Salud', color: '#10b981', icon: 'dumbbell' },
        },
      },
    ]);

    // Active rules exist for both RULE_1 and RULE_2 — neither PAID nor SKIPPED should be re-projected
    prismaMock.recurringRule.findMany.mockResolvedValue([
      {
        id: RULE_1,
        name: 'Alquiler',
        kind: 'EXPENSE',
        amount: new Prisma.Decimal('100.00'),
        currency: 'PEN',
        frequency: 'MONTHLY',
        startDate: utcDate('2026-01-10'),
        endDate: null,
        anchorDay: 10,
        categoryId: CAT_EXPENSE,
        category: { id: CAT_EXPENSE, name: 'Vivienda', color: '#3b82f6', icon: 'home' },
      },
      {
        id: RULE_2,
        name: 'Gimnasio',
        kind: 'EXPENSE',
        amount: new Prisma.Decimal('60.00'),
        currency: 'PEN',
        frequency: 'MONTHLY',
        startDate: utcDate('2026-01-20'),
        endDate: null,
        anchorDay: 20,
        categoryId: CAT_EXPENSE,
        category: { id: CAT_EXPENSE, name: 'Salud', color: '#10b981', icon: 'dumbbell' },
      },
    ]);

    const result = await service.getCalendarMonth(
      makeAuthContext(),
      { month: '2026-03' },
      new Date('2026-03-05T15:00:00.000Z'),
    );

    const txQueryArgs = (prismaMock.financialTransaction.findMany.mock.calls as unknown[][])[0][0];
    expect(txQueryArgs).toMatchObject({
      where: {
        userId: USER_A,
        status: 'POSTED',
        type: { not: 'VOID' },
      },
    });

    expect(result.days).toHaveLength(1);
    expect(result.days[0].date).toBe('2026-03-10');
    expect(result.days[0].events).toHaveLength(1);
    expect(result.days[0].events[0].kind).toBe('TRANSACTION');
    expect(result.summary.byCurrency[0].executed.expenseNet).toBe('100.00');
    expect(result.summary.byCurrency[0].pending).toEqual({
      income: '0.00',
      expense: '0.00',
      net: '0.00',
      recurringCount: 0,
      overdueCount: 0,
    });
  });

  it('separates PEN and USD totals strictly in executed vs pending without mixing currencies', async () => {
    prismaMock.financialTransaction.findMany.mockResolvedValue([
      {
        id: 'tx-usd',
        type: 'INCOME',
        status: 'POSTED',
        amount: new Prisma.Decimal('500.00'),
        currency: 'USD',
        occurredOn: utcDate('2026-03-10'),
        description: 'Freelance USD',
        categoryId: CAT_INCOME,
        category: { id: CAT_INCOME, name: 'Freelance', color: '#22c55e', icon: 'dollar' },
      },
      {
        id: 'tx-pen',
        type: 'EXPENSE',
        status: 'POSTED',
        amount: new Prisma.Decimal('120.25'),
        currency: 'PEN',
        occurredOn: utcDate('2026-03-10'),
        description: 'Luz',
        categoryId: CAT_EXPENSE,
        category: { id: CAT_EXPENSE, name: 'Servicios', color: '#f59e0b', icon: 'zap' },
      },
    ]);

    prismaMock.recurringOccurrence.findMany.mockResolvedValue([
      {
        id: OCC_1,
        ruleId: RULE_1,
        scheduledDate: utcDate('2026-03-18'),
        expectedAmount: new Prisma.Decimal('80.00'),
        currency: 'PEN',
        status: 'PENDING',
        rule: {
          id: RULE_1,
          name: 'Internet',
          kind: 'EXPENSE',
          categoryId: CAT_EXPENSE,
          category: { id: CAT_EXPENSE, name: 'Servicios', color: '#0ea5e9', icon: 'wifi' },
        },
      },
      {
        id: OCC_2,
        ruleId: RULE_2,
        scheduledDate: utcDate('2026-03-22'),
        expectedAmount: new Prisma.Decimal('120.00'),
        currency: 'USD',
        status: 'PENDING',
        rule: {
          id: RULE_2,
          name: 'Retainer USD',
          kind: 'INCOME',
          categoryId: CAT_INCOME,
          category: { id: CAT_INCOME, name: 'Freelance', color: '#22c55e', icon: 'dollar' },
        },
      },
    ]);

    const result = await service.getCalendarMonth(
      makeAuthContext(),
      { month: '2026-03' },
      new Date('2026-03-12T15:00:00.000Z'),
    );

    expect(result.summary.byCurrency.map((c) => c.currency)).toEqual(['PEN', 'USD']);
    expect(result.summary.byCurrency[0]).toEqual({
      currency: 'PEN',
      executed: {
        income: '0.00',
        expenseGross: '120.25',
        refunds: '0.00',
        expenseNet: '120.25',
        net: '-120.25',
        transactionCount: 1,
      },
      pending: {
        income: '0.00',
        expense: '80.00',
        net: '-80.00',
        recurringCount: 1,
        overdueCount: 0,
      },
    });
    expect(result.summary.byCurrency[1]).toEqual({
      currency: 'USD',
      executed: {
        income: '500.00',
        expenseGross: '0.00',
        refunds: '0.00',
        expenseNet: '0.00',
        net: '500.00',
        transactionCount: 1,
      },
      pending: {
        income: '120.00',
        expense: '0.00',
        net: '120.00',
        recurringCount: 1,
        overdueCount: 0,
      },
    });
  });

  it('projects future recurring rules read-only beyond 60-day horizon without duplicating materialized PAID/SKIPPED dates', async () => {
    prismaMock.recurringRule.findMany.mockResolvedValue([
      {
        id: RULE_1,
        name: 'Seguro anual/mensual',
        kind: 'EXPENSE',
        amount: new Prisma.Decimal('250.00'),
        currency: 'PEN',
        frequency: 'MONTHLY',
        startDate: utcDate('2026-01-31'),
        endDate: null,
        anchorDay: 31,
        categoryId: CAT_EXPENSE,
        category: { id: CAT_EXPENSE, name: 'Seguros', color: '#6366f1', icon: 'shield' },
      },
    ]);

    // Querying 2026-09 (6 months in the future, well beyond 60-day horizon; 30-day month -> clamped to 2026-09-30)
    const result = await service.getCalendarMonth(
      makeAuthContext(),
      { month: '2026-09' },
      new Date('2026-03-10T15:00:00.000Z'),
    );

    expect(result.days).toHaveLength(1);
    expect(result.days[0].date).toBe('2026-09-30');
    expect(result.days[0].events[0]).toEqual({
      kind: 'RECURRING',
      id: `proj:${RULE_1}:2026-09-30`,
      occurrenceId: null,
      ruleId: RULE_1,
      date: '2026-09-30',
      currency: 'PEN',
      amount: '250.00',
      recurringKind: 'EXPENSE',
      title: 'Seguro anual/mensual',
      isOverdue: false,
      isProjected: true,
      categoryId: CAT_EXPENSE,
      categoryName: 'Seguros',
      categoryColor: '#6366f1',
      categoryIcon: 'shield',
    });
  });

  it('marks past PENDING recurring occurrences as isOverdue (in parity with planning) and never invents unmaterialized past projections', async () => {
    prismaMock.recurringOccurrence.findMany.mockResolvedValue([
      {
        id: OCC_1,
        ruleId: RULE_1,
        scheduledDate: utcDate('2026-02-10'),
        expectedAmount: new Prisma.Decimal('90.00'),
        currency: 'PEN',
        status: 'PENDING',
        rule: {
          id: RULE_1,
          name: 'Plan pausado',
          kind: 'EXPENSE',
          categoryId: CAT_EXPENSE,
          category: { id: CAT_EXPENSE, name: 'Servicios', color: '#0ea5e9', icon: 'wifi' },
        },
      },
    ]);

    // Querying a past month (2026-02 when todayLima = 2026-03-15): recurringRule.findMany should not even be queried
    const result = await service.getCalendarMonth(
      makeAuthContext(),
      { month: '2026-02' },
      new Date('2026-03-15T15:00:00.000Z'),
    );

    expect(prismaMock.recurringRule.findMany).not.toHaveBeenCalled();
    expect(result.days).toHaveLength(1);
    expect(result.days[0].events[0]).toMatchObject({
      kind: 'RECURRING',
      id: `occ:${OCC_1}`,
      isOverdue: true,
      isProjected: false,
    });
    expect(result.summary.byCurrency[0].pending.overdueCount).toBe(1);
  });

  it('projects active credit cards CARD_CLOSING and CARD_DUE with feb 28/29, 30-day clamping and edge cases paymentDueDay=1 / billingCloseDay=1 without mutating monetary totals', async () => {
    prismaMock.creditCard.findMany.mockResolvedValue([
      {
        id: CARD_1,
        name: 'Visa Edge Due 1',
        issuer: 'BCP',
        lastFour: '1234',
        currency: 'PEN',
        billingCloseDay: 15,
        paymentDueDay: 1,
      },
      {
        id: CARD_2,
        name: 'MC Edge Close 1',
        issuer: 'Interbank',
        lastFour: '5678',
        currency: 'USD',
        billingCloseDay: 1,
        paymentDueDay: 10,
      },
    ]);

    // Non-leap Feb 2026 + Leap Feb 2028 check with recurring anchorDay=31
    prismaMock.recurringRule.findMany.mockResolvedValue([
      {
        id: RULE_1,
        name: 'Renta',
        kind: 'EXPENSE',
        amount: new Prisma.Decimal('500.00'),
        currency: 'PEN',
        frequency: 'MONTHLY',
        startDate: utcDate('2026-01-31'),
        endDate: null,
        anchorDay: 31,
        categoryId: CAT_EXPENSE,
        category: { id: CAT_EXPENSE, name: 'Vivienda', color: '#3b82f6', icon: 'home' },
      },
    ]);

    const feb2026 = await service.getCalendarMonth(
      makeAuthContext(),
      { month: '2026-02' },
      new Date('2026-02-01T15:00:00.000Z'),
    );
    expect(feb2026.toDate).toBe('2026-02-28');
    const allFeb2026Events = feb2026.days.flatMap((d) => d.events);
    expect(allFeb2026Events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: 'CARD_DUE',
          id: `card-due:${CARD_1}:2026-02-01`,
          date: '2026-02-01',
          amount: null,
        }),
        expect.objectContaining({
          kind: 'CARD_CLOSING',
          id: `card-close:${CARD_1}:2026-02-15`,
          date: '2026-02-15',
          amount: null,
        }),
        expect.objectContaining({
          kind: 'CARD_CLOSING',
          id: `card-close:${CARD_2}:2026-02-01`,
          date: '2026-02-01',
          amount: null,
        }),
        expect.objectContaining({
          kind: 'CARD_DUE',
          id: `card-due:${CARD_2}:2026-02-10`,
          date: '2026-02-10',
          amount: null,
        }),
        expect.objectContaining({
          kind: 'RECURRING',
          id: `proj:${RULE_1}:2026-02-28`,
          date: '2026-02-28',
        }),
      ]),
    );

    const feb2028 = await service.getCalendarMonth(
      makeAuthContext(),
      { month: '2028-02' },
      new Date('2028-02-01T15:00:00.000Z'),
    );
    expect(feb2028.toDate).toBe('2028-02-29');
    expect(feb2028.days.flatMap((d) => d.events)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: 'RECURRING',
          id: `proj:${RULE_1}:2028-02-29`,
          date: '2028-02-29',
        }),
      ]),
    );
  });

  it('does not create all-zero currency total blocks when a currency only has CARD_CLOSING or CARD_DUE milestones', async () => {
    prismaMock.creditCard.findMany.mockResolvedValue([
      {
        id: CARD_1,
        name: 'Visa USD Only',
        issuer: 'BBVA',
        lastFour: '9999',
        currency: 'USD',
        billingCloseDay: 20,
        paymentDueDay: 5,
      },
    ]);

    const result = await service.getCalendarMonth(
      makeAuthContext(),
      { month: '2026-03' },
      new Date('2026-03-01T15:00:00.000Z'),
    );

    expect(result.summary.byCurrency).toEqual([]);
    expect(result.days).toHaveLength(2);
    expect(result.days[0].totalsByCurrency).toEqual([]);
    expect(result.days[1].totalsByCurrency).toEqual([]);
  });

  it('orders intra-day events deterministically (overdue recurring -> pending recurring -> CARD_DUE -> CARD_CLOSING -> TRANSACTION, tie-breaking by id)', async () => {
    // Today = 2026-03-20, querying 2026-03, events on 2026-03-10 (so recurring is overdue) and on 2026-03-20 (not overdue)
    prismaMock.financialTransaction.findMany.mockResolvedValue([
      {
        id: 'b-tx',
        type: 'EXPENSE',
        status: 'POSTED',
        amount: new Prisma.Decimal('20.00'),
        currency: 'PEN',
        occurredOn: utcDate('2026-03-10'),
        description: 'Tx B',
        categoryId: null,
        category: null,
      },
      {
        id: 'a-tx',
        type: 'EXPENSE',
        status: 'POSTED',
        amount: new Prisma.Decimal('10.00'),
        currency: 'PEN',
        occurredOn: utcDate('2026-03-10'),
        description: 'Tx A',
        categoryId: null,
        category: null,
      },
    ]);

    prismaMock.recurringOccurrence.findMany.mockResolvedValue([
      {
        id: OCC_1,
        ruleId: RULE_1,
        scheduledDate: utcDate('2026-03-10'),
        expectedAmount: new Prisma.Decimal('50.00'),
        currency: 'PEN',
        status: 'PENDING',
        rule: {
          id: RULE_1,
          name: 'Vencido',
          kind: 'EXPENSE',
          categoryId: CAT_EXPENSE,
          category: { id: CAT_EXPENSE, name: 'Servicios', color: null, icon: null },
        },
      },
    ]);

    prismaMock.creditCard.findMany.mockResolvedValue([
      {
        id: CARD_1,
        name: 'Card Close 10 Due 10',
        issuer: null,
        lastFour: null,
        currency: 'PEN',
        billingCloseDay: 10,
        paymentDueDay: 10,
      },
    ]);

    const result = await service.getCalendarMonth(
      makeAuthContext(),
      { month: '2026-03' },
      new Date('2026-03-20T15:00:00.000Z'),
    );

    expect(result.days).toHaveLength(1);
    expect(result.days[0].events.map((e) => e.id)).toEqual([
      `occ:${OCC_1}`,
      `card-due:${CARD_1}:2026-03-10`,
      `card-close:${CARD_1}:2026-03-10`,
      'tx:a-tx',
      'tx:b-tx',
    ]);
  });

  it('enforces strict userId isolation across all four Prisma queries', async () => {
    await service.getCalendarMonth(
      makeAuthContext(USER_A),
      { month: '2026-03' },
      new Date('2026-03-01T15:00:00.000Z'),
    );

    const txWhere = (
      (prismaMock.financialTransaction.findMany.mock.calls as unknown[][])[0][0] as {
        where: { userId: string };
      }
    ).where;
    const occWhere = (
      (prismaMock.recurringOccurrence.findMany.mock.calls as unknown[][])[0][0] as {
        where: { userId: string };
      }
    ).where;
    const ruleWhere = (
      (prismaMock.recurringRule.findMany.mock.calls as unknown[][])[0][0] as {
        where: { userId: string };
      }
    ).where;
    const cardWhere = (
      (prismaMock.creditCard.findMany.mock.calls as unknown[][])[0][0] as {
        where: { userId: string; isArchived: boolean };
      }
    ).where;

    expect(txWhere.userId).toBe(USER_A);
    expect(occWhere.userId).toBe(USER_A);
    expect(ruleWhere.userId).toBe(USER_A);
    expect(cardWhere).toEqual({ userId: USER_A, isArchived: false });
  });
});
