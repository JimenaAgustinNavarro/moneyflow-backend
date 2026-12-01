import { Injectable } from '@nestjs/common';
import { RpcException } from '@nestjs/microservices';
import {
  ArchiveCardResponse,
  buildCardInstallmentSchedule,
  CARD_VALIDATION,
  CardCurrencyTotalsView,
  CardInstallmentStatusValue,
  CardInstallmentView,
  CardLifecycleTcpPayload,
  CardOperationKindValue,
  CardOperationStatusValue,
  CardOperationView,
  CardView,
  CreateCardResponse,
  CreateCardTcpPayload,
  formatMoney,
  FundCurrencyCode,
  FundEntryView,
  GetCardByIdTcpPayload,
  GetCardResponse,
  getLimaToday,
  InternalAuthContext,
  isValidGregorianDate,
  ListCardInstallmentsResponse,
  ListCardInstallmentsTcpPayload,
  ListCardOperationsResponse,
  ListCardOperationsTcpPayload,
  ListCardsResponse,
  ListCardsTcpPayload,
  parseMoney,
  RecordCardPaymentResponse,
  RecordCardPaymentTcpPayload,
  RecordCardPurchaseResponse,
  RecordCardPurchaseTcpPayload,
  splitInstallmentAmounts,
  TransactionDetailView,
  TransactionStatusValue,
  TransactionTypeValue,
  UpdateCardResponse,
  UpdateCardTcpPayload,
} from '@app/shared';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const POSITIVE_CREDIT_LIMIT_REGEX = /^\d{1,12}(\.\d{1,2})?$/;
const MAX_CREDIT_LIMIT = '999999999999.99';
const DEFAULT_PAGE = 1;
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

const VALID_CURRENCIES: readonly FundCurrencyCode[] = ['PEN', 'USD'];
const VALID_OPERATION_KINDS: readonly CardOperationKindValue[] = ['PURCHASE', 'PAYMENT'];
const VALID_OPERATION_STATUSES: readonly CardOperationStatusValue[] = ['POSTED', 'VOIDED'];
const VALID_INSTALLMENT_STATUSES: readonly CardInstallmentStatusValue[] = ['SCHEDULED', 'VOIDED'];

// Explicit ordering without ternary chains
const CURRENCY_DISPLAY_ORDER: FundCurrencyCode[] = ['PEN', 'USD'];

// ---------------------------------------------------------------------------
// DB projection
// ---------------------------------------------------------------------------

interface CreditCardDbProjection {
  id: string;
  userId: string;
  name: string;
  issuer: string | null;
  lastFour: string | null;
  currency: FundCurrencyCode;
  creditLimit: { toString(): string };
  currentDebt: { toString(): string };
  billingCloseDay: number;
  paymentDueDay: number;
  isArchived: boolean;
  createdAt: Date;
  updatedAt: Date;
}

interface CardOperationDbProjection {
  id: string;
  creditCardId: string;
  transactionId: string;
  kind: CardOperationKindValue;
  status: CardOperationStatusValue;
  amount: { toString(): string };
  currency: FundCurrencyCode;
  occurredOn: Date;
  description: string;
  notes: string | null;
  categoryId: string | null;
  fundId: string | null;
  installmentsCount: number | null;
  createdAt: Date;
  updatedAt: Date;
}

interface CardInstallmentDbProjection {
  id: string;
  operationId: string;
  creditCardId: string;
  installmentNumber: number;
  totalInstallments: number;
  amount: { toString(): string };
  currency: FundCurrencyCode;
  billingStart: Date;
  billingEnd: Date;
  paymentDueDate: Date;
  status: CardInstallmentStatusValue;
  createdAt: Date;
  updatedAt: Date;
}

interface CardFundEntryDbProjection {
  id: string;
  fundId: string;
  signedAmount: { toString(): string };
  currency: FundCurrencyCode;
  occurredOn: Date;
  createdAt: Date;
}

interface CardTransactionDbProjection {
  id: string;
  type: TransactionTypeValue;
  status: TransactionStatusValue;
  amount: { toString(): string };
  currency: FundCurrencyCode;
  occurredOn: Date;
  recordedAt: Date;
  description: string;
  notes: string | null;
  categoryId: string | null;
  relatedTransactionId: string | null;
  idempotencyKey: string | null;
  createdAt: Date;
  updatedAt: Date;
  fundEntries?: CardFundEntryDbProjection[];
  creditCardOperation?:
    | (CardOperationDbProjection & {
        installments: CardInstallmentDbProjection[];
      })
    | null;
}

// ---------------------------------------------------------------------------
// RPC error helpers
// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------
// Monetary helpers
// ---------------------------------------------------------------------------

function formatCardMoney(val: { toString(): string } | Prisma.Decimal): string {
  const rounded = new Prisma.Decimal(val.toString()).toDecimalPlaces(
    2,
    Prisma.Decimal.ROUND_HALF_UP,
  );
  return rounded.isZero() ? '0.00' : rounded.toFixed(2);
}

function computeAvailableCredit(
  creditLimit: { toString(): string },
  currentDebt: { toString(): string },
): string {
  const limit = new Prisma.Decimal(creditLimit.toString());
  const debt = new Prisma.Decimal(currentDebt.toString());
  const avail = limit.minus(debt).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
  return avail.isZero() ? '0.00' : avail.toFixed(2);
}

function validatePositiveCreditLimit(raw: unknown, fieldName: string): string {
  if (typeof raw !== 'string' || !POSITIVE_CREDIT_LIMIT_REGEX.test(raw)) {
    throw buildBadRequestRpc(
      `${fieldName} must be a positive decimal string with up to 2 decimal places`,
    );
  }
  let parsed: Prisma.Decimal;
  try {
    parsed = parseMoney(raw);
  } catch {
    throw buildBadRequestRpc(`Invalid ${fieldName}`);
  }
  if (parsed.lessThanOrEqualTo(0) || parsed.greaterThan(MAX_CREDIT_LIMIT)) {
    throw buildBadRequestRpc(`${fieldName} must be greater than 0.00 and within allowed range`);
  }
  return formatMoney(raw);
}

