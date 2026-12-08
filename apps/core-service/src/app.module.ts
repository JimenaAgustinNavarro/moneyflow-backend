import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { AuthModule } from './auth/auth.module';
import { BudgetsModule } from './budgets/budgets.module';
import { CalendarModule } from './calendar/calendar.module';
import { CardsModule } from './cards/cards.module';
import { CategoriesModule } from './categories/categories.module';
import { InternalContextGuard } from './common/guards/internal-context.guard';
import { FundsModule } from './funds/funds.module';
import { GoalsModule } from './goals/goals.module';
import { HealthModule } from './health/health.module';
import { LedgerModule } from './ledger/ledger.module';
import { PlanningModule } from './planning/planning.module';
import { PrismaModule } from './prisma/prisma.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
    }),
    PrismaModule,
    HealthModule,
    AuthModule,
    BudgetsModule,
    CalendarModule,
    CardsModule,
    CategoriesModule,
    FundsModule,
    GoalsModule,
    LedgerModule,
    PlanningModule,
  ],
  providers: [
    {
      provide: APP_GUARD,
      useClass: InternalContextGuard,
    },
  ],
})
export class AppModule {}
