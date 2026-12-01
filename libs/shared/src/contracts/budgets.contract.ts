// ============================================================================
// Contrato TCP — Módulo de Presupuestos Mensuales (MF-028)
// ============================================================================

import { FundCurrencyCode } from './funds.contract';

export const BUDGETS_PATTERNS = {
  LIST: 'budgets.list',
  CREATE: 'budgets.create',
  UPDATE: 'budgets.update',
  DELETE: 'budgets.delete',
  COPY_FROM_PREVIOUS: 'budgets.copyFromPrevious',
} as const;

export const BUDGET_VALIDATION = {
  YEAR_MONTH_REGEX: /^[0-9]{4}-(0[1-9]|1[0-2])$/,
  THRESHOLD_MIN: 1,
  THRESHOLD_MAX: 100,
  DEFAULT_THRESHOLD_PERCENT: 80,
} as const;

export type BudgetAlertStatus = 'OK' | 'WARNING' | 'EXCEEDED';

// ---------------------------------------------------------------------------
// Payloads TCP (Gateway -> Core)
// ---------------------------------------------------------------------------

export interface ListBudgetsTcpPayload {
  yearMonth?: string;
  currency?: FundCurrencyCode;
}

export interface CreateBudgetTcpPayload {
  categoryId: string;
  currency: FundCurrencyCode;
  yearMonth: string;
  amount: string;
  alertThresholdPercent?: number;
}

export interface UpdateBudgetTcpPayload {
  id: string;
  amount?: string;
  alertThresholdPercent?: number;
}

export interface DeleteBudgetTcpPayload {
  id: string;
}

export interface CopyBudgetsFromPreviousTcpPayload {
  targetYearMonth?: string;
}

// ---------------------------------------------------------------------------
// Vistas (Core -> Gateway -> Frontend)
// ---------------------------------------------------------------------------

export interface BudgetView {
  id: string;
  categoryId: string;
  categoryName: string;
  categoryColor: string | null;
  categoryIcon: string | null;
  categoryIsArchived: boolean;
  currency: FundCurrencyCode;
  yearMonth: string;
  amount: string;
  alertThresholdPercent: number;
  spentAmount: string;
  remainingAmount: string;
  exceededAmount: string;
  usagePercent: string;
  alertStatus: BudgetAlertStatus;
  createdAt: string;
  updatedAt: string;
}

export interface BudgetCurrencyTotalsView {
  currency: FundCurrencyCode;
  totalBudgeted: string;
  totalSpent: string;
  totalRemaining: string;
  totalExceeded: string;
  usagePercent: string;
  budgetCount: number;
  warningCount: number;
  exceededCount: number;
}

// ---------------------------------------------------------------------------
// Respuestas TCP
// ---------------------------------------------------------------------------

export interface ListBudgetsResponse {
  yearMonth: string;
  budgets: BudgetView[];
  totalsByCurrency: BudgetCurrencyTotalsView[];
}

export interface CreateBudgetResponse {
  budget: BudgetView;
}

export interface UpdateBudgetResponse {
  budget: BudgetView;
}

export interface DeleteBudgetResponse {
  deleted: true;
  id: string;
}

export interface CopyBudgetsResponse {
  sourceYearMonth: string;
  targetYearMonth: string;
  createdCount: number;
  skippedExistingCount: number;
  skippedInactiveCategoryCount: number;
  createdBudgets: BudgetView[];
}
