/**
 * Validadores compartidos para DTOs del módulo goals.
 * Anti-duplicación: reutiliza GOAL_VALIDATION, isValidGregorianDate y parseMoney desde @app/shared.
 */

import { GOAL_VALIDATION, isValidGregorianDate, parseMoney } from '@app/shared';
import { Transform } from 'class-transformer';
import { registerDecorator, ValidationArguments, ValidationOptions } from 'class-validator';

const MAX_DECIMAL_14_2 = '999999999999.99';

export function TrimString(): PropertyDecorator {
  return Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  );
}

export function IsGoalName(validationOptions?: ValidationOptions): PropertyDecorator {
  return (object: object, propertyName: string | symbol) => {
    registerDecorator({
      name: 'isGoalName',
      target: object.constructor,
      propertyName: String(propertyName),
      options: validationOptions,
      validator: {
        validate(value: unknown): boolean {
          return (
            typeof value === 'string' &&
            value.length >= GOAL_VALIDATION.NAME_MIN_LENGTH &&
            value.length <= GOAL_VALIDATION.NAME_MAX_LENGTH
          );
        },
        defaultMessage(): string {
          return `name must be between ${GOAL_VALIDATION.NAME_MIN_LENGTH} and ${GOAL_VALIDATION.NAME_MAX_LENGTH} characters`;
        },
      },
    });
  };
}

export function IsPositiveGoalAmount(validationOptions?: ValidationOptions): PropertyDecorator {
  return (object: object, propertyName: string | symbol) => {
    registerDecorator({
      name: 'isPositiveGoalAmount',
      target: object.constructor,
      propertyName: String(propertyName),
      options: validationOptions,
      validator: {
        validate(value: unknown): boolean {
          if (typeof value !== 'string' || value.length === 0) {
            return false;
          }
          const dotIndex = value.indexOf('.');
          if (dotIndex !== -1 && value.length - dotIndex - 1 > 2) {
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

export function IsGregorianCalendarDate(validationOptions?: ValidationOptions): PropertyDecorator {
  return (object: object, propertyName: string | symbol) => {
    registerDecorator({
      name: 'isGregorianCalendarDate',
      target: object.constructor,
      propertyName: String(propertyName),
      options: validationOptions,
      validator: {
        validate(value: unknown): boolean {
          return typeof value === 'string' && isValidGregorianDate(value);
        },
        defaultMessage(args: ValidationArguments): string {
          return `${args.property} must be a valid Gregorian calendar date (YYYY-MM-DD)`;
        },
      },
    });
  };
}

export function IsGoalNotes(validationOptions?: ValidationOptions): PropertyDecorator {
  return (object: object, propertyName: string | symbol) => {
    registerDecorator({
      name: 'isGoalNotes',
      target: object.constructor,
      propertyName: String(propertyName),
      options: validationOptions,
      validator: {
        validate(value: unknown): boolean {
          return typeof value === 'string' && value.length <= GOAL_VALIDATION.NOTES_MAX_LENGTH;
        },
        defaultMessage(): string {
          return `notes must not exceed ${GOAL_VALIDATION.NOTES_MAX_LENGTH} characters`;
        },
      },
    });
  };
}