function validateCycleDay(raw: unknown, fieldName: string): number {
  if (
    typeof raw !== 'number' ||
    !Number.isInteger(raw) ||
    raw < CARD_VALIDATION.CYCLE_DAY_MIN ||
    raw > CARD_VALIDATION.CYCLE_DAY_MAX
  ) {
    throw buildBadRequestRpc(
      `${fieldName} must be an integer between ${CARD_VALIDATION.CYCLE_DAY_MIN} and ${CARD_VALIDATION.CYCLE_DAY_MAX}`,
    );
  }
  return raw;
}

function normalizeRequiredName(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw buildBadRequestRpc('name must be a string');
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > CARD_VALIDATION.NAME_MAX) {
    throw buildBadRequestRpc(`name must be between 1 and ${CARD_VALIDATION.NAME_MAX} characters`);
  }
  return trimmed;
}

function normalizeOptionalIssuer(raw: unknown): string | null | undefined {
  if (raw === undefined) return undefined;
  if (raw === null) return null;
  if (typeof raw !== 'string') {
    throw buildBadRequestRpc('issuer must be a string or null');
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  if (trimmed.length > CARD_VALIDATION.ISSUER_MAX) {
    throw buildBadRequestRpc(`issuer cannot exceed ${CARD_VALIDATION.ISSUER_MAX} characters`);
  }
  return trimmed;
}

function normalizeOptionalLastFour(raw: unknown): string | null | undefined {
  if (raw === undefined) return undefined;
  if (raw === null) return null;
  if (typeof raw !== 'string') {
    throw buildBadRequestRpc('lastFour must be a 4-digit string or null');
  }
  const trimmed = raw.trim();
  if (!CARD_VALIDATION.LAST_FOUR_REGEX.test(trimmed)) {
    throw buildBadRequestRpc('lastFour must be exactly 4 digits (0-9)');
  }
  return trimmed;
}

function normalizeRequiredDescription(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw buildBadRequestRpc('description must be a string');
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > CARD_VALIDATION.DESCRIPTION_MAX) {
    throw buildBadRequestRpc(
      `description must be between 1 and ${CARD_VALIDATION.DESCRIPTION_MAX} characters`,
    );
  }
  return trimmed;
}

function normalizeOptionalNotes(raw: unknown): string | null {
  if (raw === undefined || raw === null) {
    return null;
  }
  if (typeof raw !== 'string') {
    throw buildBadRequestRpc('notes must be a string or null');
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return null;
  }
  if (trimmed.length > CARD_VALIDATION.NOTES_MAX) {
    throw buildBadRequestRpc(`notes cannot exceed ${CARD_VALIDATION.NOTES_MAX} characters`);
  }
  return trimmed;
}

function validateInstallmentsCount(raw: unknown): number {
  if (
    typeof raw !== 'number' ||
    !Number.isInteger(raw) ||
    raw < CARD_VALIDATION.INSTALLMENTS_MIN ||
    raw > CARD_VALIDATION.INSTALLMENTS_MAX
  ) {
    throw buildBadRequestRpc(
      `installments must be an integer between ${CARD_VALIDATION.INSTALLMENTS_MIN} and ${CARD_VALIDATION.INSTALLMENTS_MAX}`,
    );
  }
  return raw;
}

function requireIdempotencyKey(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw buildBadRequestRpc('Idempotency-Key header is required');
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > CARD_VALIDATION.IDEMPOTENCY_KEY_MAX) {
    throw buildBadRequestRpc(
      `Idempotency-Key must be between 1 and ${CARD_VALIDATION.IDEMPOTENCY_KEY_MAX} characters`,
    );
  }
  return trimmed;
}

function requireGregorianDate(raw: unknown, fieldName: string): string {
  if (typeof raw !== 'string') {
    throw buildBadRequestRpc(`${fieldName} must be a valid Gregorian date in YYYY-MM-DD format`);
  }
  const trimmed = raw.trim();
  if (!isValidGregorianDate(trimmed)) {
    throw buildBadRequestRpc(`${fieldName} must be a valid Gregorian date in YYYY-MM-DD format`);
  }
  return trimmed;
}

function toLimaCalendarDateUtc(dateStr: string): Date {
  const [yearStr, monthStr, dayStr] = dateStr.split('-');
  return new Date(Date.UTC(Number(yearStr), Number(monthStr) - 1, Number(dayStr)));
}

