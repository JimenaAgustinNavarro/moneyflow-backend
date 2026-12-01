import { Injectable } from '@nestjs/common';
import { RpcException } from '@nestjs/microservices';
import {
  BUDGET_VALIDATION,
  BudgetView,
  computeBudgetMetrics,
  computeBudgetTotalsByCurrency,
  CopyBudgetsFromPreviousTcpPayload,
  CopyBudgetsResponse,
  CreateBudgetResponse,
  CreateBudgetTcpPayload,
  DeleteBudgetResponse,
  DeleteBudgetTcpPayload,
  formatMoney,
  FundCurrencyCode,
  getGregorianMonthDateBounds,
  getPreviousYearMonth,
  InternalAuthContext,
  isValidYearMonth,
  ListBudgetsResponse,
  ListBudgetsTcpPayload,
  parseMoney,
  resolveBudgetYearMonth,
  toLimaCalendarDateUtc,
  UpdateBudgetResponse,
  UpdateBudgetTcpPayload,
} from '@app/shared';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const POSITIVE_MONEY_REGEX = /^\d{1,12}(\.\d{1,2})?$/;
const MAX_DECIMAL_14_2 = '999999999999.99';
const VALID_CURRENCIES: readonly FundCurrencyCode[] = ['PEN', 'USD'];
const CURRENCY_ORDER: Record<FundCurrencyCode, number> = {
  PEN: 0,
  USD: 1,
};

interface BudgetCategoryProjection {
  id: string;
  name: string;
  color: string | null;
  icon: string | null;
  isArchived: boolean;
}

interface MonthlyBudgetDbProjection {
  id: string;
  userId: string;
  categoryId: string;
  currency: FundCurrencyCode;
  yearMonth: string;
  amount: { toString(): string };
  alertThresholdPercent: number;
  createdAt: Date;
  updatedAt: Date;
  category: BudgetCategoryProjection;
}

interface SourceMonthlyBudgetDbProjection extends Omit<MonthlyBudgetDbProjection, 'category'> {
  category: BudgetCategoryProjection & {
    kind: 'INCOME' | 'EXPENSE';
  };
}

function sortBudgetViews(budgets: BudgetView[]): BudgetView[] {
  return [...budgets].sort((left, right) => {
    const currencyCmp = CURRENCY_ORDER[left.currency] - CURRENCY_ORDER[right.currency];
    if (currencyCmp !== 0) {
      return currencyCmp;
    }
    return left.categoryName.localeCompare(right.categoryName);
  });
}

function addDecimalToMap(
  totals: Map<string, Prisma.Decimal>,
  key: string,
  delta: Prisma.Decimal,
): void {
  const current = totals.get(key) ?? new Prisma.Decimal(0);
  totals.set(key, current.plus(delta));
}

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

function validateYearMonth(raw: unknown, fieldName: string): string {
  if (typeof raw !== 'string' || !isValidYearMonth(raw.trim())) {
    throw buildBadRequestRpc(`${fieldName} must be in YYYY-MM format`);
  }
  return raw.trim();
}

function validatePositiveAmount(raw: unknown, fieldName: string): string {
  if (typeof raw !== 'string' || !POSITIVE_MONEY_REGEX.test(raw.trim())) {
    throw buildBadRequestRpc(
      `${fieldName} must be a positive decimal string with up to 2 decimal places`,
    );
  }
  const trimmed = raw.trim();
  const parsed = parseMoney(trimmed);
  if (parsed.lessThanOrEqualTo(0) || parsed.greaterThan(MAX_DECIMAL_14_2)) {
    throw buildBadRequestRpc(`${fieldName} must be greater than 0.00 and within allowed range`);
  }
  return formatMoney(trimmed);
}

function validateThresholdPercent(raw: unknown): number {
  if (
    typeof raw !== 'number' ||
    !Number.isInteger(raw) ||
    raw < BUDGET_VALIDATION.THRESHOLD_MIN ||
    raw > BUDGET_VALIDATION.THRESHOLD_MAX
  ) {
    throw buildBadRequestRpc(
      `alertThresholdPercent must be an integer between ${BUDGET_VALIDATION.THRESHOLD_MIN} and ${BUDGET_VALIDATION.THRESHOLD_MAX}`,
    );
  }
  return raw;
}

