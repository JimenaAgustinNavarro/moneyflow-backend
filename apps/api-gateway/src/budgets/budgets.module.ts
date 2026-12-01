import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { CoreTcpModule } from '../core-client/core-tcp.module';
import { BudgetsController } from './budgets.controller';

@Module({
  imports: [CoreTcpModule, AuthModule],
  controllers: [BudgetsController],
})
export class BudgetsModule {}
