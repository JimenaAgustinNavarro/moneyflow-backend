import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { CoreTcpModule } from '../core-client/core-tcp.module';
import { GoalsController } from './goals.controller';

@Module({
  imports: [CoreTcpModule, AuthModule],
  controllers: [GoalsController],
})
export class GoalsModule {}
