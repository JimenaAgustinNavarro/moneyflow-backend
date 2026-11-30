/**
 * Archivo compartido de validadores reutilizables para DTOs del módulo cards.
 * Anti-duplicación: todos los DTOs de cards importan desde aquí.
 */

import { CARD_VALIDATION, isValidGregorianDate, parseMoney } from '@app/shared';
import { Transform } from 'class-transformer';
import { registerDecorator, ValidationArguments, ValidationOptions } from 'class-validator';

const POSITIVE_MONEY_REGEX = /^\d{1,12}(\.\d{1,2})?$/;
const MAX_DECIMAL_14_2 = '999999999999.99';

// ---------------------------------------------------------------------------
// TrimString transform decorator
// ---------------------------------------------------------------------------

export function TrimString(): PropertyDecorator {
  return Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  );
}

// ---------------------------------------------------------------------------
// IsPositiveMoneyAmount (credit limit)
// ---------------------------------------------------------------------------

export function IsPositiveMoneyAmount(validationOptions?: ValidationOptions): PropertyDecorator {
  return (object: object, propertyName: string | symbol) => {
    registerDecorator({
      name: 'isPositiveMoneyAmount',
      target: object.constructor,
      propertyName: String(propertyName),
      options: validationOptions,
      validator: {
        validate(value: unknown): boolean {
          if (typeof value !== 'string' || !POSITIVE_MONEY_REGEX.test(value)) return false;
          try {
            const parsed = parseMoney(value);
            return parsed.greaterThan(0) && parsed.lessThanOrEqualTo(MAX_DECIMAL_14_2);
          } catch {
            return false;
          }
        },
        defaultMessage(args: ValidationArguments): string {
          return `${args.property} must be a positive decimal string with up to 2 decimal places`;
        },
      },
    });
  };
}

// ---------------------------------------------------------------------------
// IsCardCycleDay (integer 1..28, NOT using @Type(() => Number))
// Strings like "15" must be rejected with 400; only actual numbers pass.
// ---------------------------------------------------------------------------

export function IsCardCycleDay(validationOptions?: ValidationOptions): PropertyDecorator {
  return (object: object, propertyName: string | symbol) => {
    registerDecorator({
      name: 'isCardCycleDay',
      target: object.constructor,
      propertyName: String(propertyName),
      options: validationOptions,
      validator: {
        validate(value: unknown): boolean {
          return (
            typeof value === 'number' &&
            Number.isInteger(value) &&
            value >= CARD_VALIDATION.CYCLE_DAY_MIN &&
            value <= CARD_VALIDATION.CYCLE_DAY_MAX
          );
        },
        defaultMessage(args: ValidationArguments): string {
          return `${args.property} must be an integer between ${CARD_VALIDATION.CYCLE_DAY_MIN} and ${CARD_VALIDATION.CYCLE_DAY_MAX}`;
        },
      },
    });
  };
}

// ---------------------------------------------------------------------------
// IsCardLastFour (exactly 4 digits or absent)
// ---------------------------------------------------------------------------

export function IsCardLastFour(validationOptions?: ValidationOptions): PropertyDecorator {
  return (object: object, propertyName: string | symbol) => {
    registerDecorator({
      name: 'isCardLastFour',
      target: object.constructor,
      propertyName: String(propertyName),
      options: validationOptions,
      validator: {
        validate(value: unknown): boolean {
          if (value === null || value === undefined) return true;
          return typeof value === 'string' && CARD_VALIDATION.LAST_FOUR_REGEX.test(value);
        },
        defaultMessage(args: ValidationArguments): string {
          return `${args.property} must be exactly 4 digits (0-9) or null`;
        },
      },
    });
  };
}

// ---------------------------------------------------------------------------
// parseOptionalBooleanQuery — for @Query() boolean fields
// ---------------------------------------------------------------------------

export function parseOptionalBooleanQuery(value: unknown): unknown {
  if (value === undefined || typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (normalized === 'true') return true;
    if (normalized === 'false') return false;
  }
  return value;
}

// ---------------------------------------------------------------------------
// IsCardInstallmentsCount (integer 1..60, NO string coercion)
// ---------------------------------------------------------------------------

export function IsCardInstallmentsCount(validationOptions?: ValidationOptions): PropertyDecorator {
  return (object: object, propertyName: string | symbol) => {
    registerDecorator({
      name: 'isCardInstallmentsCount',
      target: object.constructor,
      propertyName: String(propertyName),
      options: validationOptions,
      validator: {
        validate(value: unknown): boolean {
          return (
            typeof value === 'number' &&
            Number.isInteger(value) &&
            value >= CARD_VALIDATION.INSTALLMENTS_MIN &&
            value <= CARD_VALIDATION.INSTALLMENTS_MAX
          );
        },
        defaultMessage(args: ValidationArguments): string {
          return `${args.property} must be an integer between ${CARD_VALIDATION.INSTALLMENTS_MIN} and ${CARD_VALIDATION.INSTALLMENTS_MAX}`;
        },
      },
    });
  };
}

// ---------------------------------------------------------------------------
// IsCardGregorianDateString (strict YYYY-MM-DD real Gregorian date)
// ---------------------------------------------------------------------------

export function IsCardGregorianDateString(
  validationOptions?: ValidationOptions,
): PropertyDecorator {
  return (object: object, propertyName: string | symbol) => {
    registerDecorator({
      name: 'isCardGregorianDateString',
      target: object.constructor,
      propertyName: String(propertyName),
      options: validationOptions,
      validator: {
        validate(value: unknown): boolean {
          return typeof value === 'string' && isValidGregorianDate(value);
        },
        defaultMessage(args: ValidationArguments): string {
          return `${args.property} must be a valid Gregorian calendar date in YYYY-MM-DD format`;
        },
      },
    });
  };
}

// ---------------------------------------------------------------------------
// parseStrictPositiveIntQuery — for @Query() integer pagination fields
// ---------------------------------------------------------------------------

export function parseStrictPositiveIntQuery(value: unknown): unknown {
  if (value === undefined) {
    return undefined;
  }
  if (typeof value === 'number') {
    return value;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!/^\d+$/.test(trimmed)) {
      return value;
    }
    return Number.parseInt(trimmed, 10);
  }
  return value;
}
