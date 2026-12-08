/**
 * Validadores compartidos para DTOs del módulo calendar.
 * Anti-duplicación: reutiliza CALENDAR_VALIDATION desde @app/shared.
 */

import { CALENDAR_VALIDATION } from '@app/shared';
import { Transform } from 'class-transformer';
import { registerDecorator, ValidationArguments, ValidationOptions } from 'class-validator';

export function TrimString(): PropertyDecorator {
  return Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  );
}

export function IsCalendarYearMonth(validationOptions?: ValidationOptions): PropertyDecorator {
  return (object: object, propertyName: string | symbol) => {
    registerDecorator({
      name: 'isCalendarYearMonth',
      target: object.constructor,
      propertyName: String(propertyName),
      options: validationOptions,
      validator: {
        validate(value: unknown): boolean {
          return typeof value === 'string' && CALENDAR_VALIDATION.YEAR_MONTH_REGEX.test(value);
        },
        defaultMessage(args: ValidationArguments): string {
          return `${args.property} must be in YYYY-MM format`;
        },
      },
    });
  };
}
