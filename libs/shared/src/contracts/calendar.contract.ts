// ============================================================================
// Contrato TCP — Módulo de Calendario Financiero Mensual (MF-035)
// ============================================================================

import { CategoryKindUnion } from './categories.contract';
import { FundCurrencyCode } from './funds.contract';
import { TransactionTypeValue } from './ledger.contract';

export const CALENDAR_PATTERNS = {
  GET_MONTH: 'calendar.getMonth',
} as const;

export const CALENDAR_VALIDATION = {
  YEAR_MONTH_REGEX: /^[0-9]{4}-(0[1-9]|1[0-2])$/,
} as const;

export type CalendarEventKind = 'TRANSACTION' | 'RECURRING' | 'CARD_CLOSING' | 'CARD_DUE';

export type CalendarTransactionTypeValue = Exclude<TransactionTypeValue, 'VOID'>;

// ---------------------------------------------------------------------------
// Payloads TCP (Gateway -> Core)
// ---------------------------------------------------------------------------

export interface GetCalendarMonthTcpPayload {
  month?: string;
}

// ---------------------------------------------------------------------------
// Eventos del calendario (Unión discriminada por `kind`)
// ---------------------------------------------------------------------------

export interface CalendarTransactionEventView {
  kind: 'TRANSACTION';
  id: string;
  transactionId: string;
  date: string;
  currency: FundCurrencyCode;
  amount: string;
  transactionType: CalendarTransactionTypeValue;
  status: 'POSTED';
  description: string;
  categoryId: string | null;
  categoryName: string | null;
  categoryColor: string | null;
  categoryIcon: string | null;
}

export interface CalendarRecurringEventView {
  kind: 'RECURRING';
  id: string;
  occurrenceId: string | null;
  ruleId: string;
  date: string;
  currency: FundCurrencyCode;
  amount: string;
  recurringKind: CategoryKindUnion;
  title: string;
  isOverdue: boolean;
  isProjected: boolean;
  categoryId: string;
  categoryName: string;
  categoryColor: string | null;
  categoryIcon: string | null;
}

export interface CalendarCardMilestoneEventView {
  kind: 'CARD_CLOSING' | 'CARD_DUE';
  id: string;
  cardId: string;
  date: string;
  currency: FundCurrencyCode;
  amount: null;
  cardName: string;
  issuer: string | null;
  lastFour: string | null;
}

export type CalendarEventView =
  CalendarTransactionEventView | CalendarRecurringEventView | CalendarCardMilestoneEventView;

// ---------------------------------------------------------------------------
// Totales monetarios (ejecutados vs pendientes, separados por moneda)
// ---------------------------------------------------------------------------

export interface CalendarExecutedTotalsView {
  income: string;
  expenseGross: string;
  refunds: string;
  expenseNet: string;
  net: string;
  transactionCount: number;
}

export interface CalendarPendingTotalsView {
  income: string;
  expense: string;
  net: string;
  recurringCount: number;
  overdueCount: number;
}

export interface CalendarCurrencyTotalsView {
  currency: FundCurrencyCode;
  executed: CalendarExecutedTotalsView;
  pending: CalendarPendingTotalsView;
}

export interface CalendarDayView {
  date: string;
  isToday: boolean;
  totalsByCurrency: CalendarCurrencyTotalsView[];
  events: CalendarEventView[];
}

export interface CalendarMonthSummaryView {
  byCurrency: CalendarCurrencyTotalsView[];
}

// ---------------------------------------------------------------------------
// Respuesta TCP / HTTP
// ---------------------------------------------------------------------------

export interface CalendarMonthResponse {
  month: string;
  fromDate: string;
  toDate: string;
  todayLima: string;
  summary: CalendarMonthSummaryView;
  days: CalendarDayView[];
}
