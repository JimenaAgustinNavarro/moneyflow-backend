import { IsNotEmpty, IsOptional, IsString, MaxLength, ValidateIf } from 'class-validator';
import {
  IsCardCycleDay,
  IsCardLastFour,
  IsPositiveMoneyAmount,
  TrimString,
} from './card-validators';

export class UpdateCardDto {
  @IsOptional()
  @TrimString()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name?: string;

  @IsOptional()
  @IsPositiveMoneyAmount()
  creditLimit?: string;

  @IsOptional()
  @IsCardCycleDay()
  billingCloseDay?: number;

  @IsOptional()
  @IsCardCycleDay()
  paymentDueDay?: number;

  /**
   * issuer acepta:
   *   - undefined / absent  → no modificar
   *   - null                → limpiar el campo (setear a NULL en BD)
   *   - string              → nuevo valor
   * Se valida la cadena solo cuando no es undefined ni null.
   */
  @IsOptional()
  @ValidateIf((_, v) => v !== undefined && v !== null)
  @TrimString()
  @IsString()
  @MaxLength(80)
  issuer?: string | null;

  /**
   * lastFour acepta:
   *   - undefined / absent  → no modificar
   *   - null                → limpiar el campo
   *   - string de 4 dígitos → nuevo valor
   */
  @IsOptional()
  @ValidateIf((_, v) => v !== undefined && v !== null)
  @IsCardLastFour()
  lastFour?: string | null;
}