function formatDbCalendarDate(date: Date): string {
  const year = String(date.getUTCFullYear()).padStart(4, '0');
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function normalizePagination(pageRaw: unknown, limitRaw: unknown): { page: number; limit: number } {
  let page = DEFAULT_PAGE;
  if (pageRaw !== undefined) {
    if (typeof pageRaw !== 'number' || !Number.isInteger(pageRaw) || pageRaw < 1) {
      throw buildBadRequestRpc('page must be a positive integer');
    }
    page = pageRaw;
  }

  let limit = DEFAULT_LIMIT;
  if (limitRaw !== undefined) {
    if (
      typeof limitRaw !== 'number' ||
      !Number.isInteger(limitRaw) ||
      limitRaw < 1 ||
      limitRaw > MAX_LIMIT
    ) {
      throw buildBadRequestRpc(`limit must be an integer between 1 and ${MAX_LIMIT}`);
    }
    limit = limitRaw;
  }

  return { page, limit };
}

// ---------------------------------------------------------------------------
// View mappers
// ---------------------------------------------------------------------------

function toCardView(card: CreditCardDbProjection): CardView {
  return {
    id: card.id,
    name: card.name,
    issuer: card.issuer,
    lastFour: card.lastFour,
    currency: card.currency,
    creditLimit: formatCardMoney(card.creditLimit),
    currentDebt: formatCardMoney(card.currentDebt),
    availableCredit: computeAvailableCredit(card.creditLimit, card.currentDebt),
    billingCloseDay: card.billingCloseDay,
    paymentDueDay: card.paymentDueDay,
    isArchived: card.isArchived,
    createdAt: card.createdAt.toISOString(),
    updatedAt: card.updatedAt.toISOString(),
  };
}

function toCardOperationView(op: CardOperationDbProjection): CardOperationView {
  return {
    id: op.id,
    creditCardId: op.creditCardId,
    transactionId: op.transactionId,
    kind: op.kind,
    status: op.status,
    amount: formatCardMoney(op.amount),
    currency: op.currency,
    occurredOn: formatDbCalendarDate(op.occurredOn),
    description: op.description,
    notes: op.notes ?? null,
    categoryId: op.categoryId ?? null,
    fundId: op.fundId ?? null,
    installmentsCount: op.installmentsCount ?? null,
    createdAt: op.createdAt.toISOString(),
    updatedAt: op.updatedAt.toISOString(),
  };
}

function toCardInstallmentView(inst: CardInstallmentDbProjection): CardInstallmentView {
  return {
    id: inst.id,
    operationId: inst.operationId,
    creditCardId: inst.creditCardId,
    installmentNumber: inst.installmentNumber,
    totalInstallments: inst.totalInstallments,
    amount: formatCardMoney(inst.amount),
    currency: inst.currency,
    billingStart: formatDbCalendarDate(inst.billingStart),
    billingEnd: formatDbCalendarDate(inst.billingEnd),
    paymentDueDate: formatDbCalendarDate(inst.paymentDueDate),
    status: inst.status,
    createdAt: inst.createdAt.toISOString(),
    updatedAt: inst.updatedAt.toISOString(),
  };
}

function buildDefaultPaymentDescription(cardName: string): string {
  return `Pago de tarjeta: ${cardName}`.slice(0, CARD_VALIDATION.DESCRIPTION_MAX).trim();
}

function toCardFundEntryView(entry: CardFundEntryDbProjection): FundEntryView {
  return {
    id: entry.id,
    fundId: entry.fundId,
    signedAmount: formatCardMoney(entry.signedAmount),
    currency: entry.currency,
    occurredOn: formatDbCalendarDate(entry.occurredOn),
    createdAt: entry.createdAt.toISOString(),
  };
}

function toCardTransactionDetailView(txRecord: CardTransactionDbProjection): TransactionDetailView {
  return {
    id: txRecord.id,
    type: txRecord.type,
    status: txRecord.status,
    amount: formatCardMoney(txRecord.amount),
    currency: txRecord.currency,
    occurredOn: formatDbCalendarDate(txRecord.occurredOn),
    recordedAt: txRecord.recordedAt.toISOString(),
    description: txRecord.description,
    notes: txRecord.notes ?? null,
    categoryId: txRecord.categoryId ?? null,
    relatedTransactionId: txRecord.relatedTransactionId ?? null,
    idempotencyKey: txRecord.idempotencyKey ?? null,
    createdAt: txRecord.createdAt.toISOString(),
    updatedAt: txRecord.updatedAt.toISOString(),
    entries: (txRecord.fundEntries ?? []).map(toCardFundEntryView),
    splits: [],
  };
}

// ---------------------------------------------------------------------------
// Service
// ---------------------------------------------------------------------------

@Injectable()
export class CardsService {
  constructor(private readonly prisma: PrismaService) {}

  async createCard(
    context: InternalAuthContext,
    payload: CreateCardTcpPayload,
  ): Promise<CreateCardResponse> {
    const userId = requireAuthenticatedUserId(context);
    const name = normalizeRequiredName(payload.name);

    if (!VALID_CURRENCIES.includes(payload.currency)) {
      throw buildBadRequestRpc('currency must be PEN or USD');
    }

    const creditLimit = validatePositiveCreditLimit(payload.creditLimit, 'creditLimit');
    const billingCloseDay = validateCycleDay(payload.billingCloseDay, 'billingCloseDay');
    const paymentDueDay = validateCycleDay(payload.paymentDueDay, 'paymentDueDay');
    const issuer = normalizeOptionalIssuer(payload.issuer);
    const lastFour = normalizeOptionalLastFour(payload.lastFour);

    // Pre-check uniqueness: active card with same name (case-insensitive) for user
    const existing = await this.prisma.$queryRaw<Array<{ id: string }>>`
      SELECT id
      FROM public.credit_cards
      WHERE user_id = ${userId}::uuid
        AND LOWER(BTRIM(name)) = LOWER(BTRIM(${name}))
        AND is_archived = FALSE
      LIMIT 1
    `;
    if (existing.length > 0) {
      throw buildConflictRpc('An active credit card with this name already exists');
    }

    try {
      const card = await this.prisma.creditCard.create({
        data: {
          userId,
          name,
          issuer: issuer !== undefined ? issuer : null,
          lastFour: lastFour !== undefined ? lastFour : null,
          currency: payload.currency,
          creditLimit,
          currentDebt: '0.00',
          billingCloseDay,
          paymentDueDay,
          isArchived: false,
        },
      });

      return { card: toCardView(card) };
    } catch (error) {
      if (isPrismaUniqueViolation(error)) {
        throw buildConflictRpc('An active credit card with this name already exists');
      }
      throw error;
    }
  }

  async listCards(
    context: InternalAuthContext,
    payload: ListCardsTcpPayload,
  ): Promise<ListCardsResponse> {
    const userId = requireAuthenticatedUserId(context);

    if (payload.currency !== undefined && !VALID_CURRENCIES.includes(payload.currency)) {
      throw buildBadRequestRpc('currency must be PEN or USD');
    }

    const includeArchived = payload.includeArchived === true;

    const cards = await this.prisma.creditCard.findMany({
      where: {
        userId,
        ...(includeArchived ? {} : { isArchived: false }),
        ...(payload.currency !== undefined ? { currency: payload.currency } : {}),
      },
      orderBy: [{ isArchived: 'asc' }, { createdAt: 'desc' }],
    });

    const cardViews: CardView[] = cards.map((c) =>
      toCardView(c as unknown as CreditCardDbProjection),
    );

    // totalsByCurrency: ONLY active cards, in explicit order PEN then USD
    const totalsMap = new Map<
      FundCurrencyCode,
      { totalCreditLimit: Prisma.Decimal; totalCurrentDebt: Prisma.Decimal; cardCount: number }
    >();

    for (const card of cards) {
      // Exclude archived cards from totals even when includeArchived = true
      if (card.isArchived) continue;

      // Apply currency filter to totals as well
      if (payload.currency !== undefined && card.currency !== payload.currency) continue;

      const existing = totalsMap.get(card.currency);
      const limit = new Prisma.Decimal(card.creditLimit.toString());
      const debt = new Prisma.Decimal(card.currentDebt.toString());

      if (existing) {
        existing.totalCreditLimit = existing.totalCreditLimit.plus(limit);
        existing.totalCurrentDebt = existing.totalCurrentDebt.plus(debt);
        existing.cardCount += 1;
      } else {
        totalsMap.set(card.currency, {
          totalCreditLimit: limit,
          totalCurrentDebt: debt,
          cardCount: 1,
        });
      }
    }

    const totalsByCurrency: CardCurrencyTotalsView[] = CURRENCY_DISPLAY_ORDER.filter((cur) =>
      totalsMap.has(cur),
    ).map((cur) => {
      const t = totalsMap.get(cur)!;
      const totalLimit = t.totalCreditLimit.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
      const totalDebt = t.totalCurrentDebt.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
      const totalAvail = totalLimit
        .minus(totalDebt)
        .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
      return {
        currency: cur,
        totalCreditLimit: totalLimit.isZero() ? '0.00' : totalLimit.toFixed(2),
        totalCurrentDebt: totalDebt.isZero() ? '0.00' : totalDebt.toFixed(2),
        totalAvailableCredit: totalAvail.isZero() ? '0.00' : totalAvail.toFixed(2),
        cardCount: t.cardCount,
      };
    });

    return { cards: cardViews, totalsByCurrency };
  }

  async getCardById(
    context: InternalAuthContext,
    payload: GetCardByIdTcpPayload,
  ): Promise<GetCardResponse> {
    const userId = requireAuthenticatedUserId(context);
    const id = requireUuid(payload.id, 'id');

    const card = await this.prisma.creditCard.findFirst({
      where: { id, userId },
    });

    if (!card) {
      throw buildNotFoundRpc('Credit card not found');
    }

    return { card: toCardView(card) };
  }

  async updateCard(
    context: InternalAuthContext,
    payload: UpdateCardTcpPayload,
  ): Promise<UpdateCardResponse> {
    const userId = requireAuthenticatedUserId(context);
    const id = requireUuid(payload.id, 'id');

    const hasUpdatableField =
      payload.name !== undefined ||
      payload.creditLimit !== undefined ||
      payload.billingCloseDay !== undefined ||
      payload.paymentDueDay !== undefined ||
      payload.issuer !== undefined ||
      payload.lastFour !== undefined;

    if (!hasUpdatableField) {
      throw buildBadRequestRpc('At least one updatable field must be provided');
    }

    const nextName = payload.name !== undefined ? normalizeRequiredName(payload.name) : undefined;
    const nextCreditLimit =
      payload.creditLimit !== undefined
        ? validatePositiveCreditLimit(payload.creditLimit, 'creditLimit')
        : undefined;
    const nextBillingCloseDay =
      payload.billingCloseDay !== undefined
        ? validateCycleDay(payload.billingCloseDay, 'billingCloseDay')
        : undefined;
    const nextPaymentDueDay =
      payload.paymentDueDay !== undefined
        ? validateCycleDay(payload.paymentDueDay, 'paymentDueDay')
        : undefined;
    const nextIssuer = normalizeOptionalIssuer(payload.issuer);
    const nextLastFour = normalizeOptionalLastFour(payload.lastFour);

    try {
      return await this.prisma.$transaction(async (tx) => {
        // Lock level (4) credit_cards
        const lockedRows = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT id
          FROM public.credit_cards
          WHERE id = ${id}::uuid AND user_id = ${userId}::uuid
          FOR UPDATE
        `;

        if (lockedRows.length === 0) {
          throw buildNotFoundRpc('Credit card not found');
        }

        const card = await tx.creditCard.findFirst({
          where: { id, userId },
        });

        if (!card) {
          throw buildNotFoundRpc('Credit card not found');
        }

        if (card.isArchived) {
          throw buildConflictRpc('Cannot update an archived credit card');
        }

        // If credit limit is being lowered, verify it doesn't go below current debt
        if (nextCreditLimit !== undefined) {
          const newLimit = new Prisma.Decimal(nextCreditLimit);
          const currentDebt = new Prisma.Decimal(card.currentDebt.toString());
          if (newLimit.lessThan(currentDebt)) {
            throw buildConflictRpc('New credit limit cannot be less than the current debt');
          }
        }

        const updated = await tx.creditCard.update({
          where: { id: card.id },
          data: {
            ...(nextName !== undefined ? { name: nextName } : {}),
            ...(nextCreditLimit !== undefined ? { creditLimit: nextCreditLimit } : {}),
            ...(nextBillingCloseDay !== undefined ? { billingCloseDay: nextBillingCloseDay } : {}),
            ...(nextPaymentDueDay !== undefined ? { paymentDueDay: nextPaymentDueDay } : {}),
            ...(nextIssuer !== undefined ? { issuer: nextIssuer } : {}),
            ...(nextLastFour !== undefined ? { lastFour: nextLastFour } : {}),
          },
        });

        return { card: toCardView(updated) };
      });
    } catch (error) {
      if (error instanceof RpcException) throw error;
      if (isPrismaUniqueViolation(error)) {
        throw buildConflictRpc('An active credit card with this name already exists');
      }
      throw error;
    }
  }

  async archiveCard(
    context: InternalAuthContext,
    payload: CardLifecycleTcpPayload,
  ): Promise<ArchiveCardResponse> {
    const userId = requireAuthenticatedUserId(context);
    const id = requireUuid(payload.id, 'id');

    return this.prisma.$transaction(async (tx) => {
      // Lock level (4) credit_cards
      const lockedRows = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id
        FROM public.credit_cards
        WHERE id = ${id}::uuid AND user_id = ${userId}::uuid
        FOR UPDATE
      `;

      if (lockedRows.length === 0) {
        throw buildNotFoundRpc('Credit card not found');
      }

      const card = await tx.creditCard.findFirst({
        where: { id, userId },
      });

      if (!card) {
        throw buildNotFoundRpc('Credit card not found');
      }

      if (card.isArchived) {
        throw buildConflictRpc('Credit card is already archived');
      }

      const currentDebt = new Prisma.Decimal(card.currentDebt.toString());
      if (currentDebt.greaterThan(0)) {
        throw buildConflictRpc('Cannot archive a credit card with an outstanding debt');
      }

      const archived = await tx.creditCard.update({
        where: { id: card.id },
        data: { isArchived: true },
      });

      return { card: toCardView(archived) };
    });
  }

  private async getFundBalance(
    db: PrismaService | Prisma.TransactionClient,
    userId: string,
    fundId: string,
  ): Promise<string> {
    const agg = await db.fundEntry.aggregate({
      where: {
        userId,
        fundId,
      },
      _sum: { signedAmount: true },
    });

    return formatCardMoney(agg._sum.signedAmount ?? '0.00');
  }

  private async findTransactionByIdempotencyKey(
    db: PrismaService | Prisma.TransactionClient,
    userId: string,
    idempotencyKey: string,
  ): Promise<CardTransactionDbProjection | null> {
    const found = await db.financialTransaction.findFirst({
      where: { userId, idempotencyKey },
      include: {
        fundEntries: {
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        },
        creditCardOperation: {
          include: {
            installments: {
              orderBy: [{ installmentNumber: 'asc' }],
            },
          },
        },
      },
    });
    return found;
  }

  private async resolveIdempotentPurchaseResponse(
    db: PrismaService | Prisma.TransactionClient,
    userId: string,
    existingTx: CardTransactionDbProjection,
    expected: {
      cardId: string;
      amount: string;
      categoryId: string;
      installmentsCount: number;
      occurredOn: string;
      description: string;
      notes: string | null;
    },
  ): Promise<RecordCardPurchaseResponse> {
    if (existingTx.status === 'VOIDED') {
      throw buildConflictRpc('Idempotency key already used by a voided transaction');
    }

    const op = existingTx.creditCardOperation;
    if (
      !op ||
      op.kind !== 'PURCHASE' ||
      op.creditCardId.toLowerCase() !== expected.cardId ||
      formatCardMoney(existingTx.amount) !== expected.amount ||
      (existingTx.categoryId?.toLowerCase() ?? null) !== expected.categoryId ||
      op.installmentsCount !== expected.installmentsCount ||
      formatDbCalendarDate(existingTx.occurredOn) !== expected.occurredOn ||
      existingTx.description !== expected.description ||
      (existingTx.notes ?? null) !== expected.notes
    ) {
      throw buildConflictRpc('Idempotency key already used with different request parameters');
    }

    const card = await db.creditCard.findFirst({
      where: { id: expected.cardId, userId },
    });

    if (!card) {
      throw buildNotFoundRpc('Credit card not found');
    }

    return {
      operation: toCardOperationView(op),
      installments: op.installments.map(toCardInstallmentView),
      transaction: toCardTransactionDetailView(existingTx),
      card: toCardView(card),
    };
  }

  private async resolveIdempotentPaymentResponse(
    db: PrismaService | Prisma.TransactionClient,
    userId: string,
    existingTx: CardTransactionDbProjection,
    expected: {
      cardId: string;
      fundId: string;
      amount: string;
      occurredOn: string;
      description: string | undefined;
      notes: string | null;
    },
  ): Promise<RecordCardPaymentResponse> {
    if (existingTx.status === 'VOIDED') {
      throw buildConflictRpc('Idempotency key already used by a voided transaction');
    }

    const op = existingTx.creditCardOperation;
    if (
      !op ||
      op.kind !== 'PAYMENT' ||
      op.creditCardId.toLowerCase() !== expected.cardId ||
      (op.fundId?.toLowerCase() ?? null) !== expected.fundId ||
      formatCardMoney(existingTx.amount) !== expected.amount ||
      formatDbCalendarDate(existingTx.occurredOn) !== expected.occurredOn ||
      (existingTx.notes ?? null) !== expected.notes
    ) {
      throw buildConflictRpc('Idempotency key already used with different request parameters');
    }

    const card = await db.creditCard.findFirst({
      where: { id: expected.cardId, userId },
    });

    if (!card) {
      throw buildNotFoundRpc('Credit card not found');
    }

    const expectedDescription = expected.description ?? buildDefaultPaymentDescription(card.name);
    if (existingTx.description !== expectedDescription) {
      throw buildConflictRpc('Idempotency key already used with different request parameters');
    }

    const fundBalanceAfter = await this.getFundBalance(db, userId, expected.fundId);

    return {
      operation: toCardOperationView(op),
      transaction: toCardTransactionDetailView(existingTx),
      card: toCardView(card),
      fundBalanceAfter,
    };
  }

  async recordPurchase(
    context: InternalAuthContext,
    payload: RecordCardPurchaseTcpPayload,
  ): Promise<RecordCardPurchaseResponse> {
    const userId = requireAuthenticatedUserId(context);
    const cardId = requireUuid(payload.cardId, 'cardId');
    const categoryId = requireUuid(payload.categoryId, 'categoryId');
    const amount = validatePositiveCreditLimit(payload.amount, 'amount');
    const description = normalizeRequiredDescription(payload.description);
    const notes = normalizeOptionalNotes(payload.notes);
    const installmentsCount =
      payload.installments !== undefined ? validateInstallmentsCount(payload.installments) : 1;
    const idempotencyKey = requireIdempotencyKey(payload.idempotencyKey);
    const occurredOn =
      payload.occurredOn !== undefined
        ? requireGregorianDate(payload.occurredOn, 'occurredOn')
        : getLimaToday();
    const occurredOnDateUtc = toLimaCalendarDateUtc(occurredOn);

    // Validate minimum 0.01 per installment before touching DB
    try {
      splitInstallmentAmounts(amount, installmentsCount);
    } catch (error) {
      const msg =
        error instanceof Error ? error.message : 'Amount must be at least 0.01 per installment';
      throw buildBadRequestRpc(msg);
    }

    const expectedFingerprint = {
      cardId,
      amount,
      categoryId,
      installmentsCount,
      occurredOn,
      description,
      notes,
    };

    // Pre-lock idempotency fast-path
    const preLockExisting = await this.findTransactionByIdempotencyKey(
      this.prisma,
      userId,
      idempotencyKey,
    );
    if (preLockExisting) {
      return this.resolveIdempotentPurchaseResponse(
        this.prisma,
        userId,
        preLockExisting,
        expectedFingerprint,
      );
    }

    try {
      return await this.prisma.$transaction(async (tx) => {
        // DAG Level (4): credit_cards FOR UPDATE
        const lockedCards = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT id
          FROM public.credit_cards
          WHERE id = ${cardId}::uuid AND user_id = ${userId}::uuid
          FOR UPDATE
        `;

        if (lockedCards.length === 0) {
          throw buildNotFoundRpc('Credit card not found');
        }

        const card = await tx.creditCard.findFirst({
          where: { id: cardId, userId },
        });

        if (!card) {
          throw buildNotFoundRpc('Credit card not found');
        }

        // Post-lock idempotency re-check
        const postLockExisting = await this.findTransactionByIdempotencyKey(
          tx,
          userId,
          idempotencyKey,
        );
        if (postLockExisting) {
          return this.resolveIdempotentPurchaseResponse(
            tx,
            userId,
            postLockExisting,
            expectedFingerprint,
          );
        }

        if (card.isArchived) {
          throw buildConflictRpc('Cannot record purchase on an archived credit card');
        }

        // Validate category (system or user's own, EXPENSE kind, not archived)
        const category = await tx.category.findFirst({
          where: {
            id: categoryId,
            OR: [{ isSystem: true, userId: null }, { userId }],
          },
          select: {
            id: true,
            kind: true,
            isArchived: true,
          },
        });

        if (!category) {
          throw buildNotFoundRpc('Category not found');
        }

        if (category.kind !== 'EXPENSE') {
          throw buildBadRequestRpc('Card purchase category must be of kind EXPENSE');
        }

        if (category.isArchived) {
          throw buildConflictRpc('Cannot use an archived category');
        }

        // Enforce no over-limit (currentDebt + amount <= creditLimit)
        const currentDebt = new Prisma.Decimal(card.currentDebt.toString());
        const purchaseAmount = new Prisma.Decimal(amount);
        const creditLimit = new Prisma.Decimal(card.creditLimit.toString());
        const nextDebt = currentDebt
          .plus(purchaseAmount)
          .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);

        if (nextDebt.greaterThan(creditLimit)) {
          throw buildConflictRpc('Purchase amount exceeds available credit');
        }

        const schedule = buildCardInstallmentSchedule({
          totalAmount: amount,
          installmentsCount,
          occurredOn,
          billingCloseDay: card.billingCloseDay,
          paymentDueDay: card.paymentDueDay,
        });

        // 1. Create financial_transaction (EXPENSE, POSTED, zero fund_entries)
        const createdTx = await tx.financialTransaction.create({
          data: {
            userId,
            type: 'EXPENSE',
            status: 'POSTED',
            amount,
            currency: card.currency,
            occurredOn: occurredOnDateUtc,
            description,
            notes,
            categoryId: category.id,
            idempotencyKey,
          },
        });

        // 2. Create credit_card_operation (PURCHASE)
        const createdOp = await tx.creditCardOperation.create({
          data: {
            userId,
            creditCardId: card.id,
            transactionId: createdTx.id,
            kind: 'PURCHASE',
            status: 'POSTED',
            amount,
            currency: card.currency,
            occurredOn: occurredOnDateUtc,
            description,
            notes,
            categoryId: category.id,
            fundId: null,
            installmentsCount,
          },
        });

        // 3. Create scheduled installments
        const createdInstallments: CardInstallmentDbProjection[] = [];
        for (const item of schedule) {
          const inst = await tx.creditCardInstallment.create({
            data: {
              userId,
              operationId: createdOp.id,
              creditCardId: card.id,
              installmentNumber: item.installmentNumber,
              totalInstallments: item.totalInstallments,
              amount: item.amount,
              currency: card.currency,
              billingStart: toLimaCalendarDateUtc(item.billingStart),
              billingEnd: toLimaCalendarDateUtc(item.billingEnd),
              paymentDueDate: toLimaCalendarDateUtc(item.paymentDueDate),
              status: 'SCHEDULED',
            },
          });
          createdInstallments.push(inst);
        }

        // 4. Update credit_cards.current_debt
        const updatedCard = await tx.creditCard.update({
          where: { id: card.id },
          data: { currentDebt: formatCardMoney(nextDebt) },
        });

        return {
          operation: toCardOperationView(createdOp),
          installments: createdInstallments.map(toCardInstallmentView),
          transaction: toCardTransactionDetailView(createdTx),
          card: toCardView(updatedCard),
        };
      });
    } catch (error) {
      if (isPrismaUniqueViolation(error)) {
        const winner = await this.findTransactionByIdempotencyKey(
          this.prisma,
          userId,
          idempotencyKey,
        );
        if (winner) {
          return this.resolveIdempotentPurchaseResponse(
            this.prisma,
            userId,
            winner,
            expectedFingerprint,
          );
        }
      }
      throw error;
    }
  }

  async recordPayment(
    context: InternalAuthContext,
    payload: RecordCardPaymentTcpPayload,
  ): Promise<RecordCardPaymentResponse> {
    const userId = requireAuthenticatedUserId(context);
    const cardId = requireUuid(payload.cardId, 'cardId');
    const fundId = requireUuid(payload.fundId, 'fundId');
    const amount = validatePositiveCreditLimit(payload.amount, 'amount');
    const customDescription =
      payload.description !== undefined
        ? normalizeRequiredDescription(payload.description)
        : undefined;
    const notes = normalizeOptionalNotes(payload.notes);
    const idempotencyKey = requireIdempotencyKey(payload.idempotencyKey);
    const occurredOn =
      payload.occurredOn !== undefined
        ? requireGregorianDate(payload.occurredOn, 'occurredOn')
        : getLimaToday();
    const occurredOnDateUtc = toLimaCalendarDateUtc(occurredOn);

    const expectedFingerprint = {
      cardId,
      fundId,
      amount,
      occurredOn,
      description: customDescription,
      notes,
    };

    // Pre-lock idempotency fast-path
    const preLockExisting = await this.findTransactionByIdempotencyKey(
      this.prisma,
      userId,
      idempotencyKey,
    );
    if (preLockExisting) {
      return this.resolveIdempotentPaymentResponse(
        this.prisma,
        userId,
        preLockExisting,
        expectedFingerprint,
      );
    }

    try {
      return await this.prisma.$transaction(async (tx) => {
        // DAG Level (4): credit_cards FOR UPDATE (MUST precede Level 5 funds)
        const lockedCards = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT id
          FROM public.credit_cards
          WHERE id = ${cardId}::uuid AND user_id = ${userId}::uuid
          FOR UPDATE
        `;

        if (lockedCards.length === 0) {
          throw buildNotFoundRpc('Credit card not found');
        }

        const card = await tx.creditCard.findFirst({
          where: { id: cardId, userId },
        });

        if (!card) {
          throw buildNotFoundRpc('Credit card not found');
        }

        // DAG Level (5): funds FOR UPDATE (strictly after Level 4 credit_cards)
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
          where: { id: fundId, userId },
        });

        if (!fund) {
          throw buildNotFoundRpc('Fund not found');
        }

        // Post-lock idempotency re-check
        const postLockExisting = await this.findTransactionByIdempotencyKey(
          tx,
          userId,
          idempotencyKey,
        );
        if (postLockExisting) {
          return this.resolveIdempotentPaymentResponse(
            tx,
            userId,
            postLockExisting,
            expectedFingerprint,
          );
        }

        if (card.isArchived) {
          throw buildConflictRpc('Cannot record payment on an archived credit card');
        }

        if (fund.isArchived) {
          throw buildConflictRpc('Cannot record payment from an archived fund');
        }

        if (fund.currency !== card.currency) {
          throw buildBadRequestRpc('Fund currency must match credit card currency');
        }

        const currentDebt = new Prisma.Decimal(card.currentDebt.toString());
        const paymentAmount = new Prisma.Decimal(amount);
        if (currentDebt.lessThanOrEqualTo(0) || paymentAmount.greaterThan(currentDebt)) {
          throw buildConflictRpc('Payment amount exceeds current credit card debt');
        }

        const fundBalanceBefore = await this.getFundBalance(tx, userId, fund.id);
        const fundBalanceAfterDecimal = new Prisma.Decimal(fundBalanceBefore)
          .minus(paymentAmount)
          .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);

        if (!fund.allowNegativeBalance && fundBalanceAfterDecimal.lessThan(0)) {
          throw buildConflictRpc('Insufficient balance in fund');
        }

        const fundBalanceAfter = formatCardMoney(fundBalanceAfterDecimal);
        const nextDebt = currentDebt
          .minus(paymentAmount)
          .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
        const resolvedDescription = customDescription ?? buildDefaultPaymentDescription(card.name);
        const signedAmount = formatCardMoney(paymentAmount.negated());

        // 1. Create financial_transaction (CARD_PAYMENT, POSTED, categoryId null)
        const createdTx = await tx.financialTransaction.create({
          data: {
            userId,
            type: 'CARD_PAYMENT',
            status: 'POSTED',
            amount,
            currency: card.currency,
            occurredOn: occurredOnDateUtc,
            description: resolvedDescription,
            notes,
            categoryId: null,
            idempotencyKey,
          },
        });

        // 2. Create 1 fund_entry with negative signedAmount (-amount)
        const createdEntry = await tx.fundEntry.create({
          data: {
            userId,
            transactionId: createdTx.id,
            fundId: fund.id,
            signedAmount,
            currency: card.currency,
            occurredOn: occurredOnDateUtc,
          },
        });

        // 3. Create credit_card_operation (PAYMENT)
        const createdOp = await tx.creditCardOperation.create({
          data: {
            userId,
            creditCardId: card.id,
            transactionId: createdTx.id,
            kind: 'PAYMENT',
            status: 'POSTED',
            amount,
            currency: card.currency,
            occurredOn: occurredOnDateUtc,
            description: resolvedDescription,
            notes,
            categoryId: null,
            fundId: fund.id,
            installmentsCount: null,
          },
        });

        // 4. Update credit_cards.current_debt
        const updatedCard = await tx.creditCard.update({
          where: { id: card.id },
          data: { currentDebt: formatCardMoney(nextDebt) },
        });

        return {
          operation: toCardOperationView(createdOp),
          transaction: toCardTransactionDetailView({
            ...createdTx,
            fundEntries: [createdEntry],
          }),
          card: toCardView(updatedCard),
          fundBalanceAfter,
        };
      });
    } catch (error) {
      if (isPrismaUniqueViolation(error)) {
        const winner = await this.findTransactionByIdempotencyKey(
          this.prisma,
          userId,
          idempotencyKey,
        );
        if (winner) {
          return this.resolveIdempotentPaymentResponse(
            this.prisma,
            userId,
            winner,
            expectedFingerprint,
          );
        }
      }
      throw error;
    }
  }

  async listOperations(
    context: InternalAuthContext,
    payload: ListCardOperationsTcpPayload,
  ): Promise<ListCardOperationsResponse> {
    const userId = requireAuthenticatedUserId(context);
    const cardId = requireUuid(payload.cardId, 'cardId');
    const { page, limit } = normalizePagination(payload.page, payload.limit);

    if (payload.kind !== undefined && !VALID_OPERATION_KINDS.includes(payload.kind)) {
      throw buildBadRequestRpc('kind must be PURCHASE or PAYMENT');
    }

    if (payload.status !== undefined && !VALID_OPERATION_STATUSES.includes(payload.status)) {
      throw buildBadRequestRpc('status must be POSTED or VOIDED');
    }

    const fromDate =
      payload.fromDate !== undefined
        ? requireGregorianDate(payload.fromDate, 'fromDate')
        : undefined;
    const toDate =
      payload.toDate !== undefined ? requireGregorianDate(payload.toDate, 'toDate') : undefined;

    if (fromDate !== undefined && toDate !== undefined && fromDate > toDate) {
      throw buildBadRequestRpc('fromDate must be less than or equal to toDate');
    }

    // Verify card ownership first (reading archived cards is allowed)
    const card = await this.prisma.creditCard.findFirst({
      where: { id: cardId, userId },
      select: { id: true },
    });

    if (!card) {
      throw buildNotFoundRpc('Credit card not found');
    }

    const where: Prisma.CreditCardOperationWhereInput = {
      userId,
      creditCardId: cardId,
      ...(payload.kind !== undefined ? { kind: payload.kind } : {}),
      ...(payload.status !== undefined ? { status: payload.status } : {}),
      ...(fromDate !== undefined || toDate !== undefined
        ? {
            occurredOn: {
              ...(fromDate !== undefined ? { gte: toLimaCalendarDateUtc(fromDate) } : {}),
              ...(toDate !== undefined ? { lte: toLimaCalendarDateUtc(toDate) } : {}),
            },
          }
        : {}),
    };

    const skip = (page - 1) * limit;

    const [total, rows] = await Promise.all([
      this.prisma.creditCardOperation.count({ where }),
      this.prisma.creditCardOperation.findMany({
        where,
        orderBy: [{ occurredOn: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
        skip,
        take: limit,
      }),
    ]);

    const totalPages = total === 0 ? 0 : Math.ceil(total / limit);

    return {
      items: rows.map((r) => toCardOperationView(r as unknown as CardOperationDbProjection)),
      page,
      limit,
      total,
      totalPages,
    };
  }

  async listInstallments(
    context: InternalAuthContext,
    payload: ListCardInstallmentsTcpPayload,
  ): Promise<ListCardInstallmentsResponse> {
    const userId = requireAuthenticatedUserId(context);
    const cardId = requireUuid(payload.cardId, 'cardId');
    const { page, limit } = normalizePagination(payload.page, payload.limit);

    if (payload.status !== undefined && !VALID_INSTALLMENT_STATUSES.includes(payload.status)) {
      throw buildBadRequestRpc('status must be SCHEDULED or VOIDED');
    }

    const fromDueDate =
      payload.fromDueDate !== undefined
        ? requireGregorianDate(payload.fromDueDate, 'fromDueDate')
        : undefined;
    const toDueDate =
      payload.toDueDate !== undefined
        ? requireGregorianDate(payload.toDueDate, 'toDueDate')
        : undefined;

    if (fromDueDate !== undefined && toDueDate !== undefined && fromDueDate > toDueDate) {
      throw buildBadRequestRpc('fromDueDate must be less than or equal to toDueDate');
    }

    // Verify card ownership first (reading archived cards is allowed)
    const card = await this.prisma.creditCard.findFirst({
      where: { id: cardId, userId },
      select: { id: true },
    });

    if (!card) {
      throw buildNotFoundRpc('Credit card not found');
    }

    const where: Prisma.CreditCardInstallmentWhereInput = {
      userId,
      creditCardId: cardId,
      ...(payload.status !== undefined ? { status: payload.status } : {}),
      ...(fromDueDate !== undefined || toDueDate !== undefined
        ? {
            paymentDueDate: {
              ...(fromDueDate !== undefined ? { gte: toLimaCalendarDateUtc(fromDueDate) } : {}),
              ...(toDueDate !== undefined ? { lte: toLimaCalendarDateUtc(toDueDate) } : {}),
            },
          }
        : {}),
    };

    const skip = (page - 1) * limit;

    const [total, rows] = await Promise.all([
      this.prisma.creditCardInstallment.count({ where }),
      this.prisma.creditCardInstallment.findMany({
        where,
        orderBy: [{ paymentDueDate: 'asc' }, { installmentNumber: 'asc' }, { id: 'asc' }],
        skip,
        take: limit,
      }),
    ]);

    const totalPages = total === 0 ? 0 : Math.ceil(total / limit);

    return {
      items: rows.map((r) => toCardInstallmentView(r as unknown as CardInstallmentDbProjection)),
      page,
      limit,
      total,
      totalPages,
    };
  }
}
