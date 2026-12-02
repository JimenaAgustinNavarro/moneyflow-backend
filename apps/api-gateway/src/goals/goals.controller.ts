import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  CreateGoalResponse,
  CreateGoalTcpPayload,
  GetGoalByIdTcpPayload,
  GetGoalResponse,
  GOALS_PATTERNS,
  ListGoalsResponse,
  ListGoalsTcpPayload,
  UpdateGoalResponse,
  UpdateGoalTcpPayload,
} from '@app/shared';
import { Request } from 'express';
import { AuthenticatedGatewayUser } from '../auth/auth-jwt.service';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CoreTcpClientService } from '../core-client/core-tcp-client.service';
import { CreateGoalDto, ListGoalsQueryDto, UpdateGoalDto } from './dto/goals.dto';

@Controller('goals')
@UseGuards(JwtAuthGuard)
export class GoalsController {
  constructor(private readonly coreTcpClient: CoreTcpClientService) {}

  @Get()
  @HttpCode(HttpStatus.OK)
  listGoals(
    @Query() query: ListGoalsQueryDto,
    @CurrentUser() currentUser: AuthenticatedGatewayUser,
    @Req() request: Request,
  ): Promise<ListGoalsResponse> {
    const context = this.coreTcpClient.buildRequestContext(request, currentUser.userId);

    const payload: ListGoalsTcpPayload = {
      ...(query.status !== undefined ? { status: query.status } : {}),
      ...(query.currency !== undefined ? { currency: query.currency } : {}),
    };

    return this.coreTcpClient.send<ListGoalsResponse, ListGoalsTcpPayload>(
      GOALS_PATTERNS.LIST,
      payload,
      { requestId: context.requestId, userId: currentUser.userId },
    );
  }

  @Get(':id')
  @HttpCode(HttpStatus.OK)
  getGoalById(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @CurrentUser() currentUser: AuthenticatedGatewayUser,
    @Req() request: Request,
  ): Promise<GetGoalResponse> {
    const context = this.coreTcpClient.buildRequestContext(request, currentUser.userId);

    const payload: GetGoalByIdTcpPayload = { id };

    return this.coreTcpClient.send<GetGoalResponse, GetGoalByIdTcpPayload>(
      GOALS_PATTERNS.GET_BY_ID,
      payload,
      { requestId: context.requestId, userId: currentUser.userId },
    );
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  createGoal(
    @Body() dto: CreateGoalDto,
    @CurrentUser() currentUser: AuthenticatedGatewayUser,
    @Req() request: Request,
  ): Promise<CreateGoalResponse> {
    const context = this.coreTcpClient.buildRequestContext(request, currentUser.userId);

    const payload: CreateGoalTcpPayload = {
      fundId: dto.fundId,
      name: dto.name,
      targetAmount: dto.targetAmount,
      ...(dto.targetDate !== undefined ? { targetDate: dto.targetDate } : {}),
      ...(dto.notes !== undefined ? { notes: dto.notes } : {}),
    };

    return this.coreTcpClient.send<CreateGoalResponse, CreateGoalTcpPayload>(
      GOALS_PATTERNS.CREATE,
      payload,
      { requestId: context.requestId, userId: currentUser.userId },
    );
  }

  @Patch(':id')
  @HttpCode(HttpStatus.OK)
  updateGoal(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: UpdateGoalDto,
    @CurrentUser() currentUser: AuthenticatedGatewayUser,
    @Req() request: Request,
  ): Promise<UpdateGoalResponse> {
    if (
      dto.name === undefined &&
      dto.targetAmount === undefined &&
      dto.targetDate === undefined &&
      dto.notes === undefined &&
      dto.status === undefined
    ) {
      throw new BadRequestException('At least one field must be provided to update a savings goal');
    }

    const context = this.coreTcpClient.buildRequestContext(request, currentUser.userId);

    const payload: UpdateGoalTcpPayload = {
      id,
      ...(dto.name !== undefined ? { name: dto.name } : {}),
      ...(dto.targetAmount !== undefined ? { targetAmount: dto.targetAmount } : {}),
      ...(dto.targetDate !== undefined ? { targetDate: dto.targetDate } : {}),
      ...(dto.notes !== undefined ? { notes: dto.notes } : {}),
      ...(dto.status !== undefined ? { status: dto.status } : {}),
    };

    return this.coreTcpClient.send<UpdateGoalResponse, UpdateGoalTcpPayload>(
      GOALS_PATTERNS.UPDATE,
      payload,
      { requestId: context.requestId, userId: currentUser.userId },
    );
  }
}
