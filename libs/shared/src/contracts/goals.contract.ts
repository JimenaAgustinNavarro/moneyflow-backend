// ============================================================================
// Contrato TCP — Módulo de Metas de Ahorro (MF-030)
// ============================================================================

import { FundCurrencyCode, FundTypeValue } from './funds.contract';

export const GOALS_PATTERNS = {
  LIST: 'goals.list',
  GET_BY_ID: 'goals.getById',
  CREATE: 'goals.create',
  UPDATE: 'goals.update',
} as const;

export const GOAL_VALIDATION = {
  NAME_MIN_LENGTH: 1,
  NAME_MAX_LENGTH: 100,
  NOTES_MAX_LENGTH: 500,
} as const;

export type GoalStatus = 'ACTIVE' | 'COMPLETED' | 'ARCHIVED';

// ---------------------------------------------------------------------------
// Payloads TCP (Gateway -> Core)
// ---------------------------------------------------------------------------

export interface ListGoalsTcpPayload {
  status?: GoalStatus;
  currency?: FundCurrencyCode;
}

export interface GetGoalByIdTcpPayload {
  id: string;
}

export interface CreateGoalTcpPayload {
  fundId: string;
  name: string;
  targetAmount: string;
  targetDate?: string | null;
  notes?: string | null;
}

export interface UpdateGoalTcpPayload {
  id: string;
  name?: string;
  targetAmount?: string;
  targetDate?: string | null;
  notes?: string | null;
  status?: GoalStatus;
}

// ---------------------------------------------------------------------------
// Vistas (Core -> Gateway -> Frontend)
// ---------------------------------------------------------------------------

export interface GoalView {
  id: string;
  fundId: string;
  fundName: string;
  fundType: FundTypeValue;
  fundColor: string | null;
  fundIcon: string | null;
  fundIsArchived: boolean;
  currency: FundCurrencyCode;
  name: string;
  targetAmount: string;
  currentAmount: string;
  remainingAmount: string;
  exceededAmount: string;
  progressPercent: string;
  targetDate: string | null;
  monthlySuggestedAmount: string | null;
  isOverdue: boolean;
  notes: string | null;
  status: GoalStatus;
  completedAt: string | null;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface GoalCurrencyTotalsView {
  currency: FundCurrencyCode;
  totalTarget: string;
  totalCurrent: string;
  totalRemaining: string;
  totalExceeded: string;
  progressPercent: string;
  goalCount: number;
  activeCount: number;
  completedCount: number;
  archivedCount: number;
}

// ---------------------------------------------------------------------------
// Respuestas TCP
// ---------------------------------------------------------------------------

export interface ListGoalsResponse {
  goals: GoalView[];
  totalsByCurrency: GoalCurrencyTotalsView[];
}

export interface GetGoalResponse {
  goal: GoalView;
}

export interface CreateGoalResponse {
  goal: GoalView;
}

export interface UpdateGoalResponse {
  goal: GoalView;
}
