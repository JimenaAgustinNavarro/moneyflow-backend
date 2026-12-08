import { IsOptional } from 'class-validator';
import { IsCalendarYearMonth, TrimString } from './calendar-validators';

export class GetCalendarQueryDto {
  @IsOptional()
  @TrimString()
  @IsCalendarYearMonth()
  month?: string;
}
