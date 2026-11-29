import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { CoreTcpModule } from '../core-client/core-tcp.module';
import { CardsController } from './cards.controller';

@Module({
  imports: [CoreTcpModule, AuthModule],
  controllers: [CardsController],
})
export class CardsModule {}
