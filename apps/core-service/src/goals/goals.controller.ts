import { Controller } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import {
  CreateGoalResponse,
  CreateGoalTcpPayload,
  GetGoalByIdTcpPayload,
  GetGoalResponse,
  GOALS_PATTERNS,
  InternalAuthContext,
  ListGoalsResponse,
  ListGoalsTcpPayload,
  SignedTcpEnvelope,
  UpdateGoalResponse,
  UpdateGoalTcpPayload,
} from '@app/shared';
import { CurrentInternalContext } from '../common/decorators/current-internal-context.decorator';
import { GoalsService } from './goals.service';

@Controller()
export class GoalsController {
  constructor(private readonly goalsService: GoalsService) {}

  @MessagePattern(GOALS_PATTERNS.LIST)
  listGoals(
    @CurrentInternalContext() context: InternalAuthContext,
    @Payload() envelope: SignedTcpEnvelope<ListGoalsTcpPayload>,
  ): Promise<ListGoalsResponse> {
    return this.goalsService.listGoals(context, envelope.payload);
  }

  @MessagePattern(GOALS_PATTERNS.GET_BY_ID)
  getGoalById(
    @CurrentInternalContext() context: InternalAuthContext,
    @Payload() envelope: SignedTcpEnvelope<GetGoalByIdTcpPayload>,
  ): Promise<GetGoalResponse> {
    return this.goalsService.getGoalById(context, envelope.payload);
  }

  @MessagePattern(GOALS_PATTERNS.CREATE)
  createGoal(
    @CurrentInternalContext() context: InternalAuthContext,
    @Payload() envelope: SignedTcpEnvelope<CreateGoalTcpPayload>,
  ): Promise<CreateGoalResponse> {
    return this.goalsService.createGoal(context, envelope.payload);
  }

  @MessagePattern(GOALS_PATTERNS.UPDATE)
  updateGoal(
    @CurrentInternalContext() context: InternalAuthContext,
    @Payload() envelope: SignedTcpEnvelope<UpdateGoalTcpPayload>,
  ): Promise<UpdateGoalResponse> {
    return this.goalsService.updateGoal(context, envelope.payload);
  }
}
