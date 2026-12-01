import { InternalAuthContext } from '@app/shared';
import { RpcException } from '@nestjs/microservices';
import { PrismaService } from '../prisma/prisma.service';
import { BudgetsService } from './budgets.service';

const USER_A_ID = '11111111-1111-4111-8111-111111111111';
const USER_B_ID = '22222222-2222-4222-8222-222222222222';
const CAT_SYSTEM_EXPENSE_ID = '33333333-3333-4333-8333-333333333333';
const CAT_USER_A_EXPENSE_ID = '44444444-4444-4444-8444-444444444444';
const CAT_USER_B_EXPENSE_ID = '55555555-5555-4555-8555-555555555555';
const BUDGET_1_ID = '66666666-6666-4666-8666-666666666666';

const CONTEXT_USER_A: InternalAuthContext = {
  requestId: 'req-1',
  userId: USER_A_ID,
  timestamp: 1772359200000,
  signature: 'sig-a',
};

const CONTEXT_USER_B: InternalAuthContext = {
  requestId: 'req-2',
  userId: USER_B_ID,
  timestamp: 1772359200000,
  signature: 'sig-b',
};

async function expectRpcStatus(promise: Promise<unknown>, expectedStatus: number): Promise<void> {
  try {
    await promise;
    throw new Error(`Expected RpcException with status ${expectedStatus}, but promise resolved`);
  } catch (error) {
    if (!(error instanceof RpcException)) {
      throw error;
    }
    const payload = error.getError();
    const statusCode =
      typeof payload === 'object' && payload !== null && 'statusCode' in payload
        ? (payload as { statusCode?: number }).statusCode
        : undefined;
    expect(statusCode).toBe(expectedStatus);
  }
}

