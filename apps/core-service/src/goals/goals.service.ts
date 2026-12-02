import { Injectable } from '@nestjs/common';
import { RpcException } from '@nestjs/microservices';
import {
  computeGoalMetrics,
  computeGoalTotalsByCurrency,
  CreateGoalResponse,
  CreateGoalTcpPayload,
  formatMoney,
  FundCurrencyCode,
  FundTypeValue,
  GetGoalByIdTcpPayload,
  GetGoalResponse,
  GOAL_VALIDATION,
  GoalStatus,
  GoalView,
  InternalAuthContext,
  isValidGregorianDate,
  ListGoalsResponse,
  ListGoalsTcpPayload,
  parseMoney,
  toLimaCalendarDateUtc,
  UpdateGoalResponse,
  UpdateGoalTcpPayload,
} from '@app/shared';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const POSITIVE_MONEY_REGEX = /^\d{1,12}(\.\d{1,2})?$/;
const MAX_DECIMAL_14_2 = '999999999999.99';
const VALID_CURRENCIES: readonly FundCurrencyCode[] = ['PEN', 'USD'];
const VALID_STATUSES: readonly GoalStatus[] = ['ACTIVE', 'COMPLETED', 'ARCHIVED'];

const STATUS_ORDER: Record<GoalStatus, number> = {
  ACTIVE: 0,
  COMPLETED: 1,
  ARCHIVED: 2,
};

const CURRENCY_ORDER: Record<FundCurrencyCode, number> = {
  PEN: 0,
  USD: 1,
};

interface GoalFundProjection {
  id: string;
  name: string;
  type: FundTypeValue;
  currency: FundCurrencyCode;
  color: string | null;
  icon: string | null;
  isArchived: boolean;
}

interface SavingsGoalDbProjection {
  id: string;
  userId: string;
  fundId: string;
  name: string;
  targetAmount: { toString(): string };
  targetDate: Date | null;
  notes: string | null;
  status: GoalStatus;
  completedAt: Date | null;
  archivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  fund: GoalFundProjection;
}

const GOAL_INCLUDE = {
  fund: {
    select: {
      id: true,
      name: true,
      type: true,
      currency: true,
      color: true,
      icon: true,
      isArchived: true,
    },
  },
} as const;

function buildBadRequestRpc(message: string): RpcException {
  return new RpcException({ statusCode: 400, error: 'Bad Request', message });
}

function buildUnauthorizedRpc(message: string): RpcException {
  return new RpcException({ statusCode: 401, error: 'Unauthorized', message });
}

function buildNotFoundRpc(message: string): RpcException {
  return new RpcException({ statusCode: 404, error: 'Not Found', message });
}

function buildConflictRpc(message: string): RpcException {
  return new RpcException({ statusCode: 409, error: 'Conflict', message });
}

function isPrismaUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 'P2002'
  );
}

function requireAuthenticatedUserId(context: InternalAuthContext): string {
  if (typeof context.userId !== 'string' || context.userId.trim().length === 0) {
    throw buildUnauthorizedRpc('Authenticated user context is required');
  }
  return context.userId;
}

function requireUuid(raw: unknown, fieldName: string): string {
  if (typeof raw !== 'string' || !UUID_REGEX.test(raw.trim())) {
    throw buildBadRequestRpc(`${fieldName} must be a valid UUID`);
  }
  return raw.trim().toLowerCase();
}

function validateCurrency(raw: unknown): FundCurrencyCode {
  if (typeof raw !== 'string' || !VALID_CURRENCIES.includes(raw as FundCurrencyCode)) {
    throw buildBadRequestRpc('currency must be PEN or USD');
  }
  return raw as FundCurrencyCode;
}

function validateStatus(raw: unknown): GoalStatus {
  if (typeof raw !== 'string' || !VALID_STATUSES.includes(raw as GoalStatus)) {
    throw buildBadRequestRpc('status must be ACTIVE, COMPLETED, or ARCHIVED');
  }
  return raw as GoalStatus;
}

function validateName(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw buildBadRequestRpc('name is required');
  }
  const trimmed = raw.trim();
  if (
    trimmed.length < GOAL_VALIDATION.NAME_MIN_LENGTH ||
    trimmed.length > GOAL_VALIDATION.NAME_MAX_LENGTH
  ) {
    throw buildBadRequestRpc(
      `name must be between ${GOAL_VALIDATION.NAME_MIN_LENGTH} and ${GOAL_VALIDATION.NAME_MAX_LENGTH} characters`,
    );
  }
  return trimmed;
}

