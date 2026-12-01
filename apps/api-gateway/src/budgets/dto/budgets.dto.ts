import { FundCurrencyCode } from '@app/shared';
import { IsIn, IsOptional, IsUUID } from 'class-validator';
import {
  IsBudgetThresholdPercent,
  IsBudgetYearMonth,
  IsPositiveBudgetAmount,
  TrimString,
} from './budget-validators';

const CURRENCY_CODES: readonly FundCurrencyCode[] = ['PEN', 'USD'];

export class ListBudgetsQueryDto {
  @IsOptional()
  @TrimString()
  @IsBudgetYearMonth()
  yearMonth?: string;

  @IsOptional()
  @IsIn(CURRENCY_CODES, { message: 'currency must be PEN or USD' })
  currency?: FundCurrencyCode;
}

export class CreateBudgetDto {
  @TrimString()
  @IsUUID('4', { message: 'categoryId must be a valid UUID' })
  categoryId!: string;

  @IsIn(CURRENCY_CODES, { message: 'currency must be PEN or USD' })
  currency!: FundCurrencyCode;

  @TrimString()
  @IsBudgetYearMonth()
  yearMonth!: string;

  @TrimString()
  @IsPositiveBudgetAmount()
  amount!: string;

  @IsOptional()
  @IsBudgetThresholdPercent()
  alertThresholdPercent?: number;
}

export class UpdateBudgetDto {
  @IsOptional()
  @TrimString()
  @IsPositiveBudgetAmount()
  amount?: string;

  @IsOptional()
  @IsBudgetThresholdPercent()
  alertThresholdPercent?: number;
}

export class CopyBudgetsFromPreviousDto {
  @IsOptional()
  @TrimString()
  @IsBudgetYearMonth()
  targetYearMonth?: string;
}
