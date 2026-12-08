import { Injectable } from '@nestjs/common';
import { RpcException } from '@nestjs/microservices';
import {
  CALENDAR_VALIDATION,
  calculateCardBillingCycle,
  CalendarCardMilestoneEventView,
  CalendarCurrencyTotalsView,
  CalendarDayView,
  CalendarEventView,
  CalendarMonthResponse,
  CalendarRecurringEventView,
  CalendarTransactionEventView,
  CalendarTransactionTypeValue,
  CategoryKindUnion,
  FundCurrencyCode,
  generateOccurrenceDatesInWindow,
  GetCalendarMonthTcpPayload,
  getGregorianMonthDateBounds,
  getLimaCurrentMonth,
  getLimaToday,
  InternalAuthContext,
  RecurringFrequencyValue,
  RecurringOccurrenceStatusValue,
  toLimaCalendarDateUtc,
} from '@app/shared';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

const CURRENCY_DISPLAY_ORDER: readonly FundCurrencyCode[] = ['PEN', 'USD'];

interface CategorySummaryProjection {
  id: string;
  name: string;
  color: string | null;
  icon: string | null;
}

interface TransactionCalendarProjection {
  id: string;
  type: CalendarTransactionTypeValue;
  status: 'POSTED';
  amount: { toString(): string };
  currency: FundCurrencyCode;
  occurredOn: Date;
  description: string;
  categoryId: string | null;
  category: CategorySummaryProjection | null;
}

interface RecurringOccurrenceCalendarProjection {
  id: string;
  ruleId: string;
  scheduledDate: Date;
  expectedAmount: { toString(): string };
  currency: FundCurrencyCode;
  status: RecurringOccurrenceStatusValue;
  rule: {
    id: string;
    name: string;
    kind: CategoryKindUnion;
    categoryId: string;
    category: CategorySummaryProjection;
  };
}

interface RecurringRuleCalendarProjection {
  id: string;
  name: string;
  kind: CategoryKindUnion;
  amount: { toString(): string };
  currency: FundCurrencyCode;
  frequency: RecurringFrequencyValue;
  startDate: Date;
  endDate: Date | null;
  anchorDay: number;
  categoryId: string;
  category: CategorySummaryProjection;
}

interface CreditCardCalendarProjection {
  id: string;
  name: string;
  issuer: string | null;
  lastFour: string | null;
  currency: FundCurrencyCode;
  billingCloseDay: number;
  paymentDueDay: number;
}

interface CurrencyTotalsAccumulator {
  executedIncome: Prisma.Decimal;
  executedExpenseGross: Prisma.Decimal;
  executedRefunds: Prisma.Decimal;
  executedTransactionCount: number;
  pendingIncome: Prisma.Decimal;
  pendingExpense: Prisma.Decimal;
  pendingRecurringCount: number;
  pendingOverdueCount: number;
}

interface DayBucket {
  events: CalendarEventView[];
  totalsByCurrency: Map<FundCurrencyCode, CurrencyTotalsAccumulator>;
}

function buildBadRequestRpc(message: string): RpcException {
  return new RpcException({
    statusCode: 400,
    error: 'Bad Request',
    message,
  });
}

function buildUnauthorizedRpc(message: string): RpcException {
  return new RpcException({
    statusCode: 401,
    error: 'Unauthorized',
    message,
  });
}

function requireAuthenticatedUserId(context: InternalAuthContext): string {
  const userId = context?.userId?.trim();
  if (!userId) {
    throw buildUnauthorizedRpc('Missing authenticated user context');
  }
  return userId;
}