function validatePositiveAmount(raw: unknown, fieldName: string): string {
  if (typeof raw !== 'string' || !POSITIVE_MONEY_REGEX.test(raw.trim())) {
    throw buildBadRequestRpc(
      `${fieldName} must be a positive decimal string with up to 2 decimal places`,
    );
  }
  const parsed = parseMoney(raw.trim());
  if (parsed.lessThanOrEqualTo(0) || parsed.greaterThan(parseMoney(MAX_DECIMAL_14_2))) {
    throw buildBadRequestRpc(`${fieldName} must be greater than 0 and within DECIMAL(14,2) range`);
  }
  return formatMoney(parsed);
}

function validateOptionalTargetDate(raw: string | null | undefined): Date | null | undefined {
  if (raw === undefined) {
    return undefined;
  }
  if (raw === null) {
    return null;
  }
  if (typeof raw !== 'string') {
    throw buildBadRequestRpc('targetDate must be a valid YYYY-MM-DD calendar date or null');
  }
  const trimmed = raw.trim();
  if (!isValidGregorianDate(trimmed)) {
    throw buildBadRequestRpc('targetDate must be a valid Gregorian calendar date (YYYY-MM-DD)');
  }
  return toLimaCalendarDateUtc(trimmed);
}

function validateOptionalNotes(raw: string | null | undefined): string | null | undefined {
  if (raw === undefined) {
    return undefined;
  }
  if (raw === null) {
    return null;
  }
  if (typeof raw !== 'string') {
    throw buildBadRequestRpc('notes must be a string or null');
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return null;
  }
  if (trimmed.length > GOAL_VALIDATION.NOTES_MAX_LENGTH) {
    throw buildBadRequestRpc(
      `notes must not exceed ${GOAL_VALIDATION.NOTES_MAX_LENGTH} characters`,
    );
  }
  return trimmed;
}

/**
 * Extracts a calendar date ("YYYY-MM-DD") from a Prisma @db.Date UTC-midnight Date
 * using explicit UTC calendar parts without timezone shifting.
 */
