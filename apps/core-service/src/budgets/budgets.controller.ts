import { Controller } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import {
  BUDGETS_PATTERNS,
  CopyBudgetsFromPreviousTcpPayload,
  CopyBudgetsResponse,
  CreateBudgetResponse,
  CreateBudgetTcpPayload,
  DeleteBudgetResponse,
  DeleteBudgetTcpPayload,
  InternalAuthContext,
  ListBudgetsResponse,
  ListBudgetsTcpPayload,
  SignedTcpEnvelope,
  UpdateBudgetResponse,
  UpdateBudgetTcpPayload,
} from '@app/shared';
import { CurrentInternalContext } from '../common/decorators/current-internal-context.decorator';
import { BudgetsService } from './budgets.service';

@Controller()
export class BudgetsController {
  constructor(private readonly budgetsService: BudgetsService) {}

  @MessagePattern(BUDGETS_PATTERNS.LIST)
  listBudgets(
    @CurrentInternalContext() context: InternalAuthContext,
    @Payload() envelope: SignedTcpEnvelope<ListBudgetsTcpPayload>,
  ): Promise<ListBudgetsResponse> {
    return this.budgetsService.listBudgets(context, envelope.payload);
  }

  @MessagePattern(BUDGETS_PATTERNS.CREATE)
  createBudget(
    @CurrentInternalContext() context: InternalAuthContext,
    @Payload() envelope: SignedTcpEnvelope<CreateBudgetTcpPayload>,
  ): Promise<CreateBudgetResponse> {
    return this.budgetsService.createBudget(context, envelope.payload);
  }

  @MessagePattern(BUDGETS_PATTERNS.UPDATE)
  updateBudget(
    @CurrentInternalContext() context: InternalAuthContext,
    @Payload() envelope: SignedTcpEnvelope<UpdateBudgetTcpPayload>,
  ): Promise<UpdateBudgetResponse> {
    return this.budgetsService.updateBudget(context, envelope.payload);
  }

  @MessagePattern(BUDGETS_PATTERNS.DELETE)
  deleteBudget(
    @CurrentInternalContext() context: InternalAuthContext,
    @Payload() envelope: SignedTcpEnvelope<DeleteBudgetTcpPayload>,
  ): Promise<DeleteBudgetResponse> {
    return this.budgetsService.deleteBudget(context, envelope.payload);
  }

  @MessagePattern(BUDGETS_PATTERNS.COPY_FROM_PREVIOUS)
  copyBudgetsFromPrevious(
    @CurrentInternalContext() context: InternalAuthContext,
    @Payload() envelope: SignedTcpEnvelope<CopyBudgetsFromPreviousTcpPayload>,
  ): Promise<CopyBudgetsResponse> {
    return this.budgetsService.copyBudgetsFromPrevious(context, envelope.payload);
  }
}
