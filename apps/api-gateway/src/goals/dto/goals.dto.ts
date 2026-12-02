import { FundCurrencyCode, GoalStatus } from '@app/shared';
import { IsIn, IsOptional, IsUUID, ValidateIf } from 'class-validator';
import {
  IsGoalName,
  IsGoalNotes,
  IsGregorianCalendarDate,
  IsPositiveGoalAmount,
  TrimString,
} from './goal-validators';

const CURRENCY_CODES: readonly FundCurrencyCode[] = ['PEN', 'USD'];
const GOAL_STATUS_VALUES: readonly GoalStatus[] = ['ACTIVE', 'COMPLETED', 'ARCHIVED'];

export class ListGoalsQueryDto {
  @IsOptional()
  @TrimString()
  @IsIn(GOAL_STATUS_VALUES, { message: 'status must be ACTIVE, COMPLETED, or ARCHIVED' })
  status?: GoalStatus;

  @IsOptional()
  @TrimString()
  @IsIn(CURRENCY_CODES, { message: 'currency must be PEN or USD' })
  currency?: FundCurrencyCode;
}

export class CreateGoalDto {
  @TrimString()
  @IsUUID('4', { message: 'fundId must be a valid UUID' })
  fundId!: string;

  @TrimString()
  @IsGoalName()
  name!: string;

  @TrimString()
  @IsPositiveGoalAmount()
  targetAmount!: string;

  @ValidateIf((_, value: unknown) => value !== undefined && value !== null)
  @TrimString()
  @IsGregorianCalendarDate()
  targetDate?: string | null;

  @ValidateIf((_, value: unknown) => value !== undefined && value !== null)
  @TrimString()
  @IsGoalNotes()
  notes?: string | null;
}

export class UpdateGoalDto {
  @ValidateIf((_, value: unknown) => value !== undefined)
  @TrimString()
  @IsGoalName()
  name?: string;

  @ValidateIf((_, value: unknown) => value !== undefined)
  @TrimString()
  @IsPositiveGoalAmount()
  targetAmount?: string;

  @ValidateIf((_, value: unknown) => value !== undefined && value !== null)
  @TrimString()
  @IsGregorianCalendarDate()
  targetDate?: string | null;

  @ValidateIf((_, value: unknown) => value !== undefined && value !== null)
  @TrimString()
  @IsGoalNotes()
  notes?: string | null;

  @ValidateIf((_, value: unknown) => value !== undefined)
  @TrimString()
  @IsIn(GOAL_STATUS_VALUES, { message: 'status must be ACTIVE, COMPLETED, or ARCHIVED' })
  status?: GoalStatus;
}