function formatPrismaDateOnly(date: Date | null): string | null {
  if (date === null) {
    return null;
  }
  const year = String(date.getUTCFullYear()).padStart(4, '0');
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function toGoalView(
  goal: SavingsGoalDbProjection,
  rawFundBalance: string,
  now: Date = new Date(),
): GoalView {
  const targetAmount = formatMoney(goal.targetAmount.toString());
  const targetDate = formatPrismaDateOnly(goal.targetDate);
  const metrics = computeGoalMetrics(targetAmount, rawFundBalance, targetDate, goal.status, now);

  return {
    id: goal.id,
    fundId: goal.fundId,
    fundName: goal.fund.name,
    fundType: goal.fund.type,
    fundColor: goal.fund.color,
    fundIcon: goal.fund.icon,
    fundIsArchived: goal.fund.isArchived,
    currency: goal.fund.currency,
    name: goal.name,
    targetAmount,
    currentAmount: metrics.currentAmount,
    remainingAmount: metrics.remainingAmount,
    exceededAmount: metrics.exceededAmount,
    progressPercent: metrics.progressPercent,
    targetDate,
    monthlySuggestedAmount: metrics.monthlySuggestedAmount,
    isOverdue: metrics.isOverdue,
    notes: goal.notes,
    status: goal.status,
    completedAt: goal.completedAt ? goal.completedAt.toISOString() : null,
    archivedAt: goal.archivedAt ? goal.archivedAt.toISOString() : null,
    createdAt: goal.createdAt.toISOString(),
    updatedAt: goal.updatedAt.toISOString(),
  };
}

function sortGoalsDeterministic(goals: SavingsGoalDbProjection[]): SavingsGoalDbProjection[] {
  return [...goals].sort((left, right) => {
    const statusCmp = STATUS_ORDER[left.status] - STATUS_ORDER[right.status];
    if (statusCmp !== 0) {
      return statusCmp;
    }

    const currencyCmp = CURRENCY_ORDER[left.fund.currency] - CURRENCY_ORDER[right.fund.currency];
    if (currencyCmp !== 0) {
      return currencyCmp;
    }

    const createdCmp = right.createdAt.getTime() - left.createdAt.getTime();
    if (createdCmp !== 0) {
      return createdCmp;
    }

    return left.id.localeCompare(right.id);
  });
}

@Injectable()
export class GoalsService {
  constructor(private readonly prisma: PrismaService) {}

  async listGoals(
    context: InternalAuthContext,
    payload: ListGoalsTcpPayload = {},
  ): Promise<ListGoalsResponse> {
    const userId = requireAuthenticatedUserId(context);
    const status = payload.status !== undefined ? validateStatus(payload.status) : undefined;
    const currency =
      payload.currency !== undefined ? validateCurrency(payload.currency) : undefined;

    const goals = (await this.prisma.savingsGoal.findMany({
      where: {
        userId,
        ...(status !== undefined ? { status } : {}),
        ...(currency !== undefined ? { fund: { currency } } : {}),
      },
      include: GOAL_INCLUDE,
    })) as unknown as SavingsGoalDbProjection[];

    if (goals.length === 0) {
      return {
        goals: [],
        totalsByCurrency: [],
      };
    }

    const uniqueFundIds = Array.from(new Set(goals.map((goal) => goal.fundId)));
    const aggregations = await this.prisma.fundEntry.groupBy({
      by: ['fundId'],
      where: {
        userId,
        fundId: { in: uniqueFundIds },
      },
      _sum: { signedAmount: true },
    });

    const balanceByFundId = new Map<string, string>();
    for (const row of aggregations) {
      balanceByFundId.set(row.fundId, formatMoney(row._sum.signedAmount?.toString() ?? '0.00'));
    }

    const now = new Date();
    const sortedGoals = sortGoalsDeterministic(goals);
    const goalViews = sortedGoals.map((goal) =>
      toGoalView(goal, balanceByFundId.get(goal.fundId) ?? '0.00', now),
    );

    return {
      goals: goalViews,
      totalsByCurrency: computeGoalTotalsByCurrency(goalViews),
    };
  }

  async getGoalById(
    context: InternalAuthContext,
    payload: GetGoalByIdTcpPayload,
  ): Promise<GetGoalResponse> {
    const userId = requireAuthenticatedUserId(context);
    const id = requireUuid(payload.id, 'id');

    const goal = (await this.prisma.savingsGoal.findFirst({
      where: {
        id,
        userId,
      },
      include: GOAL_INCLUDE,
    })) as unknown as SavingsGoalDbProjection | null;

    if (!goal) {
      throw buildNotFoundRpc('Savings goal not found');
    }

    const aggregation = await this.prisma.fundEntry.aggregate({
      where: {
        userId,
        fundId: goal.fundId,
      },
      _sum: { signedAmount: true },
    });

    const rawBalance = formatMoney(aggregation._sum.signedAmount?.toString() ?? '0.00');
    return {
      goal: toGoalView(goal, rawBalance),
    };
  }

  async createGoal(
    context: InternalAuthContext,
    payload: CreateGoalTcpPayload,
  ): Promise<CreateGoalResponse> {
    const userId = requireAuthenticatedUserId(context);
    const fundId = requireUuid(payload.fundId, 'fundId');
    const name = validateName(payload.name);
    const targetAmount = validatePositiveAmount(payload.targetAmount, 'targetAmount');
    const targetDate = validateOptionalTargetDate(payload.targetDate) ?? null;
    const notes = validateOptionalNotes(payload.notes) ?? null;

    return this.prisma.$transaction(async (tx) => {
      const lockedFunds = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id
        FROM public.funds
        WHERE id = ${fundId}::uuid AND user_id = ${userId}::uuid
        FOR UPDATE
      `;

      if (lockedFunds.length === 0) {
        throw buildNotFoundRpc('Fund not found');
      }

      const fund = await tx.fund.findFirst({
        where: {
          id: fundId,
          userId,
        },
        select: {
          id: true,
          isArchived: true,
        },
      });

      if (!fund) {
        throw buildNotFoundRpc('Fund not found');
      }

      if (fund.isArchived) {
        throw buildConflictRpc('Cannot create a savings goal on an archived fund');
      }

      const existingActive = await tx.savingsGoal.findFirst({
        where: {
          fundId: fund.id,
          userId,
          status: 'ACTIVE',
        },
        select: { id: true },
      });

      if (existingActive) {
        throw buildConflictRpc('Fund already has an active savings goal');
      }

      let created: SavingsGoalDbProjection;
      try {
        created = await tx.savingsGoal.create({
          data: {
            userId,
            fundId: fund.id,
            name,
            targetAmount: new Prisma.Decimal(targetAmount),
            targetDate,
            notes,
            status: 'ACTIVE',
          },
          include: GOAL_INCLUDE,
        });
      } catch (error: unknown) {
        if (isPrismaUniqueViolation(error)) {
          throw buildConflictRpc('Fund already has an active savings goal');
        }
        throw error;
      }

      const aggregation = await tx.fundEntry.aggregate({
        where: {
          userId,
          fundId: fund.id,
        },
        _sum: { signedAmount: true },
      });

      const rawBalance = formatMoney(aggregation._sum.signedAmount?.toString() ?? '0.00');
      return {
        goal: toGoalView(created, rawBalance),
      };
    });
  }

  async updateGoal(
    context: InternalAuthContext,
    payload: UpdateGoalTcpPayload,
  ): Promise<UpdateGoalResponse> {
    const userId = requireAuthenticatedUserId(context);
    const id = requireUuid(payload.id, 'id');

    const hasUpdatableField =
      payload.name !== undefined ||
      payload.targetAmount !== undefined ||
      payload.targetDate !== undefined ||
      payload.notes !== undefined ||
      payload.status !== undefined;

    if (!hasUpdatableField) {
      throw buildBadRequestRpc('At least one field must be provided to update a savings goal');
    }

    const name = payload.name !== undefined ? validateName(payload.name) : undefined;
    const targetAmount =
      payload.targetAmount !== undefined
        ? validatePositiveAmount(payload.targetAmount, 'targetAmount')
        : undefined;
    const targetDate = validateOptionalTargetDate(payload.targetDate);
    const notes = validateOptionalNotes(payload.notes);
    const nextStatus = payload.status !== undefined ? validateStatus(payload.status) : undefined;

    return this.prisma.$transaction(async (tx) => {
      const existing = (await tx.savingsGoal.findFirst({
        where: {
          id,
          userId,
        },
        include: GOAL_INCLUDE,
      })) as unknown as SavingsGoalDbProjection | null;

      if (!existing) {
        throw buildNotFoundRpc('Savings goal not found');
      }

      const isReactivating = nextStatus === 'ACTIVE' && existing.status !== 'ACTIVE';
      if (isReactivating) {
        const lockedFunds = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT id
          FROM public.funds
          WHERE id = ${existing.fundId}::uuid AND user_id = ${userId}::uuid
          FOR UPDATE
        `;

        if (lockedFunds.length === 0) {
          throw buildNotFoundRpc('Fund not found');
        }

        const fund = await tx.fund.findFirst({
          where: {
            id: existing.fundId,
            userId,
          },
          select: {
            id: true,
            isArchived: true,
          },
        });

        if (!fund) {
          throw buildNotFoundRpc('Fund not found');
        }

        if (fund.isArchived) {
          throw buildConflictRpc('Cannot reactivate a savings goal linked to an archived fund');
        }

        const conflictingActive = await tx.savingsGoal.findFirst({
          where: {
            fundId: existing.fundId,
            userId,
            status: 'ACTIVE',
            id: { not: existing.id },
          },
          select: { id: true },
        });

        if (conflictingActive) {
          throw buildConflictRpc('Fund already has an active savings goal');
        }
      }

      const now = new Date();
      const updateData: Prisma.SavingsGoalUpdateInput = {
        ...(name !== undefined ? { name } : {}),
        ...(targetAmount !== undefined ? { targetAmount: new Prisma.Decimal(targetAmount) } : {}),
        ...(targetDate !== undefined ? { targetDate } : {}),
        ...(notes !== undefined ? { notes } : {}),
      };

      if (nextStatus !== undefined) {
        updateData.status = nextStatus;
        if (nextStatus === 'COMPLETED') {
          updateData.completedAt =
            existing.status === 'COMPLETED' && existing.completedAt ? existing.completedAt : now;
          updateData.archivedAt = null;
        } else if (nextStatus === 'ARCHIVED') {
          updateData.archivedAt =
            existing.status === 'ARCHIVED' && existing.archivedAt ? existing.archivedAt : now;
        } else if (isReactivating) {
          updateData.completedAt = null;
          updateData.archivedAt = null;
        }
      }

      let updated: SavingsGoalDbProjection;
      try {
        updated = await tx.savingsGoal.update({
          where: { id: existing.id },
          data: updateData,
          include: GOAL_INCLUDE,
        });
      } catch (error: unknown) {
        if (isPrismaUniqueViolation(error)) {
          throw buildConflictRpc('Fund already has an active savings goal');
        }
        throw error;
      }

      const aggregation = await tx.fundEntry.aggregate({
        where: {
          userId,
          fundId: updated.fundId,
        },
        _sum: { signedAmount: true },
      });

      const rawBalance = formatMoney(aggregation._sum.signedAmount?.toString() ?? '0.00');
      return {
        goal: toGoalView(updated, rawBalance, now),
      };
    });
  }
}
