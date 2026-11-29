import { FundCurrencyCode } from '@app/shared';
import { IsIn, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import {
  IsCardCycleDay,
  IsCardLastFour,
  IsPositiveMoneyAmount,
  TrimString,
} from './card-validators';

const CURRENCY_CODES: readonly FundCurrencyCode[] = ['PEN', 'USD'];

export class CreateCardDto {
  @TrimString()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name!: string;

  @IsIn(CURRENCY_CODES, { message: 'currency must be PEN or USD' })
  currency!: FundCurrencyCode;

  @IsPositiveMoneyAmount()
  creditLimit!: string;

  @IsCardCycleDay()
  billingCloseDay!: number;

  @IsCardCycleDay()
  paymentDueDay!: number;

  @IsOptional()
  @TrimString()
  @IsString()
  @MaxLength(80)
  issuer?: string | null;

  @IsOptional()
  @IsCardLastFour()
  lastFour?: string | null;
}
