import {
  CARD_VALIDATION,
  CardInstallmentStatusValue,
  CardOperationKindValue,
  CardOperationStatusValue,
  isValidGregorianDate,
} from '@app/shared';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  registerDecorator,
  ValidateIf,
  ValidationArguments,
  ValidationOptions,
} from 'class-validator';
import {
  IsCardGregorianDateString,
  IsCardInstallmentsCount,
  IsPositiveMoneyAmount,
  parseStrictPositiveIntQuery,
  TrimString,
} from './card-validators';

const CARD_OPERATION_KINDS: readonly CardOperationKindValue[] = ['PURCHASE', 'PAYMENT'];
const CARD_OPERATION_STATUSES: readonly CardOperationStatusValue[] = ['POSTED', 'VOIDED'];
const CARD_INSTALLMENT_STATUSES: readonly CardInstallmentStatusValue[] = ['SCHEDULED', 'VOIDED'];

function IsDateOnOrAfter(
  startField: string,
  validationOptions?: ValidationOptions,
): PropertyDecorator {
  return (object: object, propertyName: string | symbol) => {
    registerDecorator({
      name: 'isDateOnOrAfter',
      target: object.constructor,
      propertyName: String(propertyName),
      options: validationOptions,
      validator: {
        validate(value: unknown, args: ValidationArguments): boolean {
          const record = args.object as Record<string, unknown>;
          const startVal = record[startField];
          if (typeof startVal !== 'string' || typeof value !== 'string') {
            return true;
          }
          if (!isValidGregorianDate(startVal) || !isValidGregorianDate(value)) {
            return true;
          }
          return startVal <= value;
        },
        defaultMessage(args: ValidationArguments): string {
          return `${startField} must be less than or equal to ${args.property}`;
        },
      },
    });
  };
}

export class CreateCardPurchaseDto {
  @IsPositiveMoneyAmount()
  amount!: string;

  @IsUUID()
  categoryId!: string;

  @TrimString()
  @IsString()
  @IsNotEmpty()
  @MaxLength(CARD_VALIDATION.DESCRIPTION_MAX)
  description!: string;

  @IsOptional()
  @IsCardInstallmentsCount()
  installments?: number;

  @IsOptional()
  @TrimString()
  @IsCardGregorianDateString()
  occurredOn?: string;

  @IsOptional()
  @ValidateIf((_, value: unknown) => value !== null)
  @TrimString()
  @IsString()
  @MaxLength(CARD_VALIDATION.NOTES_MAX)
  notes?: string | null;
}

export class CreateCardPaymentDto {
  @IsUUID()
  fundId!: string;

  @IsPositiveMoneyAmount()
  amount!: string;

  @IsOptional()
  @TrimString()
  @IsCardGregorianDateString()
  occurredOn?: string;

  @IsOptional()
  @TrimString()
  @IsString()
  @IsNotEmpty()
  @MaxLength(CARD_VALIDATION.DESCRIPTION_MAX)
  description?: string;

  @IsOptional()
  @ValidateIf((_, value: unknown) => value !== null)
  @TrimString()
  @IsString()
  @MaxLength(CARD_VALIDATION.NOTES_MAX)
  notes?: string | null;
}

export class ListCardOperationsQueryDto {
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => parseStrictPositiveIntQuery(value))
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Transform(({ value }: { value: unknown }) => parseStrictPositiveIntQuery(value))
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @IsOptional()
  @IsIn(CARD_OPERATION_KINDS)
  kind?: CardOperationKindValue;

  @IsOptional()
  @IsIn(CARD_OPERATION_STATUSES)
  status?: CardOperationStatusValue;

  @IsOptional()
  @TrimString()
  @IsCardGregorianDateString()
  fromDate?: string;

  @IsOptional()
  @TrimString()
  @IsCardGregorianDateString()
  @IsDateOnOrAfter('fromDate')
  toDate?: string;
}

export class ListCardInstallmentsQueryDto {
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => parseStrictPositiveIntQuery(value))
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Transform(({ value }: { value: unknown }) => parseStrictPositiveIntQuery(value))
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @IsOptional()
  @IsIn(CARD_INSTALLMENT_STATUSES)
  status?: CardInstallmentStatusValue;

  @IsOptional()
  @TrimString()
  @IsCardGregorianDateString()
  fromDueDate?: string;

  @IsOptional()
  @TrimString()
  @IsCardGregorianDateString()
  @IsDateOnOrAfter('fromDueDate')
  toDueDate?: string;
}
