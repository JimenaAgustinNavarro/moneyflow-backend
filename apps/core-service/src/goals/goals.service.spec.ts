import { RpcException } from '@nestjs/microservices';
import { InternalAuthContext } from '@app/shared';
import { PrismaService } from '../prisma/prisma.service';
import { GoalsService } from './goals.service';

describe('GoalsService', () => {
  const userA = '11111111-1111-4111-8111-111111111111';
  const fundPenId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const fundUsdId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const goalId1 = '10000000-0000-4000-8000-000000000001';
  const goalId2 = '10000000-0000-4000-8000-000000000002';
  const goalId3 = '10000000-0000-4000-8000-000000000003';

  const contextA: InternalAuthContext = {
    requestId: 'req-goals-1',
    userId: userA,
    timestamp: Date.now(),
    signature: 'sig',
  };

  const baseNow = new Date('2026-12-02T15:00:00.000Z'); // 2026-12-02 10:00 America/Lima

  const makeFund = (overrides?: Record<string, unknown>) => ({
    id: fundPenId,
    name: 'Fondo Emergencia',
    type: 'SAVINGS' as const,
    currency: 'PEN' as const,
    color: '#10b981',
    icon: 'piggy-bank',
    isArchived: false,
    ...overrides,
  });

  const makeGoalRow = (overrides?: Record<string, unknown>) => ({
    id: goalId1,
    userId: userA,
    fundId: fundPenId,
    name: 'Fondo de Emergencia',
    targetAmount: { toString: () => '1000.00' },
    targetDate: new Date('2027-02-15T00:00:00.000Z'),
    notes: 'Ahorro prioritario',
    status: 'ACTIVE' as const,
    completedAt: null as Date | null,
    archivedAt: null as Date | null,
    createdAt: baseNow,
    updatedAt: baseNow,
    fund: makeFund(),
    ...overrides,
  });

  let prismaMock: {
    fund: {
      findFirst: jest.Mock;
    };
    savingsGoal: {
      findMany: jest.Mock;
      findFirst: jest.Mock;
      create: jest.Mock;
      update: jest.Mock;
    };
    fundEntry: {
      groupBy: jest.Mock;
      aggregate: jest.Mock;
    };
    $queryRaw: jest.Mock;
    $transaction: jest.Mock;
  };

  let service: GoalsService;

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(baseNow);

    prismaMock = {
      fund: {
        findFirst: jest.fn(),
      },
      savingsGoal: {
        findMany: jest.fn(),
        findFirst: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
      },
      fundEntry: {
        groupBy: jest.fn(),
        aggregate: jest.fn(),
      },
      $queryRaw: jest.fn(),
      $transaction: jest.fn(),
    };

    prismaMock.$transaction.mockImplementation(
      async (callback: (tx: typeof prismaMock) => Promise<unknown>) => callback(prismaMock),
    );

    service = new GoalsService(prismaMock as unknown as PrismaService);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('creates an active savings goal linked to an active user fund with FOR UPDATE lock and derives live balance from fund_entries', async () => {
    prismaMock.$queryRaw.mockResolvedValueOnce([{ id: fundPenId }]);
    prismaMock.fund.findFirst.mockResolvedValueOnce({ id: fundPenId, isArchived: false });
    prismaMock.savingsGoal.findFirst.mockResolvedValueOnce(null);
    prismaMock.savingsGoal.create.mockResolvedValueOnce(makeGoalRow());
    prismaMock.fundEntry.aggregate.mockResolvedValueOnce({
      _sum: { signedAmount: { toString: () => '250.00' } },
    });

    const result = await service.createGoal(contextA, {
      fundId: fundPenId,
      name: '  Fondo de Emergencia  ',
      targetAmount: '1000',
      targetDate: '2027-02-15',
      notes: '  Ahorro prioritario  ',
    });

    expect(prismaMock.$queryRaw).toHaveBeenCalledTimes(1);
    expect(result.goal).toMatchObject({
      id: goalId1,
      fundId: fundPenId,
      currency: 'PEN',
      name: 'Fondo de Emergencia',
      targetAmount: '1000.00',
      currentAmount: '250.00',
      remainingAmount: '750.00',
      exceededAmount: '0.00',
      progressPercent: '25.00',
      targetDate: '2027-02-15',
      monthlySuggestedAmount: '250.00',
      isOverdue: false,
      status: 'ACTIVE',
    });
  });

  it('rejects creation with 404 when fund does not exist or belongs to another user, 409 when fund is archived, and 409 on duplicate active goal / P2002', async () => {
    // Missing or foreign fund -> 404
    prismaMock.$queryRaw.mockResolvedValueOnce([]);
    await expect(
      service.createGoal(contextA, {
        fundId: fundPenId,
        name: 'Meta',
        targetAmount: '100.00',
      }),
    ).rejects.toMatchObject({
      error: { statusCode: 404 },
    });

    // Archived fund -> 409
    prismaMock.$queryRaw.mockResolvedValueOnce([{ id: fundPenId }]);
    prismaMock.fund.findFirst.mockResolvedValueOnce({ id: fundPenId, isArchived: true });
    await expect(
      service.createGoal(contextA, {
        fundId: fundPenId,
        name: 'Meta',
        targetAmount: '100.00',
      }),
    ).rejects.toMatchObject({
      error: { statusCode: 409 },
    });

    // Existing active goal -> 409
    prismaMock.$queryRaw.mockResolvedValueOnce([{ id: fundPenId }]);
    prismaMock.fund.findFirst.mockResolvedValueOnce({ id: fundPenId, isArchived: false });
    prismaMock.savingsGoal.findFirst.mockResolvedValueOnce({ id: goalId1 });
    await expect(
      service.createGoal(contextA, {
        fundId: fundPenId,
        name: 'Meta Duplicada',
        targetAmount: '100.00',
      }),
    ).rejects.toMatchObject({
      error: { statusCode: 409 },
    });

    // Concurrent P2002 on partial unique index -> 409
    prismaMock.$queryRaw.mockResolvedValueOnce([{ id: fundPenId }]);
    prismaMock.fund.findFirst.mockResolvedValueOnce({ id: fundPenId, isArchived: false });
    prismaMock.savingsGoal.findFirst.mockResolvedValueOnce(null);
    prismaMock.savingsGoal.create.mockRejectedValueOnce({ code: 'P2002' });
    await expect(
      service.createGoal(contextA, {
        fundId: fundPenId,
        name: 'Meta Concurrente',
        targetAmount: '100.00',
      }),
    ).rejects.toMatchObject({
      error: { statusCode: 409 },
    });
  });

  it('rejects invalid name, non-positive targetAmount, invalid Gregorian targetDate (2026-02-31), and notes > 500 chars with 400', async () => {
    await expect(
      service.createGoal(contextA, {
        fundId: fundPenId,
        name: '   ',
        targetAmount: '100.00',
      }),
    ).rejects.toBeInstanceOf(RpcException);

    await expect(
      service.createGoal(contextA, {
        fundId: fundPenId,
        name: 'Meta',
        targetAmount: '0.00',
      }),
    ).rejects.toMatchObject({ error: { statusCode: 400 } });

    await expect(
      service.createGoal(contextA, {
        fundId: fundPenId,
        name: 'Meta',
        targetAmount: '100.00',
        targetDate: '2026-02-31',
      }),
    ).rejects.toMatchObject({ error: { statusCode: 400 } });

    await expect(
      service.createGoal(contextA, {
        fundId: fundPenId,
        name: 'Meta',
        targetAmount: '100.00',
        notes: 'x'.repeat(501),
      }),
    ).rejects.toMatchObject({ error: { statusCode: 400 } });
  });

  it('lists goals deterministically (ACTIVE -> COMPLETED -> ARCHIVED, PEN -> USD, createdAt DESC) using a single groupBy and avoids double-counting historical goals on the same fund', async () => {
    const olderDate = new Date('2026-11-01T10:00:00.000Z');
    const newerDate = new Date('2026-12-01T10:00:00.000Z');

    prismaMock.savingsGoal.findMany.mockResolvedValueOnce([
      // ARCHIVED PEN on same fundPenId
      makeGoalRow({
        id: goalId3,
        fundId: fundPenId,
        name: 'Meta Historica PEN',
        targetAmount: { toString: () => '800.00' },
        status: 'ARCHIVED',
        archivedAt: olderDate,
        createdAt: olderDate,
        fund: makeFund({ id: fundPenId, currency: 'PEN' }),
      }),
      // ACTIVE USD
      makeGoalRow({
        id: goalId2,
        fundId: fundUsdId,
        name: 'Meta Viaje USD',
        targetAmount: { toString: () => '500.00' },
        status: 'ACTIVE',
        createdAt: newerDate,
        fund: makeFund({ id: fundUsdId, name: 'Ahorro USD', currency: 'USD' }),
      }),
      // ACTIVE PEN on fundPenId
      makeGoalRow({
        id: goalId1,
        fundId: fundPenId,
        name: 'Meta Activa PEN',
        targetAmount: { toString: () => '1000.00' },
        status: 'ACTIVE',
        createdAt: newerDate,
        fund: makeFund({ id: fundPenId, currency: 'PEN' }),
      }),
    ]);

    prismaMock.fundEntry.groupBy.mockResolvedValueOnce([
      { fundId: fundPenId, _sum: { signedAmount: { toString: () => '400.00' } } },
      { fundId: fundUsdId, _sum: { signedAmount: { toString: () => '600.00' } } },
    ]);

    const result = await service.listGoals(contextA, {});

    expect(prismaMock.fundEntry.groupBy).toHaveBeenCalledTimes(1);
    expect(result.goals.map((g) => g.id)).toEqual([goalId1, goalId2, goalId3]);

    // Historical ARCHIVED goal has isOverdue=false and monthlySuggestedAmount=null
    expect(result.goals[2].isOverdue).toBe(false);
    expect(result.goals[2].monthlySuggestedAmount).toBeNull();

    // totalsByCurrency ordered PEN -> USD, summing ONLY ACTIVE goals (no double-count on fundPenId)
    expect(result.totalsByCurrency).toEqual([
      {
        currency: 'PEN',
        totalTarget: '1000.00',
        totalCurrent: '400.00',
        totalRemaining: '600.00',
        totalExceeded: '0.00',
        progressPercent: '40.00',
        goalCount: 2,
        activeCount: 1,
        completedCount: 0,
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

  it('gets a goal by id enforcing userId isolation (404 for another user)', async () => {
    prismaMock.savingsGoal.findFirst.mockResolvedValueOnce(null);

    await expect(service.getGoalById(contextA, { id: goalId1 })).rejects.toMatchObject({
      error: { statusCode: 404 },
    });

    expect(prismaMock.savingsGoal.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: goalId1, userId: userA },
      }),
    );
  });

  it('updates name, targetAmount, clears targetDate/notes with null, and rejects empty update payloads with 400', async () => {
    await expect(service.updateGoal(contextA, { id: goalId1 })).rejects.toMatchObject({
      error: { statusCode: 400 },
    });

    prismaMock.savingsGoal.findFirst.mockResolvedValueOnce(makeGoalRow());
    prismaMock.savingsGoal.update.mockResolvedValueOnce(
      makeGoalRow({
        name: 'Meta Renovada',
        targetAmount: { toString: () => '1500.00' },
        targetDate: null,
        notes: null,
      }),
    );
    prismaMock.fundEntry.aggregate.mockResolvedValueOnce({
      _sum: { signedAmount: { toString: () => '-50.00' } },
    });

    const updated = await service.updateGoal(contextA, {
      id: goalId1,
      name: 'Meta Renovada',
      targetAmount: '1500.00',
      targetDate: null,
      notes: null,
    });

    expect(updated.goal.name).toBe('Meta Renovada');
    expect(updated.goal.targetAmount).toBe('1500.00');
    expect(updated.goal.targetDate).toBeNull();
    expect(updated.goal.notes).toBeNull();
    expect(updated.goal.currentAmount).toBe('0.00');
    expect(updated.goal.monthlySuggestedAmount).toBeNull();
  });

  it('handles lifecycle transitions: ACTIVE -> COMPLETED sets completedAt, ACTIVE -> ARCHIVED sets archivedAt, and ARCHIVED -> ACTIVE clears timestamps', async () => {
    // ACTIVE -> COMPLETED
    prismaMock.savingsGoal.findFirst.mockResolvedValueOnce(makeGoalRow({ status: 'ACTIVE' }));
    prismaMock.savingsGoal.update.mockResolvedValueOnce(
      makeGoalRow({ status: 'COMPLETED', completedAt: baseNow, archivedAt: null }),
    );
    prismaMock.fundEntry.aggregate.mockResolvedValueOnce({
      _sum: { signedAmount: { toString: () => '1000.00' } },
    });

    const completed = await service.updateGoal(contextA, { id: goalId1, status: 'COMPLETED' });
    expect(completed.goal.status).toBe('COMPLETED');
    expect(completed.goal.completedAt).toBe(baseNow.toISOString());
    expect(completed.goal.archivedAt).toBeNull();
    expect(completed.goal.monthlySuggestedAmount).toBeNull();
    expect(completed.goal.isOverdue).toBe(false);

    // ACTIVE -> ARCHIVED
    prismaMock.savingsGoal.findFirst.mockResolvedValueOnce(makeGoalRow({ status: 'ACTIVE' }));
    prismaMock.savingsGoal.update.mockResolvedValueOnce(
      makeGoalRow({ status: 'ARCHIVED', archivedAt: baseNow }),
    );
    prismaMock.fundEntry.aggregate.mockResolvedValueOnce({
      _sum: { signedAmount: { toString: () => '200.00' } },
    });

    const archived = await service.updateGoal(contextA, { id: goalId1, status: 'ARCHIVED' });
    expect(archived.goal.status).toBe('ARCHIVED');
    expect(archived.goal.archivedAt).toBe(baseNow.toISOString());

    // ARCHIVED -> ACTIVE (valid reactivation)
    prismaMock.savingsGoal.findFirst
      .mockResolvedValueOnce(makeGoalRow({ status: 'ARCHIVED', archivedAt: baseNow }))
      .mockResolvedValueOnce(null); // no conflicting active goal
    prismaMock.$queryRaw.mockResolvedValueOnce([{ id: fundPenId }]);
    prismaMock.fund.findFirst.mockResolvedValueOnce({ id: fundPenId, isArchived: false });
    prismaMock.savingsGoal.update.mockResolvedValueOnce(
      makeGoalRow({ status: 'ACTIVE', completedAt: null, archivedAt: null }),
    );
    prismaMock.fundEntry.aggregate.mockResolvedValueOnce({
      _sum: { signedAmount: { toString: () => '200.00' } },
    });

    const reactivated = await service.updateGoal(contextA, { id: goalId1, status: 'ACTIVE' });
    expect(reactivated.goal.status).toBe('ACTIVE');
    expect(reactivated.goal.completedAt).toBeNull();
    expect(reactivated.goal.archivedAt).toBeNull();
    expect(prismaMock.$queryRaw).toHaveBeenCalledTimes(1);
  });

  it('blocks reactivation to ACTIVE with 409 when the linked fund is archived or already has another active goal (including P2002)', async () => {
    // Fund archived -> 409
    prismaMock.savingsGoal.findFirst.mockResolvedValueOnce(
      makeGoalRow({ status: 'ARCHIVED', archivedAt: baseNow }),
    );
    prismaMock.$queryRaw.mockResolvedValueOnce([{ id: fundPenId }]);
    prismaMock.fund.findFirst.mockResolvedValueOnce({ id: fundPenId, isArchived: true });

    await expect(
      service.updateGoal(contextA, { id: goalId1, status: 'ACTIVE' }),
    ).rejects.toMatchObject({
      error: { statusCode: 409 },
    });

    // Fund occupied by another ACTIVE goal -> 409
    prismaMock.savingsGoal.findFirst
      .mockResolvedValueOnce(makeGoalRow({ status: 'COMPLETED', completedAt: baseNow }))
      .mockResolvedValueOnce({ id: goalId2 });
    prismaMock.$queryRaw.mockResolvedValueOnce([{ id: fundPenId }]);
    prismaMock.fund.findFirst.mockResolvedValueOnce({ id: fundPenId, isArchived: false });

    await expect(
      service.updateGoal(contextA, { id: goalId1, status: 'ACTIVE' }),
    ).rejects.toMatchObject({
      error: { statusCode: 409 },
    });

    // Concurrent P2002 on update -> 409
    prismaMock.savingsGoal.findFirst
      .mockResolvedValueOnce(makeGoalRow({ status: 'COMPLETED', completedAt: baseNow }))
      .mockResolvedValueOnce(null);
    prismaMock.$queryRaw.mockResolvedValueOnce([{ id: fundPenId }]);
    prismaMock.fund.findFirst.mockResolvedValueOnce({ id: fundPenId, isArchived: false });
    prismaMock.savingsGoal.update.mockRejectedValueOnce({ code: 'P2002' });

    await expect(
      service.updateGoal(contextA, { id: goalId1, status: 'ACTIVE' }),
    ).rejects.toMatchObject({
      error: { statusCode: 409 },
    });
  });
});
