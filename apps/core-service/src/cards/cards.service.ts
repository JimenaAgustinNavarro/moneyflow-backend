import { Injectable } from '@nestjs/common';
import { RpcException } from '@nestjs/microservices';
import {
  ArchiveCardResponse,
  CARD_VALIDATION,
  CardCurrencyTotalsView,
  CardView,
  CreateCardResponse,
  CreateCardTcpPayload,
  formatMoney,
  FundCurrencyCode,
  GetCardResponse,
  GetCardByIdTcpPayload,
  InternalAuthContext,
  ListCardsResponse,
  ListCardsTcpPayload,
  CardLifecycleTcpPayload,
  parseMoney,
  UpdateCardResponse,
  UpdateCardTcpPayload,
} from '@app/shared';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const POSITIVE_CREDIT_LIMIT_REGEX = /^\d{1,12}(\.\d{1,2})?$/;
const MAX_CREDIT_LIMIT = '999999999999.99';

const VALID_CURRENCIES: readonly FundCurrencyCode[] = ['PEN', 'USD'];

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

// ---------------------------------------------------------------------------
// View mapper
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
}
