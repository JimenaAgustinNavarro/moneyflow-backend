import {
  BadRequestException,
  Body,
  Controller,
  Delete,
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
  BUDGETS_PATTERNS,
  CopyBudgetsFromPreviousTcpPayload,
  CopyBudgetsResponse,
  CreateBudgetResponse,
  CreateBudgetTcpPayload,
  DeleteBudgetResponse,
  DeleteBudgetTcpPayload,
  ListBudgetsResponse,
  ListBudgetsTcpPayload,
  UpdateBudgetResponse,
  UpdateBudgetTcpPayload,
} from '@app/shared';
import { Request } from 'express';
import { AuthenticatedGatewayUser } from '../auth/auth-jwt.service';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CoreTcpClientService } from '../core-client/core-tcp-client.service';
import {
  CopyBudgetsFromPreviousDto,
  CreateBudgetDto,
  ListBudgetsQueryDto,
  UpdateBudgetDto,
} from './dto/budgets.dto';

@Controller('budgets')
@UseGuards(JwtAuthGuard)
export class BudgetsController {
  constructor(private readonly coreTcpClient: CoreTcpClientService) {}

  @Get()
  @HttpCode(HttpStatus.OK)
  listBudgets(
    @Query() query: ListBudgetsQueryDto,
    @CurrentUser() currentUser: AuthenticatedGatewayUser,
    @Req() request: Request,
  ): Promise<ListBudgetsResponse> {
    const context = this.coreTcpClient.buildRequestContext(request, currentUser.userId);

    const payload: ListBudgetsTcpPayload = {
      ...(query.yearMonth !== undefined ? { yearMonth: query.yearMonth } : {}),
      ...(query.currency !== undefined ? { currency: query.currency } : {}),
    };

    return this.coreTcpClient.send<ListBudgetsResponse, ListBudgetsTcpPayload>(
      BUDGETS_PATTERNS.LIST,
      payload,
      { requestId: context.requestId, userId: currentUser.userId },
    );
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  createBudget(
    @Body() dto: CreateBudgetDto,
    @CurrentUser() currentUser: AuthenticatedGatewayUser,
    @Req() request: Request,
  ): Promise<CreateBudgetResponse> {
    const context = this.coreTcpClient.buildRequestContext(request, currentUser.userId);

    const payload: CreateBudgetTcpPayload = {
      categoryId: dto.categoryId,
      currency: dto.currency,
      yearMonth: dto.yearMonth,
      amount: dto.amount,
      ...(dto.alertThresholdPercent !== undefined
        ? { alertThresholdPercent: dto.alertThresholdPercent }
        : {}),
    };

    return this.coreTcpClient.send<CreateBudgetResponse, CreateBudgetTcpPayload>(
      BUDGETS_PATTERNS.CREATE,
      payload,
      { requestId: context.requestId, userId: currentUser.userId },
    );
  }

  @Post('copy-from-previous')
  @HttpCode(HttpStatus.OK)
  copyBudgetsFromPrevious(
    @CurrentUser() currentUser: AuthenticatedGatewayUser,
    @Req() request: Request,
    @Body() dto: CopyBudgetsFromPreviousDto = {},
  ): Promise<CopyBudgetsResponse> {
    const context = this.coreTcpClient.buildRequestContext(request, currentUser.userId);

    const payload: CopyBudgetsFromPreviousTcpPayload = {
      ...(dto.targetYearMonth !== undefined ? { targetYearMonth: dto.targetYearMonth } : {}),
    };

    return this.coreTcpClient.send<CopyBudgetsResponse, CopyBudgetsFromPreviousTcpPayload>(
      BUDGETS_PATTERNS.COPY_FROM_PREVIOUS,
      payload,
      { requestId: context.requestId, userId: currentUser.userId },
    );
  }

  @Patch(':id')
  @HttpCode(HttpStatus.OK)
  updateBudget(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: UpdateBudgetDto,
    @CurrentUser() currentUser: AuthenticatedGatewayUser,
    @Req() request: Request,
  ): Promise<UpdateBudgetResponse> {
    if (dto.amount === undefined && dto.alertThresholdPercent === undefined) {
      throw new BadRequestException(
        'At least one of amount or alertThresholdPercent must be provided',
      );
    }

    const context = this.coreTcpClient.buildRequestContext(request, currentUser.userId);

    const payload: UpdateBudgetTcpPayload = {
      id,
      ...(dto.amount !== undefined ? { amount: dto.amount } : {}),
      ...(dto.alertThresholdPercent !== undefined
        ? { alertThresholdPercent: dto.alertThresholdPercent }
        : {}),
    };

    return this.coreTcpClient.send<UpdateBudgetResponse, UpdateBudgetTcpPayload>(
      BUDGETS_PATTERNS.UPDATE,
      payload,
      { requestId: context.requestId, userId: currentUser.userId },
    );
  }

  @Delete(':id')
  @HttpCode(HttpStatus.OK)
  deleteBudget(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @CurrentUser() currentUser: AuthenticatedGatewayUser,
    @Req() request: Request,
  ): Promise<DeleteBudgetResponse> {
    const context = this.coreTcpClient.buildRequestContext(request, currentUser.userId);

    const payload: DeleteBudgetTcpPayload = { id };

    return this.coreTcpClient.send<DeleteBudgetResponse, DeleteBudgetTcpPayload>(
      BUDGETS_PATTERNS.DELETE,
      payload,
      { requestId: context.requestId, userId: currentUser.userId },
    );
  }
}
