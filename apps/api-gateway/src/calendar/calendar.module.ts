import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { CoreTcpModule } from '../core-client/core-tcp.module';
import { CalendarController } from './calendar.controller';

@Module({
  imports: [CoreTcpModule, AuthModule],
  controllers: [CalendarController],
})
export class CalendarModule {}
