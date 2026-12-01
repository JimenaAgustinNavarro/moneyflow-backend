// ============================================================================
// Contrato TCP — Módulo de Tarjetas de Crédito (MF-025)
// ============================================================================

import { FundCurrencyCode } from './funds.contract';
import { TransactionDetailView } from './ledger.contract';

export const CARDS_PATTERNS = {
  CREATE: 'cards.create',
  LIST: 'cards.list',
  GET_BY_ID: 'cards.getById',
  UPDATE: 'cards.update',
  ARCHIVE: 'cards.archive',
  RECORD_PURCHASE: 'cards.recordPurchase',
  RECORD_PAYMENT: 'cards.recordPayment',
  LIST_OPERATIONS: 'cards.listOperations',
  LIST_INSTALLMENTS: 'cards.listInstallments',
} as const;

// ---------------------------------------------------------------------------
// Constantes de validación
// ---------------------------------------------------------------------------

export const CARD_VALIDATION = {
  NAME_MAX: 100,
  ISSUER_MAX: 80,
  LAST_FOUR_REGEX: /^[0-9]{4}$/,
  CYCLE_DAY_MIN: 1,
  CYCLE_DAY_MAX: 28,
  INSTALLMENTS_MIN: 1,
  INSTALLMENTS_MAX: 60,
  DESCRIPTION_MAX: 200,
  NOTES_MAX: 500,
  IDEMPOTENCY_KEY_MAX: 128,
} as const;

export type CardOperationKindValue = 'PURCHASE' | 'PAYMENT';
export type CardOperationStatusValue = 'POSTED' | 'VOIDED';
export type CardInstallmentStatusValue = 'SCHEDULED' | 'VOIDED';

// ---------------------------------------------------------------------------
// Payloads TCP (Gateway → Core)
// ---------------------------------------------------------------------------

export interface CreateCardTcpPayload {
  name: string;
  currency: FundCurrencyCode;
  creditLimit: string;
  billingCloseDay: number;
  paymentDueDay: number;
  issuer?: string | null;
  lastFour?: string | null;
}

export interface ListCardsTcpPayload {
  includeArchived?: boolean;
  currency?: FundCurrencyCode;
}

export interface GetCardByIdTcpPayload {
  id: string;
}

export interface UpdateCardTcpPayload {
  id: string;
  name?: string;
  creditLimit?: string;
  billingCloseDay?: number;
  paymentDueDay?: number;
  issuer?: string | null;
  lastFour?: string | null;
}

export interface CardLifecycleTcpPayload {
  id: string;
}

// ---------------------------------------------------------------------------
// Vistas (Core → Gateway → Frontend)
// ---------------------------------------------------------------------------

export interface CardView {
  id: string;
  name: string;
  issuer: string | null;
  lastFour: string | null;
  currency: FundCurrencyCode;
  creditLimit: string;
  currentDebt: string;
  availableCredit: string;
  billingCloseDay: number;
  paymentDueDay: number;
  isArchived: boolean;
  createdAt: string;
  updatedAt: string;
}

/** Período de ciclo de facturación para una tarjeta y fecha de referencia */
export interface CardCyclePeriodView {
  billingStart: string; // YYYY-MM-DD  — día siguiente al cierre anterior
  billingEnd: string; // YYYY-MM-DD  — día de cierre del período actual
  paymentDueDate: string; // YYYY-MM-DD  — fecha límite de pago
}

/** Vista completa de ciclo actual + siguientes periodos */
export interface CardCycleSummaryView {
  referenceDateLima: string;
  currentCycle: CardCyclePeriodView;
  nextCycle: CardCyclePeriodView;
  nextPaymentDueDate: string; // previousCycle.paymentDueDate si >= referenceDateLima, sino currentCycle.paymentDueDate
}

/** Totales por moneda (solo tarjetas activas) */
export interface CardCurrencyTotalsView {
  currency: FundCurrencyCode;
  totalCreditLimit: string;
  totalCurrentDebt: string;
  totalAvailableCredit: string;
  cardCount: number;
}

// ---------------------------------------------------------------------------
// Respuestas TCP
// ---------------------------------------------------------------------------

export interface CreateCardResponse {
  card: CardView;
}

export interface ListCardsResponse {
  cards: CardView[];
  totalsByCurrency: CardCurrencyTotalsView[];
}

export interface GetCardResponse {
  card: CardView;
}

export interface UpdateCardResponse {
  card: CardView;
}

export interface ArchiveCardResponse {
  card: CardView;
}

// ---------------------------------------------------------------------------
// Operaciones y Cuotas de Tarjeta (MF-026)
// ---------------------------------------------------------------------------

export interface RecordCardPurchaseTcpPayload {
  cardId: string;
  amount: string;
  categoryId: string;
  description: string;
  installments?: number;
  occurredOn?: string;
  notes?: string | null;
  idempotencyKey: string;
}

export interface RecordCardPaymentTcpPayload {
  cardId: string;
  fundId: string;
  amount: string;
  occurredOn?: string;
  description?: string;
  notes?: string | null;
  idempotencyKey: string;
}

export interface ListCardOperationsTcpPayload {
  cardId: string;
  kind?: CardOperationKindValue;
  status?: CardOperationStatusValue;
  fromDate?: string;
  toDate?: string;
  page?: number;
  limit?: number;
}

export interface ListCardInstallmentsTcpPayload {
  cardId: string;
  status?: CardInstallmentStatusValue;
  fromDueDate?: string;
  toDueDate?: string;
  page?: number;
  limit?: number;
}

export interface CardOperationView {
  id: string;
  creditCardId: string;
  transactionId: string;
  kind: CardOperationKindValue;
  status: CardOperationStatusValue;
  amount: string;
  currency: FundCurrencyCode;
  occurredOn: string;
  description: string;
  notes: string | null;
  categoryId: string | null;
  fundId: string | null;
  installmentsCount: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface CardInstallmentView {
  id: string;
  operationId: string;
  creditCardId: string;
  installmentNumber: number;
  totalInstallments: number;
  amount: string;
  currency: FundCurrencyCode;
  billingStart: string;
  billingEnd: string;
  paymentDueDate: string;
  status: CardInstallmentStatusValue;
  createdAt: string;
  updatedAt: string;
}

export interface RecordCardPurchaseResponse {
  operation: CardOperationView;
  installments: CardInstallmentView[];
  transaction: TransactionDetailView;
  card: CardView;
}

export interface RecordCardPaymentResponse {
  operation: CardOperationView;
  transaction: TransactionDetailView;
  card: CardView;
  fundBalanceAfter: string;
}

export interface ListCardOperationsResponse {
  items: CardOperationView[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface ListCardInstallmentsResponse {
  items: CardInstallmentView[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}
