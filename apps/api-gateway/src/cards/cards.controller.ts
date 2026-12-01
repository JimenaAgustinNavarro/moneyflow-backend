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
  ArchiveCardResponse,
  CARD_VALIDATION,
  CARDS_PATTERNS,
  CardLifecycleTcpPayload,
  CreateCardResponse,
  CreateCardTcpPayload,
  GetCardByIdTcpPayload,
  GetCardResponse,
  ListCardInstallmentsResponse,
  ListCardInstallmentsTcpPayload,
  ListCardOperationsResponse,
  ListCardOperationsTcpPayload,
  ListCardsResponse,
  ListCardsTcpPayload,
  RecordCardPaymentResponse,
  RecordCardPaymentTcpPayload,
  RecordCardPurchaseResponse,
  RecordCardPurchaseTcpPayload,
  UpdateCardResponse,
  UpdateCardTcpPayload,
} from '@app/shared';
import { Request } from 'express';
import { AuthenticatedGatewayUser } from '../auth/auth-jwt.service';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CoreTcpClientService } from '../core-client/core-tcp-client.service';
import {
  CreateCardPaymentDto,
  CreateCardPurchaseDto,
  ListCardInstallmentsQueryDto,
  ListCardOperationsQueryDto,
} from './dto/card-operations.dto';
import { CreateCardDto } from './dto/create-card.dto';
import { ListCardsQueryDto } from './dto/list-cards-query.dto';
import { UpdateCardDto } from './dto/update-card.dto';

function extractRequiredIdempotencyKey(request: Request): string {
  const rawHeader = request.headers['idempotency-key'];

  if (rawHeader === undefined) {
    throw new BadRequestException('Idempotency-Key header is required');
  }

  if (Array.isArray(rawHeader)) {
    throw new BadRequestException('Invalid Idempotency-Key header');
  }

  const trimmed = rawHeader.trim();
  if (trimmed.length === 0 || trimmed.length > CARD_VALIDATION.IDEMPOTENCY_KEY_MAX) {
    throw new BadRequestException(
      `Idempotency-Key must be between 1 and ${CARD_VALIDATION.IDEMPOTENCY_KEY_MAX} characters`,
    );
  }

  return trimmed;
}

