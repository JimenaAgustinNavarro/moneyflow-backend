import { Controller } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import {
  CALENDAR_PATTERNS,
  CalendarMonthResponse,
  GetCalendarMonthTcpPayload,
  InternalAuthContext,
  SignedTcpEnvelope,
} from '@app/shared';
import { CurrentInternalContext } from '../common/decorators/current-internal-context.decorator';
import { CalendarService } from './calendar.service';

@Controller()
export class CalendarController {
  constructor(private readonly calendarService: CalendarService) {}

  @MessagePattern(CALENDAR_PATTERNS.GET_MONTH)
  getCalendarMonth(
    @CurrentInternalContext() context: InternalAuthContext,
    @Payload() envelope: SignedTcpEnvelope<GetCalendarMonthTcpPayload>,
  ): Promise<CalendarMonthResponse> {
    return this.calendarService.getCalendarMonth(context, envelope.payload);
  }
}
