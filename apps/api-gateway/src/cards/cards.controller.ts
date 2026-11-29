import {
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
  CARDS_PATTERNS,
  CardLifecycleTcpPayload,
  CreateCardResponse,
  CreateCardTcpPayload,
  GetCardByIdTcpPayload,
  GetCardResponse,
  ListCardsResponse,
  ListCardsTcpPayload,
  UpdateCardResponse,
  UpdateCardTcpPayload,
} from '@app/shared';
import { Request } from 'express';
import { AuthenticatedGatewayUser } from '../auth/auth-jwt.service';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CoreTcpClientService } from '../core-client/core-tcp-client.service';
import { CreateCardDto } from './dto/create-card.dto';
import { ListCardsQueryDto } from './dto/list-cards-query.dto';
import { UpdateCardDto } from './dto/update-card.dto';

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
}
