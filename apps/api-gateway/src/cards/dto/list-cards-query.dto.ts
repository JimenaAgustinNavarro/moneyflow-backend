import { FundCurrencyCode } from '@app/shared';
import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsOptional } from 'class-validator';
import { parseOptionalBooleanQuery } from './card-validators';

const CURRENCY_CODES: readonly FundCurrencyCode[] = ['PEN', 'USD'];

export class ListCardsQueryDto {
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => parseOptionalBooleanQuery(value))
  @IsBoolean()
  includeArchived?: boolean;

  @IsOptional()
  @IsIn(CURRENCY_CODES, { message: 'currency must be PEN or USD' })
  currency?: FundCurrencyCode;
}
