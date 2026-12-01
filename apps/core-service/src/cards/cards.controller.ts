import { Controller } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import {
  ArchiveCardResponse,
  CARDS_PATTERNS,
  CardLifecycleTcpPayload,
  CreateCardResponse,
  CreateCardTcpPayload,
  GetCardByIdTcpPayload,
  GetCardResponse,
  InternalAuthContext,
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
  SignedTcpEnvelope,
  UpdateCardResponse,
  UpdateCardTcpPayload,
} from '@app/shared';
import { CurrentInternalContext } from '../common/decorators/current-internal-context.decorator';
import { CardsService } from './cards.service';

@Controller()
export class CardsController {
  constructor(private readonly cardsService: CardsService) {}

  @MessagePattern(CARDS_PATTERNS.CREATE)
  createCard(
    @CurrentInternalContext() context: InternalAuthContext,
    @Payload() envelope: SignedTcpEnvelope<CreateCardTcpPayload>,
  ): Promise<CreateCardResponse> {
    return this.cardsService.createCard(context, envelope.payload);
  }

  @MessagePattern(CARDS_PATTERNS.LIST)
  listCards(
    @CurrentInternalContext() context: InternalAuthContext,
    @Payload() envelope: SignedTcpEnvelope<ListCardsTcpPayload>,
  ): Promise<ListCardsResponse> {
    return this.cardsService.listCards(context, envelope.payload);
  }

  @MessagePattern(CARDS_PATTERNS.GET_BY_ID)
  getCardById(
    @CurrentInternalContext() context: InternalAuthContext,
    @Payload() envelope: SignedTcpEnvelope<GetCardByIdTcpPayload>,
  ): Promise<GetCardResponse> {
    return this.cardsService.getCardById(context, envelope.payload);
  }

  @MessagePattern(CARDS_PATTERNS.UPDATE)
  updateCard(
    @CurrentInternalContext() context: InternalAuthContext,
    @Payload() envelope: SignedTcpEnvelope<UpdateCardTcpPayload>,
  ): Promise<UpdateCardResponse> {
    return this.cardsService.updateCard(context, envelope.payload);
  }

  @MessagePattern(CARDS_PATTERNS.ARCHIVE)
  archiveCard(
    @CurrentInternalContext() context: InternalAuthContext,
    @Payload() envelope: SignedTcpEnvelope<CardLifecycleTcpPayload>,
  ): Promise<ArchiveCardResponse> {
    return this.cardsService.archiveCard(context, envelope.payload);
  }

  @MessagePattern(CARDS_PATTERNS.RECORD_PURCHASE)
  recordPurchase(
    @CurrentInternalContext() context: InternalAuthContext,
    @Payload() envelope: SignedTcpEnvelope<RecordCardPurchaseTcpPayload>,
  ): Promise<RecordCardPurchaseResponse> {
    return this.cardsService.recordPurchase(context, envelope.payload);
  }

  @MessagePattern(CARDS_PATTERNS.RECORD_PAYMENT)
  recordPayment(
    @CurrentInternalContext() context: InternalAuthContext,
    @Payload() envelope: SignedTcpEnvelope<RecordCardPaymentTcpPayload>,
  ): Promise<RecordCardPaymentResponse> {
    return this.cardsService.recordPayment(context, envelope.payload);
  }

  @MessagePattern(CARDS_PATTERNS.LIST_OPERATIONS)
  listOperations(
    @CurrentInternalContext() context: InternalAuthContext,
    @Payload() envelope: SignedTcpEnvelope<ListCardOperationsTcpPayload>,
  ): Promise<ListCardOperationsResponse> {
    return this.cardsService.listOperations(context, envelope.payload);
  }

  @MessagePattern(CARDS_PATTERNS.LIST_INSTALLMENTS)
  listInstallments(
    @CurrentInternalContext() context: InternalAuthContext,
    @Payload() envelope: SignedTcpEnvelope<ListCardInstallmentsTcpPayload>,
  ): Promise<ListCardInstallmentsResponse> {
    return this.cardsService.listInstallments(context, envelope.payload);
  }
}