@Injectable()
export class BudgetsService {
  constructor(private readonly prisma: PrismaService) {}

  private buildBudgetView(row: MonthlyBudgetDbProjection, rawNetSpent = '0.00'): BudgetView {
    const formattedAmount = formatMoney(row.amount.toString());
    const metrics = computeBudgetMetrics(formattedAmount, rawNetSpent, row.alertThresholdPercent);

    return {
      id: row.id,
      categoryId: row.categoryId,
      categoryName: row.category.name,
      categoryColor: row.category.color,
      categoryIcon: row.category.icon,
      categoryIsArchived: row.category.isArchived,
      currency: row.currency,
      yearMonth: row.yearMonth,
      amount: formattedAmount,
      alertThresholdPercent: row.alertThresholdPercent,
      spentAmount: metrics.spentAmount,
      remainingAmount: metrics.remainingAmount,
      exceededAmount: metrics.exceededAmount,
      usagePercent: metrics.usagePercent,
      alertStatus: metrics.alertStatus,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private async computeSpentByKey(
    userId: string,
    yearMonth: string,
    targets: ReadonlyArray<{ categoryId: string; currency: FundCurrencyCode }>,
  ): Promise<Map<string, string>> {
    if (targets.length === 0) {
      return new Map();
    }

    const categoryIds = Array.from(new Set(targets.map((target) => target.categoryId)));
    const currencies = Array.from(new Set(targets.map((target) => target.currency)));
    const { fromDate, toDate } = getGregorianMonthDateBounds(yearMonth);
    const fromDateUtc = toLimaCalendarDateUtc(fromDate);
    const toDateUtc = toLimaCalendarDateUtc(toDate);

    const [simpleExpenseGroups, splitRows, refundGroups] = await Promise.all([
      this.prisma.financialTransaction.groupBy({
        by: ['categoryId', 'currency'],
        where: {
          userId,
          type: 'EXPENSE',
          status: 'POSTED',
          categoryId: { in: categoryIds },
          currency: { in: currencies },
          occurredOn: { gte: fromDateUtc, lte: toDateUtc },
          transactionSplits: { none: {} },
        },
        _sum: { amount: true },
      }),
      this.prisma.transactionSplit.findMany({
        where: {
          userId,
          categoryId: { in: categoryIds },
          transaction: {
            userId,
            type: 'EXPENSE',
            status: 'POSTED',
            currency: { in: currencies },
            occurredOn: { gte: fromDateUtc, lte: toDateUtc },
          },
        },
        select: {
          categoryId: true,
          amount: true,
          transaction: {
            select: {
              currency: true,
            },
          },
        },
      }),
      this.prisma.financialTransaction.groupBy({
        by: ['categoryId', 'currency'],
        where: {
          userId,
          type: 'REFUND',
          status: 'POSTED',
          categoryId: { in: categoryIds },
          currency: { in: currencies },
          occurredOn: { gte: fromDateUtc, lte: toDateUtc },
        },
        _sum: { amount: true },
      }),
    ]);

    const totals = new Map<string, Prisma.Decimal>();

    for (const entry of simpleExpenseGroups) {
      if (entry.categoryId && entry._sum.amount) {
        const key = `${entry.categoryId}:${entry.currency}`;
        addDecimalToMap(totals, key, new Prisma.Decimal(entry._sum.amount.toString()));
      }
    }

    for (const split of splitRows) {
      const key = `${split.categoryId}:${split.transaction.currency}`;
      addDecimalToMap(totals, key, new Prisma.Decimal(split.amount.toString()));
    }

    for (const entry of refundGroups) {
      if (entry.categoryId && entry._sum.amount) {
        const key = `${entry.categoryId}:${entry.currency}`;
        addDecimalToMap(totals, key, new Prisma.Decimal(entry._sum.amount.toString()).negated());
      }
    }

    const result = new Map<string, string>();
    for (const [key, value] of totals.entries()) {
      result.set(key, value.toFixed(2, Prisma.Decimal.ROUND_HALF_UP));
    }
    return result;
  }

  async listBudgets(
    context: InternalAuthContext,
    payload: ListBudgetsTcpPayload,
  ): Promise<ListBudgetsResponse> {
    const userId = requireAuthenticatedUserId(context);

    let yearMonth: string;
    try {
      yearMonth = resolveBudgetYearMonth(payload.yearMonth);
    } catch {
      throw buildBadRequestRpc('yearMonth must be in YYYY-MM format');
    }

    const currency =
      payload.currency !== undefined ? validateCurrency(payload.currency) : undefined;

    const rows = (await this.prisma.monthlyBudget.findMany({
      where: {
        userId,
        yearMonth,
        ...(currency !== undefined ? { currency } : {}),
      },
      include: {
        category: {
          select: {
            id: true,
            name: true,
            color: true,
            icon: true,
            isArchived: true,
          },
        },
      },
    })) as unknown as MonthlyBudgetDbProjection[];

    const spentByKey = await this.computeSpentByKey(userId, yearMonth, rows);
    const budgets = sortBudgetViews(
      rows.map((row) =>
        this.buildBudgetView(row, spentByKey.get(`${row.categoryId}:${row.currency}`) ?? '0.00'),
      ),
    );

    return {
      yearMonth,
      budgets,
      totalsByCurrency: computeBudgetTotalsByCurrency(budgets),
    };
  }

  async createBudget(
    context: InternalAuthContext,
    payload: CreateBudgetTcpPayload,
  ): Promise<CreateBudgetResponse> {
    const userId = requireAuthenticatedUserId(context);
    const categoryId = requireUuid(payload.categoryId, 'categoryId');
    const currency = validateCurrency(payload.currency);
    const yearMonth = validateYearMonth(payload.yearMonth, 'yearMonth');
    const amount = validatePositiveAmount(payload.amount, 'amount');
    const alertThresholdPercent =
      payload.alertThresholdPercent !== undefined
        ? validateThresholdPercent(payload.alertThresholdPercent)
        : BUDGET_VALIDATION.DEFAULT_THRESHOLD_PERCENT;

    const category = await this.prisma.category.findUnique({
      where: { id: categoryId },
      select: {
        id: true,
        userId: true,
        isSystem: true,
        kind: true,
        isArchived: true,
      },
    });

    if (!category || (!category.isSystem && category.userId !== userId)) {
      throw buildNotFoundRpc('Category not found');
    }

    if (category.kind !== 'EXPENSE') {
      throw buildBadRequestRpc('Budgets can only be assigned to EXPENSE categories');
    }

    if (category.isArchived) {
      throw buildConflictRpc('Cannot create budget for an archived category');
    }

    try {
      const created = (await this.prisma.monthlyBudget.create({
        data: {
          userId,
          categoryId,
          currency,
          yearMonth,
          amount,
          alertThresholdPercent,
        },
        include: {
          category: {
            select: {
              id: true,
              name: true,
              color: true,
              icon: true,
              isArchived: true,
            },
          },
        },
      })) as unknown as MonthlyBudgetDbProjection;

      const spentByKey = await this.computeSpentByKey(userId, yearMonth, [created]);
      return {
        budget: this.buildBudgetView(
          created,
          spentByKey.get(`${created.categoryId}:${created.currency}`) ?? '0.00',
        ),
      };
    } catch (error) {
      if (isPrismaUniqueViolation(error)) {
        throw buildConflictRpc(
          'A budget already exists for this category, currency, and yearMonth',
        );
      }
      throw error;
    }
  }

  async updateBudget(
    context: InternalAuthContext,
    payload: UpdateBudgetTcpPayload,
  ): Promise<UpdateBudgetResponse> {
    const userId = requireAuthenticatedUserId(context);
    const id = requireUuid(payload.id, 'id');

    if (payload.amount === undefined && payload.alertThresholdPercent === undefined) {
      throw buildBadRequestRpc('At least one of amount or alertThresholdPercent must be provided');
    }

    const amount =
      payload.amount !== undefined ? validatePositiveAmount(payload.amount, 'amount') : undefined;
    const alertThresholdPercent =
      payload.alertThresholdPercent !== undefined
        ? validateThresholdPercent(payload.alertThresholdPercent)
        : undefined;

    const existing = await this.prisma.monthlyBudget.findFirst({
      where: { id, userId },
      select: { id: true },
    });

    if (!existing) {
      throw buildNotFoundRpc('Budget not found');
    }

    const updated = (await this.prisma.monthlyBudget.update({
      where: { id: existing.id },
      data: {
        ...(amount !== undefined ? { amount } : {}),
        ...(alertThresholdPercent !== undefined ? { alertThresholdPercent } : {}),
      },
      include: {
        category: {
          select: {
            id: true,
            name: true,
            color: true,
            icon: true,
            isArchived: true,
          },
        },
      },
    })) as unknown as MonthlyBudgetDbProjection;

    const spentByKey = await this.computeSpentByKey(userId, updated.yearMonth, [updated]);
    return {
      budget: this.buildBudgetView(
        updated,
        spentByKey.get(`${updated.categoryId}:${updated.currency}`) ?? '0.00',
      ),
    };
  }

  async copyBudgetsFromPrevious(
    context: InternalAuthContext,
    payload: CopyBudgetsFromPreviousTcpPayload,
  ): Promise<CopyBudgetsResponse> {
    const userId = requireAuthenticatedUserId(context);

    let targetYearMonth: string;
    try {
      targetYearMonth = resolveBudgetYearMonth(payload.targetYearMonth);
    } catch {
      throw buildBadRequestRpc('targetYearMonth must be in YYYY-MM format');
    }

    const sourceYearMonth = getPreviousYearMonth(targetYearMonth);

    const { createdRows, skippedExistingCount, skippedInactiveCategoryCount } =
      await this.prisma.$transaction(async (tx) => {
        const sourceBudgets = (await tx.monthlyBudget.findMany({
          where: {
            userId,
            yearMonth: sourceYearMonth,
          },
          include: {
            category: {
              select: {
                id: true,
                name: true,
                color: true,
                icon: true,
                kind: true,
                isArchived: true,
              },
            },
          },
        })) as unknown as SourceMonthlyBudgetDbProjection[];

        const eligibleSourceBudgets = sourceBudgets.filter(
          (item) => item.category.kind === 'EXPENSE' && !item.category.isArchived,
        );
        const inactiveCount = sourceBudgets.length - eligibleSourceBudgets.length;

        if (eligibleSourceBudgets.length === 0) {
          return {
            createdRows: [] as MonthlyBudgetDbProjection[],
            skippedExistingCount: 0,
            skippedInactiveCategoryCount: inactiveCount,
          };
        }

        const insertedRows = (await tx.monthlyBudget.createManyAndReturn({
          data: eligibleSourceBudgets.map((item) => ({
            userId,
            categoryId: item.categoryId,
            currency: item.currency,
            yearMonth: targetYearMonth,
            amount: item.amount.toString(),
            alertThresholdPercent: item.alertThresholdPercent,
          })),
          skipDuplicates: true,
          include: {
            category: {
              select: {
                id: true,
                name: true,
                color: true,
                icon: true,
                isArchived: true,
              },
            },
          },
        })) as unknown as MonthlyBudgetDbProjection[];

        return {
          createdRows: insertedRows,
          skippedExistingCount: eligibleSourceBudgets.length - insertedRows.length,
          skippedInactiveCategoryCount: inactiveCount,
        };
      });

    if (createdRows.length === 0) {
      return {
        sourceYearMonth,
        targetYearMonth,
        createdCount: 0,
        skippedExistingCount,
        skippedInactiveCategoryCount,
        createdBudgets: [],
      };
    }

    const spentByKey = await this.computeSpentByKey(userId, targetYearMonth, createdRows);
    const createdBudgets = sortBudgetViews(
      createdRows.map((row) =>
        this.buildBudgetView(row, spentByKey.get(`${row.categoryId}:${row.currency}`) ?? '0.00'),
      ),
    );

    return {
      sourceYearMonth,
      targetYearMonth,
      createdCount: createdBudgets.length,
      skippedExistingCount,
      skippedInactiveCategoryCount,
      createdBudgets,
    };
  }

  async deleteBudget(
    context: InternalAuthContext,
    payload: DeleteBudgetTcpPayload,
  ): Promise<DeleteBudgetResponse> {
    const userId = requireAuthenticatedUserId(context);
    const id = requireUuid(payload.id, 'id');

    const existing = await this.prisma.monthlyBudget.findFirst({
      where: { id, userId },
      select: { id: true },
    });

    if (!existing) {
      throw buildNotFoundRpc('Budget not found');
    }

    await this.prisma.monthlyBudget.delete({
      where: { id: existing.id },
    });

    return {
      deleted: true,
      id: existing.id,
    };
  }
}