@Controller('cards')
@UseGuards(JwtAuthGuard)
export class CardsController {
  constructor(private readonly coreTcpClient: CoreTcpClientService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  createCard(
    @Body() dto: CreateCardDto,
    @CurrentUser() currentUser: AuthenticatedGatewayUser,
    @Req() request: Request,
  ): Promise<CreateCardResponse> {
    const context = this.coreTcpClient.buildRequestContext(request, currentUser.userId);

    const payload: CreateCardTcpPayload = {
      name: dto.name,
      currency: dto.currency,
      creditLimit: dto.creditLimit,
      billingCloseDay: dto.billingCloseDay,
      paymentDueDay: dto.paymentDueDay,
      ...(dto.issuer !== undefined ? { issuer: dto.issuer } : {}),
      ...(dto.lastFour !== undefined ? { lastFour: dto.lastFour } : {}),
    };

    return this.coreTcpClient.send<CreateCardResponse, CreateCardTcpPayload>(
      CARDS_PATTERNS.CREATE,
      payload,
      { requestId: context.requestId, userId: currentUser.userId },
    );
  }

  @Get()
  @HttpCode(HttpStatus.OK)
  listCards(
    @Query() query: ListCardsQueryDto,
    @CurrentUser() currentUser: AuthenticatedGatewayUser,
    @Req() request: Request,
  ): Promise<ListCardsResponse> {
    const context = this.coreTcpClient.buildRequestContext(request, currentUser.userId);

    const payload: ListCardsTcpPayload = {
      ...(query.includeArchived !== undefined ? { includeArchived: query.includeArchived } : {}),
      ...(query.currency !== undefined ? { currency: query.currency } : {}),
    };

    return this.coreTcpClient.send<ListCardsResponse, ListCardsTcpPayload>(
      CARDS_PATTERNS.LIST,
      payload,
      { requestId: context.requestId, userId: currentUser.userId },
    );
  }

  @Get(':id')
  @HttpCode(HttpStatus.OK)
  getCardById(
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() currentUser: AuthenticatedGatewayUser,
    @Req() request: Request,
  ): Promise<GetCardResponse> {
    const context = this.coreTcpClient.buildRequestContext(request, currentUser.userId);
    const payload: GetCardByIdTcpPayload = { id };

    return this.coreTcpClient.send<GetCardResponse, GetCardByIdTcpPayload>(
      CARDS_PATTERNS.GET_BY_ID,
      payload,
      { requestId: context.requestId, userId: currentUser.userId },
    );
  }

  @Patch(':id')
  @HttpCode(HttpStatus.OK)
  updateCard(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateCardDto,
    @CurrentUser() currentUser: AuthenticatedGatewayUser,
    @Req() request: Request,
  ): Promise<UpdateCardResponse> {
    const context = this.coreTcpClient.buildRequestContext(request, currentUser.userId);

    const payload: UpdateCardTcpPayload = {
      id,
      ...(dto.name !== undefined ? { name: dto.name } : {}),
      ...(dto.creditLimit !== undefined ? { creditLimit: dto.creditLimit } : {}),
      ...(dto.billingCloseDay !== undefined ? { billingCloseDay: dto.billingCloseDay } : {}),
      ...(dto.paymentDueDay !== undefined ? { paymentDueDay: dto.paymentDueDay } : {}),
      ...(dto.issuer !== undefined ? { issuer: dto.issuer } : {}),
      ...(dto.lastFour !== undefined ? { lastFour: dto.lastFour } : {}),
    };

    return this.coreTcpClient.send<UpdateCardResponse, UpdateCardTcpPayload>(
      CARDS_PATTERNS.UPDATE,
      payload,
      { requestId: context.requestId, userId: currentUser.userId },
    );
  }

  @Post(':id/archive')
  @HttpCode(HttpStatus.OK)
  archiveCard(
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() currentUser: AuthenticatedGatewayUser,
    @Req() request: Request,
  ): Promise<ArchiveCardResponse> {
    const context = this.coreTcpClient.buildRequestContext(request, currentUser.userId);
    const payload: CardLifecycleTcpPayload = { id };

    return this.coreTcpClient.send<ArchiveCardResponse, CardLifecycleTcpPayload>(
      CARDS_PATTERNS.ARCHIVE,
      payload,
      { requestId: context.requestId, userId: currentUser.userId },
    );
  }

  @Post(':id/purchases')
  @HttpCode(HttpStatus.CREATED)
  recordPurchase(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: CreateCardPurchaseDto,
    @CurrentUser() currentUser: AuthenticatedGatewayUser,
    @Req() request: Request,
  ): Promise<RecordCardPurchaseResponse> {
    const idempotencyKey = extractRequiredIdempotencyKey(request);
    const context = this.coreTcpClient.buildRequestContext(request, currentUser.userId);

    const payload: RecordCardPurchaseTcpPayload = {
      cardId: id,
      amount: dto.amount,
      categoryId: dto.categoryId,
      description: dto.description,
      ...(dto.installments !== undefined ? { installments: dto.installments } : {}),
      ...(dto.occurredOn !== undefined ? { occurredOn: dto.occurredOn } : {}),
      ...(dto.notes !== undefined ? { notes: dto.notes } : {}),
      idempotencyKey,
    };

    return this.coreTcpClient.send<RecordCardPurchaseResponse, RecordCardPurchaseTcpPayload>(
      CARDS_PATTERNS.RECORD_PURCHASE,
      payload,
      { requestId: context.requestId, userId: currentUser.userId },
    );
  }

  @Post(':id/payments')
  @HttpCode(HttpStatus.CREATED)
  recordPayment(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: CreateCardPaymentDto,
    @CurrentUser() currentUser: AuthenticatedGatewayUser,
    @Req() request: Request,
  ): Promise<RecordCardPaymentResponse> {
    const idempotencyKey = extractRequiredIdempotencyKey(request);
    const context = this.coreTcpClient.buildRequestContext(request, currentUser.userId);

    const payload: RecordCardPaymentTcpPayload = {
      cardId: id,
      fundId: dto.fundId,
      amount: dto.amount,
      ...(dto.occurredOn !== undefined ? { occurredOn: dto.occurredOn } : {}),
      ...(dto.description !== undefined ? { description: dto.description } : {}),
      ...(dto.notes !== undefined ? { notes: dto.notes } : {}),
      idempotencyKey,
    };

    return this.coreTcpClient.send<RecordCardPaymentResponse, RecordCardPaymentTcpPayload>(
      CARDS_PATTERNS.RECORD_PAYMENT,
      payload,
      { requestId: context.requestId, userId: currentUser.userId },
    );
  }

  @Get(':id/operations')
  @HttpCode(HttpStatus.OK)
  listOperations(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Query() query: ListCardOperationsQueryDto,
    @CurrentUser() currentUser: AuthenticatedGatewayUser,
    @Req() request: Request,
  ): Promise<ListCardOperationsResponse> {
    const context = this.coreTcpClient.buildRequestContext(request, currentUser.userId);

    const payload: ListCardOperationsTcpPayload = {
      cardId: id,
      ...(query.page !== undefined ? { page: query.page } : {}),
      ...(query.limit !== undefined ? { limit: query.limit } : {}),
      ...(query.kind !== undefined ? { kind: query.kind } : {}),
      ...(query.status !== undefined ? { status: query.status } : {}),
      ...(query.fromDate !== undefined ? { fromDate: query.fromDate } : {}),
      ...(query.toDate !== undefined ? { toDate: query.toDate } : {}),
    };

    return this.coreTcpClient.send<ListCardOperationsResponse, ListCardOperationsTcpPayload>(
      CARDS_PATTERNS.LIST_OPERATIONS,
      payload,
      { requestId: context.requestId, userId: currentUser.userId },
    );
  }

  @Get(':id/installments')
  @HttpCode(HttpStatus.OK)
  listInstallments(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Query() query: ListCardInstallmentsQueryDto,
    @CurrentUser() currentUser: AuthenticatedGatewayUser,
    @Req() request: Request,
  ): Promise<ListCardInstallmentsResponse> {
    const context = this.coreTcpClient.buildRequestContext(request, currentUser.userId);

    const payload: ListCardInstallmentsTcpPayload = {
      cardId: id,
      ...(query.page !== undefined ? { page: query.page } : {}),
      ...(query.limit !== undefined ? { limit: query.limit } : {}),
      ...(query.status !== undefined ? { status: query.status } : {}),
      ...(query.fromDueDate !== undefined ? { fromDueDate: query.fromDueDate } : {}),
      ...(query.toDueDate !== undefined ? { toDueDate: query.toDueDate } : {}),
    };

    return this.coreTcpClient.send<ListCardInstallmentsResponse, ListCardInstallmentsTcpPayload>(
      CARDS_PATTERNS.LIST_INSTALLMENTS,
      payload,
      { requestId: context.requestId, userId: currentUser.userId },
    );
  }
}
