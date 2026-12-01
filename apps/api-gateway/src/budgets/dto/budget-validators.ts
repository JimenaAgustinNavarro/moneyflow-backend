/**
 * Validadores compartidos para DTOs del módulo budgets.
 * Anti-duplicación: reutiliza BUDGET_VALIDATION y parseMoney desde @app/shared.
 */

import { BUDGET_VALIDATION, parseMoney } from '@app/shared';
import { Transform } from 'class-transformer';
import { registerDecorator, ValidationArguments, ValidationOptions } from 'class-validator';

const POSITIVE_MONEY_REGEX = /^\d{1,12}(\.\d{1,2})?$/;
const MAX_DECIMAL_14_2 = '999999999999.99';

export function TrimString(): PropertyDecorator {
  return Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  );
}

export function IsBudgetYearMonth(validationOptions?: ValidationOptions): PropertyDecorator {
  return (object: object, propertyName: string | symbol) => {
    registerDecorator({
      name: 'isBudgetYearMonth',
      target: object.constructor,
      propertyName: String(propertyName),
      options: validationOptions,
      validator: {
        validate(value: unknown): boolean {
          return typeof value === 'string' && BUDGET_VALIDATION.YEAR_MONTH_REGEX.test(value);
        },
        defaultMessage(args: ValidationArguments): string {
          return `${args.property} must be in YYYY-MM format`;
        },
      },
    });
  };
}

export function IsPositiveBudgetAmount(validationOptions?: ValidationOptions): PropertyDecorator {
  return (object: object, propertyName: string | symbol) => {
    registerDecorator({
      name: 'isPositiveBudgetAmount',
      target: object.constructor,
      propertyName: String(propertyName),
      options: validationOptions,
      validator: {
        validate(value: unknown): boolean {
          if (typeof value !== 'string' || !POSITIVE_MONEY_REGEX.test(value)) {
            return false;
          }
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

export function IsBudgetThresholdPercent(validationOptions?: ValidationOptions): PropertyDecorator {
  return (object: object, propertyName: string | symbol) => {
    registerDecorator({
      name: 'isBudgetThresholdPercent',
      target: object.constructor,
      propertyName: String(propertyName),
      options: validationOptions,
      validator: {
        validate(value: unknown): boolean {
          return (
            typeof value === 'number' &&
            Number.isInteger(value) &&
            value >= BUDGET_VALIDATION.THRESHOLD_MIN &&
            value <= BUDGET_VALIDATION.THRESHOLD_MAX
          );
        },
        defaultMessage(args: ValidationArguments): string {
          return `${args.property} must be an integer between ${BUDGET_VALIDATION.THRESHOLD_MIN} and ${BUDGET_VALIDATION.THRESHOLD_MAX}`;
        },
      },
    });
  };
}