function formatDbCalendarDate(date: Date): string {
  const year = String(date.getUTCFullYear()).padStart(4, '0');
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function formatDecimalMoney(value: Prisma.Decimal): string {
  const rounded = value.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
  if (rounded.isZero()) {
    return '0.00';
  }
  return rounded.toFixed(2, Prisma.Decimal.ROUND_HALF_UP);
}

function createEmptyCurrencyAccumulator(): CurrencyTotalsAccumulator {
  return {
    executedIncome: new Prisma.Decimal(0),
    executedExpenseGross: new Prisma.Decimal(0),
    executedRefunds: new Prisma.Decimal(0),
    executedTransactionCount: 0,
    pendingIncome: new Prisma.Decimal(0),
    pendingExpense: new Prisma.Decimal(0),
    pendingRecurringCount: 0,
    pendingOverdueCount: 0,
  };
}

function getOrCreateCurrencyAccumulator(
  map: Map<FundCurrencyCode, CurrencyTotalsAccumulator>,
  currency: FundCurrencyCode,
): CurrencyTotalsAccumulator {
  let acc = map.get(currency);
  if (!acc) {
    acc = createEmptyCurrencyAccumulator();
    map.set(currency, acc);
  }
  return acc;
}

function getOrCreateDayBucket(map: Map<string, DayBucket>, date: string): DayBucket {
  let bucket = map.get(date);
  if (!bucket) {
    bucket = {
      events: [],
      totalsByCurrency: new Map<FundCurrencyCode, CurrencyTotalsAccumulator>(),
    };
    map.set(date, bucket);
  }
  return bucket;
}

function applyTransactionToTotals(
  acc: CurrencyTotalsAccumulator,
  type: CalendarTransactionTypeValue,
  amount: Prisma.Decimal,
): void {
  acc.executedTransactionCount += 1;
  switch (type) {
    case 'INCOME':
      acc.executedIncome = acc.executedIncome.plus(amount);
      break;
    case 'EXPENSE':
      acc.executedExpenseGross = acc.executedExpenseGross.plus(amount);
      break;
    case 'REFUND':
      acc.executedRefunds = acc.executedRefunds.plus(amount);
      break;
    case 'TRANSFER':
    case 'CARD_PAYMENT':
    case 'ADJUSTMENT':
      break;
  }
}

function applyRecurringToTotals(
  acc: CurrencyTotalsAccumulator,
  kind: CategoryKindUnion,
  amount: Prisma.Decimal,
  isOverdue: boolean,
): void {
  acc.pendingRecurringCount += 1;
  if (isOverdue) {
    acc.pendingOverdueCount += 1;
  }
  switch (kind) {
    case 'INCOME':
      acc.pendingIncome = acc.pendingIncome.plus(amount);
      break;
    case 'EXPENSE':
      acc.pendingExpense = acc.pendingExpense.plus(amount);
      break;
  }
}

function serializeTotalsMap(
  map: Map<FundCurrencyCode, CurrencyTotalsAccumulator>,
): CalendarCurrencyTotalsView[] {
  return CURRENCY_DISPLAY_ORDER.filter((currency) => map.has(currency)).map((currency) => {
    const acc = map.get(currency)!;
    const expenseNet = acc.executedExpenseGross.minus(acc.executedRefunds);
    const executedNet = acc.executedIncome.minus(expenseNet);
    const pendingNet = acc.pendingIncome.minus(acc.pendingExpense);

    return {
      currency,
      executed: {
        income: formatDecimalMoney(acc.executedIncome),
        expenseGross: formatDecimalMoney(acc.executedExpenseGross),
        refunds: formatDecimalMoney(acc.executedRefunds),
        expenseNet: formatDecimalMoney(expenseNet),
        net: formatDecimalMoney(executedNet),
        transactionCount: acc.executedTransactionCount,
      },
      pending: {
        income: formatDecimalMoney(acc.pendingIncome),
        expense: formatDecimalMoney(acc.pendingExpense),
        net: formatDecimalMoney(pendingNet),
        recurringCount: acc.pendingRecurringCount,
        overdueCount: acc.pendingOverdueCount,
      },
    };
  });
}

function getEventSortPriority(event: CalendarEventView): number {
  switch (event.kind) {
    case 'RECURRING':
      return event.isOverdue ? 0 : 1;
    case 'CARD_DUE':
      return 2;
    case 'CARD_CLOSING':
      return 3;
    case 'TRANSACTION':
      return 4;
  }
}

function compareCalendarEvents(left: CalendarEventView, right: CalendarEventView): number {
  const priorityDiff = getEventSortPriority(left) - getEventSortPriority(right);
  if (priorityDiff !== 0) {
    return priorityDiff;
  }
  return left.id.localeCompare(right.id);
}

@Injectable()
export class CalendarService {
  constructor(private readonly prisma: PrismaService) {}

  async getCalendarMonth(
    context: InternalAuthContext,
    payload: GetCalendarMonthTcpPayload,
    now: Date = new Date(),
  ): Promise<CalendarMonthResponse> {
    const userId = requireAuthenticatedUserId(context);

    let month: string;
    if (payload.month === undefined) {
      month = getLimaCurrentMonth(now);
    } else if (typeof payload.month !== 'string') {
      throw buildBadRequestRpc('month must be in YYYY-MM format');
    } else {
      const trimmed = payload.month.trim();
      if (!CALENDAR_VALIDATION.YEAR_MONTH_REGEX.test(trimmed)) {
        throw buildBadRequestRpc('month must be in YYYY-MM format');
      }
      month = trimmed;
    }

    const todayLima = getLimaToday(now);
    const { fromDate, toDate } = getGregorianMonthDateBounds(month);
    const fromDateUtc = toLimaCalendarDateUtc(fromDate);
    const toDateUtc = toLimaCalendarDateUtc(toDate);
    const shouldProjectFutureRecurring = toDate >= todayLima;

    const [transactionsRaw, occurrencesRaw, activeRulesRaw, activeCardsRaw] = await Promise.all([
      this.prisma.financialTransaction.findMany({
        where: {
          userId,
          status: 'POSTED',
          type: { not: 'VOID' },
          occurredOn: {
            gte: fromDateUtc,
            lte: toDateUtc,
          },
        },
        include: {
          category: {
            select: {
              id: true,
              name: true,
              color: true,
              icon: true,
            },
          },
        },
        orderBy: [{ occurredOn: 'asc' }, { createdAt: 'asc' }],
      }),
      this.prisma.recurringOccurrence.findMany({
        where: {
          userId,
          scheduledDate: {
            gte: fromDateUtc,
            lte: toDateUtc,
          },
        },
        include: {
          rule: {
            select: {
              id: true,
              name: true,
              kind: true,
              categoryId: true,
              category: {
                select: {
                  id: true,
                  name: true,
                  color: true,
                  icon: true,
                },
              },
            },
          },
        },
        orderBy: [{ scheduledDate: 'asc' }, { createdAt: 'asc' }],
      }),
      shouldProjectFutureRecurring
        ? this.prisma.recurringRule.findMany({
            where: {
              userId,
              isActive: true,
              isArchived: false,
            },
            include: {
              category: {
                select: {
                  id: true,
                  name: true,
                  color: true,
                  icon: true,
                },
              },
            },
            orderBy: [{ createdAt: 'asc' }],
          })
        : Promise.resolve([]),
      this.prisma.creditCard.findMany({
        where: {
          userId,
          isArchived: false,
        },
        orderBy: [{ createdAt: 'asc' }],
      }),
    ]);

    const transactions = transactionsRaw as unknown as TransactionCalendarProjection[];
    const occurrences = occurrencesRaw as unknown as RecurringOccurrenceCalendarProjection[];
    const activeRules = activeRulesRaw as unknown as RecurringRuleCalendarProjection[];
    const activeCards = activeCardsRaw as unknown as CreditCardCalendarProjection[];

    const dayBuckets = new Map<string, DayBucket>();
    const monthTotalsByCurrency = new Map<FundCurrencyCode, CurrencyTotalsAccumulator>();

    // 1. Active ledger transactions (status = POSTED, type != VOID)
    for (const tx of transactions) {
      const date = formatDbCalendarDate(tx.occurredOn);
      const amountDecimal = new Prisma.Decimal(tx.amount.toString());
      const amountFormatted = formatDecimalMoney(amountDecimal);

      const event: CalendarTransactionEventView = {
        kind: 'TRANSACTION',
        id: `tx:${tx.id}`,
        transactionId: tx.id,
        date,
        currency: tx.currency,
        amount: amountFormatted,
        transactionType: tx.type,
        status: 'POSTED',
        description: tx.description,
        categoryId: tx.categoryId,
        categoryName: tx.category?.name ?? null,
        categoryColor: tx.category?.color ?? null,
        categoryIcon: tx.category?.icon ?? null,
      };

      const bucket = getOrCreateDayBucket(dayBuckets, date);
      bucket.events.push(event);

      applyTransactionToTotals(
        getOrCreateCurrencyAccumulator(bucket.totalsByCurrency, tx.currency),
        tx.type,
        amountDecimal,
      );
      applyTransactionToTotals(
        getOrCreateCurrencyAccumulator(monthTotalsByCurrency, tx.currency),
        tx.type,
        amountDecimal,
      );
    }

    // 2. Materialized recurring occurrences (record all keys; emit only PENDING)
    const materializedKeys = new Set<string>();
    for (const occ of occurrences) {
      const date = formatDbCalendarDate(occ.scheduledDate);
      materializedKeys.add(`${occ.ruleId}:${date}`);

      if (occ.status !== 'PENDING') {
        continue;
      }

      const amountDecimal = new Prisma.Decimal(occ.expectedAmount.toString());
      const amountFormatted = formatDecimalMoney(amountDecimal);
      const isOverdue = date < todayLima;

      const event: CalendarRecurringEventView = {
        kind: 'RECURRING',
        id: `occ:${occ.id}`,
        occurrenceId: occ.id,
        ruleId: occ.ruleId,
        date,
        currency: occ.currency,
        amount: amountFormatted,
        recurringKind: occ.rule.kind,
        title: occ.rule.name,
        isOverdue,
        isProjected: false,
        categoryId: occ.rule.categoryId,
        categoryName: occ.rule.category.name,
        categoryColor: occ.rule.category.color,
        categoryIcon: occ.rule.category.icon,
      };

      const bucket = getOrCreateDayBucket(dayBuckets, date);
      bucket.events.push(event);

      applyRecurringToTotals(
        getOrCreateCurrencyAccumulator(bucket.totalsByCurrency, occ.currency),
        occ.rule.kind,
        amountDecimal,
        isOverdue,
      );
      applyRecurringToTotals(
        getOrCreateCurrencyAccumulator(monthTotalsByCurrency, occ.currency),
        occ.rule.kind,
        amountDecimal,
        isOverdue,
      );
    }

    // 3. Read-only in-memory projection for active recurring rules on dates >= todayLima
    if (shouldProjectFutureRecurring && activeRules.length > 0) {
      const projectionWindowStart = fromDate > todayLima ? fromDate : todayLima;

      for (const rule of activeRules) {
        const projectedDates = generateOccurrenceDatesInWindow({
          frequency: rule.frequency,
          startDate: formatDbCalendarDate(rule.startDate),
          endDate: rule.endDate !== null ? formatDbCalendarDate(rule.endDate) : null,
          anchorDay: rule.anchorDay,
          windowStart: projectionWindowStart,
          windowEnd: toDate,
        });

        const amountDecimal = new Prisma.Decimal(rule.amount.toString());
        const amountFormatted = formatDecimalMoney(amountDecimal);

        for (const date of projectedDates) {
          if (materializedKeys.has(`${rule.id}:${date}`)) {
            continue;
          }

          const event: CalendarRecurringEventView = {
            kind: 'RECURRING',
            id: `proj:${rule.id}:${date}`,
            occurrenceId: null,
            ruleId: rule.id,
            date,
            currency: rule.currency,
            amount: amountFormatted,
            recurringKind: rule.kind,
            title: rule.name,
            isOverdue: false,
            isProjected: true,
            categoryId: rule.categoryId,
            categoryName: rule.category.name,
            categoryColor: rule.category.color,
            categoryIcon: rule.category.icon,
          };

          const bucket = getOrCreateDayBucket(dayBuckets, date);
          bucket.events.push(event);

          applyRecurringToTotals(
            getOrCreateCurrencyAccumulator(bucket.totalsByCurrency, rule.currency),
            rule.kind,
            amountDecimal,
            false,
          );
          applyRecurringToTotals(
            getOrCreateCurrencyAccumulator(monthTotalsByCurrency, rule.currency),
            rule.kind,
            amountDecimal,
            false,
          );
        }
      }
    }

    // 4. Active credit card cycle milestones (informational only; never mutate totals)
    const monthPrefix = `${month}-`;
    const monthFirstDay = `${month}-01`;

    for (const card of activeCards) {
      const cycle = calculateCardBillingCycle({
        referenceDateLima: monthFirstDay,
        billingCloseDay: card.billingCloseDay,
        paymentDueDay: card.paymentDueDay,
      });

      const closingDate = cycle.currentCycle.billingEnd;
      if (closingDate.startsWith(monthPrefix)) {
        const closingEvent: CalendarCardMilestoneEventView = {
          kind: 'CARD_CLOSING',
          id: `card-close:${card.id}:${closingDate}`,
          cardId: card.id,
          date: closingDate,
          currency: card.currency,
          amount: null,
          cardName: card.name,
          issuer: card.issuer,
          lastFour: card.lastFour,
        };
        getOrCreateDayBucket(dayBuckets, closingDate).events.push(closingEvent);
      }

      const dueDate = [cycle.nextPaymentDueDate, cycle.currentCycle.paymentDueDate].find(
        (candidate) => candidate.startsWith(monthPrefix),
      );
      if (dueDate !== undefined) {
        const dueEvent: CalendarCardMilestoneEventView = {
          kind: 'CARD_DUE',
          id: `card-due:${card.id}:${dueDate}`,
          cardId: card.id,
          date: dueDate,
          currency: card.currency,
          amount: null,
          cardName: card.name,
          issuer: card.issuer,
          lastFour: card.lastFour,
        };
        getOrCreateDayBucket(dayBuckets, dueDate).events.push(dueEvent);
      }
    }

    const days: CalendarDayView[] = Array.from(dayBuckets.entries())
      .sort(([leftDate], [rightDate]) => leftDate.localeCompare(rightDate))
      .map(([date, bucket]) => ({
        date,
        isToday: date === todayLima,
        totalsByCurrency: serializeTotalsMap(bucket.totalsByCurrency),
        events: [...bucket.events].sort(compareCalendarEvents),
      }));

    return {
      month,
      fromDate,
      toDate,
      todayLima,
      summary: {
        byCurrency: serializeTotalsMap(monthTotalsByCurrency),
      },
      days,
    };
  }
}
