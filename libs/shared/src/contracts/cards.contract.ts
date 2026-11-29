// ============================================================================
// Contrato TCP — Módulo de Tarjetas de Crédito (MF-025)
// ============================================================================

import { FundCurrencyCode } from './funds.contract';

export const CARDS_PATTERNS = {
  CREATE: 'cards.create',
  LIST: 'cards.list',
  GET_BY_ID: 'cards.getById',
  UPDATE: 'cards.update',
  ARCHIVE: 'cards.archive',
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
} as const;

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
