import { Controller, Get, HttpCode, HttpStatus, Query, Req, UseGuards } from '@nestjs/common';
import { CALENDAR_PATTERNS, CalendarMonthResponse, GetCalendarMonthTcpPayload } from '@app/shared';
import { Request } from 'express';
import { AuthenticatedGatewayUser } from '../auth/auth-jwt.service';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CoreTcpClientService } from '../core-client/core-tcp-client.service';
import { GetCalendarQueryDto } from './dto/calendar.dto';

@Controller('calendar')
@UseGuards(JwtAuthGuard)
export class CalendarController {
  constructor(private readonly coreTcpClient: CoreTcpClientService) {}

  @Get()
  @HttpCode(HttpStatus.OK)
  getCalendarMonth(
    @Query() query: GetCalendarQueryDto,
    @CurrentUser() currentUser: AuthenticatedGatewayUser,
    @Req() request: Request,
  ): Promise<CalendarMonthResponse> {
    const context = this.coreTcpClient.buildRequestContext(request, currentUser.userId);

    const payload: GetCalendarMonthTcpPayload = {
      ...(query.month !== undefined ? { month: query.month } : {}),
    };

    return this.coreTcpClient.send<CalendarMonthResponse, GetCalendarMonthTcpPayload>(
      CALENDAR_PATTERNS.GET_MONTH,
      payload,
      { requestId: context.requestId, userId: currentUser.userId },
    );
  }
}