describe('BudgetsService (MF-028-01 + MF-028-02)', () => {
  let service: BudgetsService;
  let prismaMock: {
    category: { findUnique: jest.Mock };
    monthlyBudget: {
      findMany: jest.Mock;
      findFirst: jest.Mock;
      create: jest.Mock;
      createManyAndReturn: jest.Mock;
      update: jest.Mock;
      delete: jest.Mock;
    };
    financialTransaction: {
      groupBy: jest.Mock;
    };
    transactionSplit: {
      findMany: jest.Mock;
    };
    $transaction: jest.Mock;
  };

  beforeEach(() => {
    prismaMock = {
      category: {
        findUnique: jest.fn(),
      },
      monthlyBudget: {
        findMany: jest.fn(),
        findFirst: jest.fn(),
        create: jest.fn(),
        createManyAndReturn: jest.fn(),
        update: jest.fn(),
        delete: jest.fn(),
      },
      financialTransaction: {
        groupBy: jest.fn().mockResolvedValue([]),
      },
      transactionSplit: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      $transaction: jest.fn(),
    };

    prismaMock.$transaction.mockImplementation(
      async (callback: (tx: typeof prismaMock) => Promise<unknown>) => callback(prismaMock),
    );

    service = new BudgetsService(prismaMock as unknown as PrismaService);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('creates a monthly budget for an active system EXPENSE category with default threshold 80', async () => {
    prismaMock.category.findUnique.mockResolvedValue({
      id: CAT_SYSTEM_EXPENSE_ID,
      userId: null,
      isSystem: true,
      kind: 'EXPENSE',
      isArchived: false,
    });

    const now = new Date('2026-03-01T10:00:00.000Z');
    prismaMock.monthlyBudget.create.mockResolvedValue({
      id: BUDGET_1_ID,
      userId: USER_A_ID,
      categoryId: CAT_SYSTEM_EXPENSE_ID,
      currency: 'PEN',
      yearMonth: '2026-03',
      amount: '500.00',
      alertThresholdPercent: 80,
      createdAt: now,
      updatedAt: now,
      category: {
        id: CAT_SYSTEM_EXPENSE_ID,
        name: 'Alimentación',
        color: '#10B981',
        icon: 'utensils',
        isArchived: false,
      },
    });

    const result = await service.createBudget(CONTEXT_USER_A, {
      categoryId: CAT_SYSTEM_EXPENSE_ID,
      currency: 'PEN',
      yearMonth: '2026-03',
      amount: '500',
    });

    expect(prismaMock.monthlyBudget.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          userId: USER_A_ID,
          categoryId: CAT_SYSTEM_EXPENSE_ID,
          currency: 'PEN',
          yearMonth: '2026-03',
          amount: '500.00',
          alertThresholdPercent: 80,
        },
      }),
    );

    expect(result.budget).toEqual({
      id: BUDGET_1_ID,
      categoryId: CAT_SYSTEM_EXPENSE_ID,
      categoryName: 'Alimentación',
      categoryColor: '#10B981',
      categoryIcon: 'utensils',
      categoryIsArchived: false,
      currency: 'PEN',
      yearMonth: '2026-03',
      amount: '500.00',
      alertThresholdPercent: 80,
      spentAmount: '0.00',
      remainingAmount: '500.00',
      exceededAmount: '0.00',
      usagePercent: '0.00',
      alertStatus: 'OK',
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    });
  });

  it('creates a monthly budget for an active user-owned EXPENSE category with custom threshold', async () => {
    prismaMock.category.findUnique.mockResolvedValue({
      id: CAT_USER_A_EXPENSE_ID,
      userId: USER_A_ID,
      isSystem: false,
      kind: 'EXPENSE',
      isArchived: false,
    });

    const now = new Date('2026-03-01T10:00:00.000Z');
    prismaMock.monthlyBudget.create.mockResolvedValue({
      id: BUDGET_1_ID,
      userId: USER_A_ID,
      categoryId: CAT_USER_A_EXPENSE_ID,
      currency: 'USD',
      yearMonth: '2026-03',
      amount: '120.50',
      alertThresholdPercent: 75,
      createdAt: now,
      updatedAt: now,
      category: {
        id: CAT_USER_A_EXPENSE_ID,
        name: 'Café',
        color: null,
        icon: null,
        isArchived: false,
      },
    });

    const result = await service.createBudget(CONTEXT_USER_A, {
      categoryId: CAT_USER_A_EXPENSE_ID,
      currency: 'USD',
      yearMonth: '2026-03',
      amount: '120.5',
      alertThresholdPercent: 75,
    });

    expect(result.budget.amount).toBe('120.50');
    expect(result.budget.alertThresholdPercent).toBe(75);
  });

  it('rejects createBudget with 404 when category does not exist or belongs to another user', async () => {
    prismaMock.category.findUnique.mockResolvedValueOnce(null);

    await expectRpcStatus(
      service.createBudget(CONTEXT_USER_A, {
        categoryId: CAT_USER_B_EXPENSE_ID,
        currency: 'PEN',
        yearMonth: '2026-03',
        amount: '100.00',
      }),
      404,
    );

    prismaMock.category.findUnique.mockResolvedValueOnce({
      id: CAT_USER_B_EXPENSE_ID,
      userId: USER_B_ID,
      isSystem: false,
      kind: 'EXPENSE',
      isArchived: false,
    });

    await expectRpcStatus(
      service.createBudget(CONTEXT_USER_A, {
        categoryId: CAT_USER_B_EXPENSE_ID,
        currency: 'PEN',
        yearMonth: '2026-03',
        amount: '100.00',
      }),
      404,
    );
  });

  it('rejects createBudget with 400 when category kind is INCOME', async () => {
    prismaMock.category.findUnique.mockResolvedValue({
      id: CAT_USER_A_EXPENSE_ID,
      userId: USER_A_ID,
      isSystem: false,
      kind: 'INCOME',
      isArchived: false,
    });

    await expectRpcStatus(
      service.createBudget(CONTEXT_USER_A, {
        categoryId: CAT_USER_A_EXPENSE_ID,
        currency: 'PEN',
        yearMonth: '2026-03',
        amount: '100.00',
      }),
      400,
    );
  });

  it('rejects createBudget with 409 when category is archived', async () => {
    prismaMock.category.findUnique.mockResolvedValue({
      id: CAT_USER_A_EXPENSE_ID,
      userId: USER_A_ID,
      isSystem: false,
      kind: 'EXPENSE',
      isArchived: true,
    });

    await expectRpcStatus(
      service.createBudget(CONTEXT_USER_A, {
        categoryId: CAT_USER_A_EXPENSE_ID,
        currency: 'PEN',
        yearMonth: '2026-03',
        amount: '100.00',
      }),
      409,
    );
  });

  it('rejects createBudget with 409 on duplicate (userId, categoryId, currency, yearMonth) P2002', async () => {
    prismaMock.category.findUnique.mockResolvedValue({
      id: CAT_SYSTEM_EXPENSE_ID,
      userId: null,
      isSystem: true,
      kind: 'EXPENSE',
      isArchived: false,
    });
    prismaMock.monthlyBudget.create.mockRejectedValue({ code: 'P2002' });

    await expectRpcStatus(
      service.createBudget(CONTEXT_USER_A, {
        categoryId: CAT_SYSTEM_EXPENSE_ID,
        currency: 'PEN',
        yearMonth: '2026-03',
        amount: '300.00',
      }),
      409,
    );
  });

  it('lists budgets ordered PEN first then USD and computes totalsByCurrency', async () => {
    const now = new Date('2026-03-01T10:00:00.000Z');
    prismaMock.monthlyBudget.findMany.mockResolvedValue([
      {
        id: 'b-2',
        userId: USER_A_ID,
        categoryId: CAT_USER_A_EXPENSE_ID,
        currency: 'USD',
        yearMonth: '2026-03',
        amount: '150.00',
        alertThresholdPercent: 80,
        createdAt: now,
        updatedAt: now,
        category: {
          id: CAT_USER_A_EXPENSE_ID,
          name: 'Streaming',
          color: null,
          icon: null,
          isArchived: false,
        },
      },
      {
        id: 'b-1',
        userId: USER_A_ID,
        categoryId: CAT_SYSTEM_EXPENSE_ID,
        currency: 'PEN',
        yearMonth: '2026-03',
        amount: '400.00',
        alertThresholdPercent: 80,
        createdAt: now,
        updatedAt: now,
        category: {
          id: CAT_SYSTEM_EXPENSE_ID,
          name: 'Alimentación',
          color: '#10B981',
          icon: 'utensils',
          isArchived: false,
        },
      },
    ]);

    const res = await service.listBudgets(CONTEXT_USER_A, { yearMonth: '2026-03' });

    expect(res.yearMonth).toBe('2026-03');
    expect(res.budgets.map((b) => b.currency)).toEqual(['PEN', 'USD']);
    expect(res.totalsByCurrency.map((t) => t.currency)).toEqual(['PEN', 'USD']);
    expect(res.totalsByCurrency[0].totalBudgeted).toBe('400.00');
    expect(res.totalsByCurrency[1].totalBudgeted).toBe('150.00');
  });

  it('updates amount and alertThresholdPercent even if category was archived later', async () => {
    const now = new Date('2026-03-01T10:00:00.000Z');
    prismaMock.monthlyBudget.findFirst.mockResolvedValue({ id: BUDGET_1_ID });
    prismaMock.monthlyBudget.update.mockResolvedValue({
      id: BUDGET_1_ID,
      userId: USER_A_ID,
      categoryId: CAT_USER_A_EXPENSE_ID,
      currency: 'PEN',
      yearMonth: '2026-03',
      amount: '750.00',
      alertThresholdPercent: 90,
      createdAt: now,
      updatedAt: now,
      category: {
        id: CAT_USER_A_EXPENSE_ID,
        name: 'Antigua',
        color: null,
        icon: null,
        isArchived: true,
      },
    });

    const res = await service.updateBudget(CONTEXT_USER_A, {
      id: BUDGET_1_ID,
      amount: '750.00',
      alertThresholdPercent: 90,
    });

    expect(res.budget.amount).toBe('750.00');
    expect(res.budget.alertThresholdPercent).toBe(90);
    expect(res.budget.categoryIsArchived).toBe(true);
  });

  it('rejects updateBudget with 400 when neither amount nor alertThresholdPercent is provided', async () => {
    await expectRpcStatus(service.updateBudget(CONTEXT_USER_A, { id: BUDGET_1_ID }), 400);
  });

  it('rejects updateBudget and deleteBudget with 404 when budget belongs to another user (isolation)', async () => {
    prismaMock.monthlyBudget.findFirst.mockResolvedValue(null);

    await expectRpcStatus(
      service.updateBudget(CONTEXT_USER_B, { id: BUDGET_1_ID, amount: '300.00' }),
      404,
    );

    await expectRpcStatus(service.deleteBudget(CONTEXT_USER_B, { id: BUDGET_1_ID }), 404);
  });

  it('deletes a budget permanently and returns { deleted: true, id }', async () => {
    prismaMock.monthlyBudget.findFirst.mockResolvedValue({ id: BUDGET_1_ID });
    prismaMock.monthlyBudget.delete.mockResolvedValue({ id: BUDGET_1_ID });

    const res = await service.deleteBudget(CONTEXT_USER_A, { id: BUDGET_1_ID });

    expect(prismaMock.monthlyBudget.delete).toHaveBeenCalledWith({
      where: { id: BUDGET_1_ID },
    });
    expect(res).toEqual({ deleted: true, id: BUDGET_1_ID });
  });

  it('computes real net spent combining simple EXPENSE, credit card EXPENSE, and TransactionSplit without double counting', async () => {
    const now = new Date('2026-03-01T10:00:00.000Z');
    prismaMock.monthlyBudget.findMany.mockResolvedValue([
      {
        id: BUDGET_1_ID,
        userId: USER_A_ID,
        categoryId: CAT_SYSTEM_EXPENSE_ID,
        currency: 'PEN',
        yearMonth: '2026-03',
        amount: '500.00',
        alertThresholdPercent: 80,
        createdAt: now,
        updatedAt: now,
        category: {
          id: CAT_SYSTEM_EXPENSE_ID,
          name: 'Alimentación',
          color: '#10B981',
          icon: 'utensils',
          isArchived: false,
        },
      },
    ]);

    prismaMock.financialTransaction.groupBy
      .mockResolvedValueOnce([
        {
          categoryId: CAT_SYSTEM_EXPENSE_ID,
          currency: 'PEN',
          _sum: { amount: { toString: () => '300.00' } },
        },
      ])
      .mockResolvedValueOnce([]);

    prismaMock.transactionSplit.findMany.mockResolvedValueOnce([
      {
        categoryId: CAT_SYSTEM_EXPENSE_ID,
        amount: { toString: () => '100.00' },
        transaction: { currency: 'PEN' },
      },
    ]);

    const res = await service.listBudgets(CONTEXT_USER_A, { yearMonth: '2026-03' });

    expect(res.budgets[0]).toMatchObject({
      spentAmount: '400.00',
      remainingAmount: '100.00',
      exceededAmount: '0.00',
      usagePercent: '80.00',
      alertStatus: 'WARNING',
    });
    expect(res.totalsByCurrency[0]).toMatchObject({
      currency: 'PEN',
      totalBudgeted: '500.00',
      totalSpent: '400.00',
      totalRemaining: '100.00',
      totalExceeded: '0.00',
      usagePercent: '80.00',
      warningCount: 1,
      exceededCount: 0,
    });
  });

  it('subtracts POSTED REFUND from net spent and floors spentAmount at 0.00 when refunds exceed expenses', async () => {
    const now = new Date('2026-03-01T10:00:00.000Z');
    prismaMock.monthlyBudget.findMany.mockResolvedValue([
      {
        id: 'b-1',
        userId: USER_A_ID,
        categoryId: CAT_SYSTEM_EXPENSE_ID,
        currency: 'PEN',
        yearMonth: '2026-03',
        amount: '300.00',
        alertThresholdPercent: 80,
        createdAt: now,
        updatedAt: now,
        category: {
          id: CAT_SYSTEM_EXPENSE_ID,
          name: 'Alimentación',
          color: null,
          icon: null,
          isArchived: false,
        },
      },
      {
        id: 'b-2',
        userId: USER_A_ID,
        categoryId: CAT_USER_A_EXPENSE_ID,
        currency: 'USD',
        yearMonth: '2026-03',
        amount: '400.00',
        alertThresholdPercent: 80,
        createdAt: now,
        updatedAt: now,
        category: {
          id: CAT_USER_A_EXPENSE_ID,
          name: 'Tecnología',
          color: null,
          icon: null,
          isArchived: false,
        },
      },
    ]);

    prismaMock.financialTransaction.groupBy
      .mockResolvedValueOnce([
        {
          categoryId: CAT_SYSTEM_EXPENSE_ID,
          currency: 'PEN',
          _sum: { amount: { toString: () => '280.00' } },
        },
        {
          categoryId: CAT_USER_A_EXPENSE_ID,
          currency: 'USD',
          _sum: { amount: { toString: () => '60.00' } },
        },
      ])
      .mockResolvedValueOnce([
        {
          categoryId: CAT_SYSTEM_EXPENSE_ID,
          currency: 'PEN',
          _sum: { amount: { toString: () => '50.00' } },
        },
        {
          categoryId: CAT_USER_A_EXPENSE_ID,
          currency: 'USD',
          _sum: { amount: { toString: () => '150.00' } },
        },
      ]);

    const res = await service.listBudgets(CONTEXT_USER_A, { yearMonth: '2026-03' });

    expect(res.budgets[0]).toMatchObject({
      currency: 'PEN',
      spentAmount: '230.00',
      remainingAmount: '70.00',
      exceededAmount: '0.00',
      usagePercent: '76.67',
      alertStatus: 'OK',
    });
    expect(res.budgets[1]).toMatchObject({
      currency: 'USD',
      spentAmount: '0.00',
      remainingAmount: '400.00',
      exceededAmount: '0.00',
      usagePercent: '0.00',
      alertStatus: 'OK',
    });
  });

  it('filters ledger queries strictly to POSTED EXPENSE/REFUND excluding VOIDED, INCOME, TRANSFER, ADJUSTMENT and CARD_PAYMENT', async () => {
    const now = new Date('2026-03-01T10:00:00.000Z');
    prismaMock.monthlyBudget.findMany.mockResolvedValue([
      {
        id: BUDGET_1_ID,
        userId: USER_A_ID,
        categoryId: CAT_SYSTEM_EXPENSE_ID,
        currency: 'PEN',
        yearMonth: '2026-03',
        amount: '200.00',
        alertThresholdPercent: 80,
        createdAt: now,
        updatedAt: now,
        category: {
          id: CAT_SYSTEM_EXPENSE_ID,
          name: 'Alimentación',
          color: null,
          icon: null,
          isArchived: false,
        },
      },
    ]);

    prismaMock.financialTransaction.groupBy
      .mockResolvedValueOnce([
        {
          categoryId: CAT_SYSTEM_EXPENSE_ID,
          currency: 'PEN',
          _sum: { amount: { toString: () => '250.00' } },
        },
      ])
      .mockResolvedValueOnce([]);

    const res = await service.listBudgets(CONTEXT_USER_A, { yearMonth: '2026-03' });

    expect(res.budgets[0]).toMatchObject({
      spentAmount: '250.00',
      remainingAmount: '0.00',
      exceededAmount: '50.00',
      usagePercent: '125.00',
      alertStatus: 'EXCEEDED',
    });

    const groupByCalls = prismaMock.financialTransaction.groupBy.mock.calls as Array<
      [{ where: Record<string, unknown> }]
    >;
    expect(groupByCalls[0][0].where).toMatchObject({
      userId: USER_A_ID,
      type: 'EXPENSE',
      status: 'POSTED',
      transactionSplits: { none: {} },
    });
    expect(groupByCalls[1][0].where).toMatchObject({
      userId: USER_A_ID,
      type: 'REFUND',
      status: 'POSTED',
    });

    const splitCalls = prismaMock.transactionSplit.findMany.mock.calls as Array<
      [{ where: { transaction: Record<string, unknown> } }]
    >;
    expect(splitCalls[0][0].where.transaction).toMatchObject({
      userId: USER_A_ID,
      type: 'EXPENSE',
      status: 'POSTED',
    });
  });

  it('uses America/Lima calendar month bounds (19:00-23:59 Lima boundary) when yearMonth is omitted or explicit', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-04-01T03:30:00.000Z'));

    const now = new Date('2026-03-31T22:30:00-05:00');
    prismaMock.monthlyBudget.findMany
      .mockResolvedValueOnce([
        {
          id: BUDGET_1_ID,
          userId: USER_A_ID,
          categoryId: CAT_SYSTEM_EXPENSE_ID,
          currency: 'PEN',
          yearMonth: '2026-03',
          amount: '500.00',
          alertThresholdPercent: 80,
          createdAt: now,
          updatedAt: now,
          category: {
            id: CAT_SYSTEM_EXPENSE_ID,
            name: 'Alimentación',
            color: null,
            icon: null,
            isArchived: false,
          },
        },
      ])
      .mockResolvedValueOnce([]);

    const listRes = await service.listBudgets(CONTEXT_USER_A, {});
    expect(listRes.yearMonth).toBe('2026-03');

    const groupByCalls = prismaMock.financialTransaction.groupBy.mock.calls as Array<
      [{ where: { occurredOn: { gte: Date; lte: Date } } }]
    >;
    expect(groupByCalls[0][0].where.occurredOn).toEqual({
      gte: new Date('2026-03-01T00:00:00.000Z'),
      lte: new Date('2026-03-31T00:00:00.000Z'),
    });

    const copyRes = await service.copyBudgetsFromPrevious(CONTEXT_USER_A, {});
    expect(copyRes.targetYearMonth).toBe('2026-03');
    expect(copyRes.sourceYearMonth).toBe('2026-02');
  });

  it('computes real spent metrics on createBudget and updateBudget when expenses already exist in the target month', async () => {
    const now = new Date('2026-03-01T10:00:00.000Z');
    prismaMock.category.findUnique.mockResolvedValue({
      id: CAT_SYSTEM_EXPENSE_ID,
      userId: null,
      isSystem: true,
      kind: 'EXPENSE',
      isArchived: false,
    });
    prismaMock.monthlyBudget.create.mockResolvedValue({
      id: BUDGET_1_ID,
      userId: USER_A_ID,
      categoryId: CAT_SYSTEM_EXPENSE_ID,
      currency: 'PEN',
      yearMonth: '2026-03',
      amount: '200.00',
      alertThresholdPercent: 80,
      createdAt: now,
      updatedAt: now,
      category: {
        id: CAT_SYSTEM_EXPENSE_ID,
        name: 'Alimentación',
        color: null,
        icon: null,
        isArchived: false,
      },
    });
    prismaMock.financialTransaction.groupBy
      .mockResolvedValueOnce([
        {
          categoryId: CAT_SYSTEM_EXPENSE_ID,
          currency: 'PEN',
          _sum: { amount: { toString: () => '180.00' } },
        },
      ])
      .mockResolvedValueOnce([]);

    const created = await service.createBudget(CONTEXT_USER_A, {
      categoryId: CAT_SYSTEM_EXPENSE_ID,
      currency: 'PEN',
      yearMonth: '2026-03',
      amount: '200.00',
    });
    expect(created.budget.spentAmount).toBe('180.00');
    expect(created.budget.alertStatus).toBe('WARNING');

    prismaMock.monthlyBudget.findFirst.mockResolvedValue({ id: BUDGET_1_ID });
    prismaMock.monthlyBudget.update.mockResolvedValue({
      id: BUDGET_1_ID,
      userId: USER_A_ID,
      categoryId: CAT_SYSTEM_EXPENSE_ID,
      currency: 'PEN',
      yearMonth: '2026-03',
      amount: '300.00',
      alertThresholdPercent: 80,
      createdAt: now,
      updatedAt: now,
      category: {
        id: CAT_SYSTEM_EXPENSE_ID,
        name: 'Alimentación',
        color: null,
        icon: null,
        isArchived: false,
      },
    });
    prismaMock.financialTransaction.groupBy
      .mockResolvedValueOnce([
        {
          categoryId: CAT_SYSTEM_EXPENSE_ID,
          currency: 'PEN',
          _sum: { amount: { toString: () => '180.00' } },
        },
      ])
      .mockResolvedValueOnce([]);

    const updated = await service.updateBudget(CONTEXT_USER_A, {
      id: BUDGET_1_ID,
      amount: '300.00',
    });
    expect(updated.budget.spentAmount).toBe('180.00');
    expect(updated.budget.alertStatus).toBe('OK');
  });

  it('copies eligible budgets from previous month skipping archived categories and existing duplicates with real net spent metrics', async () => {
    const now = new Date('2026-04-01T10:00:00.000Z');
    prismaMock.monthlyBudget.findMany.mockResolvedValue([
      {
        id: 'src-1',
        userId: USER_A_ID,
        categoryId: CAT_SYSTEM_EXPENSE_ID,
        currency: 'PEN',
        yearMonth: '2026-03',
        amount: { toString: () => '500.00' },
        alertThresholdPercent: 80,
        createdAt: now,
        updatedAt: now,
        category: {
          id: CAT_SYSTEM_EXPENSE_ID,
          name: 'Alimentación',
          color: '#10B981',
          icon: 'utensils',
          kind: 'EXPENSE',
          isArchived: false,
        },
      },
      {
        id: 'src-2',
        userId: USER_A_ID,
        categoryId: CAT_USER_A_EXPENSE_ID,
        currency: 'PEN',
        yearMonth: '2026-03',
        amount: { toString: () => '200.00' },
        alertThresholdPercent: 75,
        createdAt: now,
        updatedAt: now,
        category: {
          id: CAT_USER_A_EXPENSE_ID,
          name: 'Archivada',
          color: null,
          icon: null,
          kind: 'EXPENSE',
          isArchived: true,
        },
      },
      {
        id: 'src-3',
        userId: USER_A_ID,
        categoryId: '77777777-7777-4777-8777-777777777777',
        currency: 'USD',
        yearMonth: '2026-03',
        amount: { toString: () => '400.00' },
        alertThresholdPercent: 85,
        createdAt: now,
        updatedAt: now,
        category: {
          id: '77777777-7777-4777-8777-777777777777',
          name: 'Transporte',
          color: null,
          icon: null,
          kind: 'EXPENSE',
          isArchived: false,
        },
      },
    ]);

    prismaMock.monthlyBudget.createManyAndReturn.mockResolvedValue([
      {
        id: 'dst-3',
        userId: USER_A_ID,
        categoryId: '77777777-7777-4777-8777-777777777777',
        currency: 'USD',
        yearMonth: '2026-04',
        amount: '400.00',
        alertThresholdPercent: 85,
        createdAt: now,
        updatedAt: now,
        category: {
          id: '77777777-7777-4777-8777-777777777777',
          name: 'Transporte',
          color: null,
          icon: null,
          isArchived: false,
        },
      },
    ]);

    prismaMock.financialTransaction.groupBy
      .mockResolvedValueOnce([
        {
          categoryId: '77777777-7777-4777-8777-777777777777',
          currency: 'USD',
          _sum: { amount: { toString: () => '120.00' } },
        },
      ])
      .mockResolvedValueOnce([]);

    const res = await service.copyBudgetsFromPrevious(CONTEXT_USER_A, {
      targetYearMonth: '2026-04',
    });

    expect(prismaMock.monthlyBudget.createManyAndReturn).toHaveBeenCalledWith(
      expect.objectContaining({
        skipDuplicates: true,
        data: [
          {
            userId: USER_A_ID,
            categoryId: CAT_SYSTEM_EXPENSE_ID,
            currency: 'PEN',
            yearMonth: '2026-04',
            amount: '500.00',
            alertThresholdPercent: 80,
          },
          {
            userId: USER_A_ID,
            categoryId: '77777777-7777-4777-8777-777777777777',
            currency: 'USD',
            yearMonth: '2026-04',
            amount: '400.00',
            alertThresholdPercent: 85,
          },
        ],
      }),
    );

    expect(res).toMatchObject({
      sourceYearMonth: '2026-03',
      targetYearMonth: '2026-04',
      createdCount: 1,
      skippedExistingCount: 1,
      skippedInactiveCategoryCount: 1,
    });
    expect(res.createdBudgets[0]).toMatchObject({
      id: 'dst-3',
      spentAmount: '120.00',
      remainingAmount: '280.00',
      usagePercent: '30.00',
      alertStatus: 'OK',
    });
  });

  it('handles copyBudgetsFromPrevious across year boundary (YYYY-01 <- (YYYY-1)-12) and empty source month cleanly', async () => {
    prismaMock.monthlyBudget.findMany.mockResolvedValue([]);

    const res = await service.copyBudgetsFromPrevious(CONTEXT_USER_A, {
      targetYearMonth: '2026-01',
    });

    expect(res).toEqual({
      sourceYearMonth: '2025-12',
      targetYearMonth: '2026-01',
      createdCount: 0,
      skippedExistingCount: 0,
      skippedInactiveCategoryCount: 0,
      createdBudgets: [],
    });
    expect(prismaMock.monthlyBudget.createManyAndReturn).not.toHaveBeenCalled();
    expect(prismaMock.financialTransaction.groupBy).not.toHaveBeenCalled();
  });

  it('rejects copyBudgetsFromPrevious with 400 on invalid targetYearMonth', async () => {
    await expectRpcStatus(
      service.copyBudgetsFromPrevious(CONTEXT_USER_A, { targetYearMonth: '2026-13' }),
      400,
    );
  });
});
