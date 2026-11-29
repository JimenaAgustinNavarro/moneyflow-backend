import { InternalAuthContext } from '@app/shared';
import { RpcException } from '@nestjs/microservices';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CardsService } from './cards.service';

const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';
const CARD_ID = '33333333-3333-4333-8333-333333333333';
const CARD_ID_2 = '44444444-4444-4444-8444-444444444444';
const CARD_ID_3 = '55555555-5555-4555-8555-555555555555';

function makeCtx(userId: string): InternalAuthContext {
  return {
    userId,
    requestId: 'req-1',
    timestamp: 1700000000000,
    signature: 'sig-test',
  };
}

function makeCardRow(overrides: Record<string, unknown> = {}) {
  return {
    id: CARD_ID,
    userId: USER_A,
    name: 'Visa Signature',
    issuer: 'BCP',
    lastFour: '4321',
    currency: 'PEN',
    creditLimit: new Prisma.Decimal('5000.00'),
    currentDebt: new Prisma.Decimal('0.00'),
    billingCloseDay: 15,
    paymentDueDay: 25,
    isArchived: false,
    createdAt: new Date('2026-11-28T10:00:00.000Z'),
    updatedAt: new Date('2026-11-28T10:00:00.000Z'),
    ...overrides,
  };
}

async function expectRpcStatus(promise: Promise<unknown>, expectedStatus: number): Promise<void> {
  try {
    await promise;
    throw new Error(`Expected RpcException with statusCode ${expectedStatus}, but resolved`);
  } catch (err: unknown) {
    expect(err).toBeInstanceOf(RpcException);
    const payload = (err as RpcException).getError() as { statusCode?: number };
    expect(payload.statusCode).toBe(expectedStatus);
  }
}

describe('CardsService', () => {
  let service: CardsService;
  let prismaMock: {
    $queryRaw: jest.Mock;
    $transaction: jest.Mock;
    creditCard: {
      create: jest.Mock;
      findMany: jest.Mock;
      findFirst: jest.Mock;
      update: jest.Mock;
    };
  };

  beforeEach(() => {
    prismaMock = {
      $queryRaw: jest.fn(),
      $transaction: jest.fn(),
      creditCard: {
        create: jest.fn(),
        findMany: jest.fn(),
        findFirst: jest.fn(),
        update: jest.fn(),
      },
    };

    prismaMock.$transaction.mockImplementation(
      async (cb: (tx: typeof prismaMock) => Promise<unknown>) => cb(prismaMock),
    );

    service = new CardsService(prismaMock as unknown as PrismaService);
  });

  describe('createCard', () => {
    it('creates a card with currentDebt="0.00", availableCredit===creditLimit, and trims name/issuer', async () => {
      prismaMock.$queryRaw.mockResolvedValue([]);
      prismaMock.creditCard.create.mockResolvedValue(
        makeCardRow({ name: 'Visa Oro', issuer: 'BBVA', lastFour: null }),
      );

      const res = await service.createCard(makeCtx(USER_A), {
        name: '  Visa Oro  ',
        issuer: '  BBVA  ',
        lastFour: null,
        currency: 'PEN',
        creditLimit: '5000',
        billingCloseDay: 15,
        paymentDueDay: 25,
      });

      expect(res.card.currentDebt).toBe('0.00');
      expect(res.card.creditLimit).toBe('5000.00');
      expect(res.card.availableCredit).toBe('5000.00');
      expect(res.card.name).toBe('Visa Oro');
      expect(res.card.issuer).toBe('BBVA');
      expect(res.card.lastFour).toBeNull();
    });

    it('throws 409 Conflict when an active card with the same name already exists (pre-check)', async () => {
      prismaMock.$queryRaw.mockResolvedValue([{ id: CARD_ID }]);

      await expectRpcStatus(
        service.createCard(makeCtx(USER_A), {
          name: 'Visa Signature',
          currency: 'PEN',
          creditLimit: '5000.00',
          billingCloseDay: 15,
          paymentDueDay: 25,
        }),
        409,
      );
    });

    it('throws 409 Conflict on concurrent Prisma P2002 unique violation', async () => {
      prismaMock.$queryRaw.mockResolvedValue([]);
      prismaMock.creditCard.create.mockRejectedValue({ code: 'P2002' });

      await expectRpcStatus(
        service.createCard(makeCtx(USER_A), {
          name: 'Visa Signature',
          currency: 'PEN',
          creditLimit: '5000.00',
          billingCloseDay: 15,
          paymentDueDay: 25,
        }),
        409,
      );
    });
  });

  describe('listCards', () => {
    it('excludes archived cards from totalsByCurrency even when includeArchived=true, orders PEN then USD, and uses Decimal ROUND_HALF_UP', async () => {
      prismaMock.creditCard.findMany.mockResolvedValue([
        makeCardRow({
          id: CARD_ID,
          currency: 'USD',
          creditLimit: new Prisma.Decimal('1000.00'),
          currentDebt: new Prisma.Decimal('250.55'),
          isArchived: false,
        }),
        makeCardRow({
          id: CARD_ID_2,
          currency: 'PEN',
          creditLimit: new Prisma.Decimal('3000.00'),
          currentDebt: new Prisma.Decimal('100.25'),
          isArchived: false,
        }),
        makeCardRow({
          id: CARD_ID_3,
          currency: 'PEN',
          creditLimit: new Prisma.Decimal('9999.00'),
          currentDebt: new Prisma.Decimal('0.00'),
          isArchived: true,
        }),
      ]);

      const res = await service.listCards(makeCtx(USER_A), { includeArchived: true });

      expect(res.cards).toHaveLength(3);
      expect(res.totalsByCurrency).toEqual([
        {
          currency: 'PEN',
          totalCreditLimit: '3000.00',
          totalCurrentDebt: '100.25',
          totalAvailableCredit: '2899.75',
          cardCount: 1,
        },
        {
          currency: 'USD',
          totalCreditLimit: '1000.00',
          totalCurrentDebt: '250.55',
          totalAvailableCredit: '749.45',
          cardCount: 1,
        },
      ]);
    });
  });

  describe('user isolation (userA vs userB)', () => {
    it('returns 404 Not Found on getCardById, updateCard, and archiveCard for another user', async () => {
      prismaMock.creditCard.findFirst.mockResolvedValue(null);
      prismaMock.$queryRaw.mockResolvedValue([]);

      await expectRpcStatus(service.getCardById(makeCtx(USER_B), { id: CARD_ID }), 404);
      await expectRpcStatus(
        service.updateCard(makeCtx(USER_B), { id: CARD_ID, name: 'Hacked' }),
        404,
      );
      await expectRpcStatus(service.archiveCard(makeCtx(USER_B), { id: CARD_ID }), 404);
    });
  });

  describe('updateCard', () => {
    it('rejects empty update body with 400 Bad Request', async () => {
      await expectRpcStatus(service.updateCard(makeCtx(USER_A), { id: CARD_ID }), 400);
    });

    it('rejects updating an archived card with 409 Conflict', async () => {
      prismaMock.$queryRaw.mockResolvedValue([{ id: CARD_ID }]);
      prismaMock.creditCard.findFirst.mockResolvedValue(makeCardRow({ isArchived: true }));

      await expectRpcStatus(
        service.updateCard(makeCtx(USER_A), { id: CARD_ID, name: 'New Name' }),
        409,
      );
    });

    it('rejects creditLimit < currentDebt with 409 Conflict', async () => {
      prismaMock.$queryRaw.mockResolvedValue([{ id: CARD_ID }]);
      prismaMock.creditCard.findFirst.mockResolvedValue(
        makeCardRow({
          creditLimit: new Prisma.Decimal('5000.00'),
          currentDebt: new Prisma.Decimal('1500.00'),
        }),
      );

      await expectRpcStatus(
        service.updateCard(makeCtx(USER_A), { id: CARD_ID, creditLimit: '1000.00' }),
        409,
      );
    });

    it('allows creditLimit === currentDebt (availableCredit="0.00") and clears issuer/lastFour with null', async () => {
      prismaMock.$queryRaw.mockResolvedValue([{ id: CARD_ID }]);
      prismaMock.creditCard.findFirst.mockResolvedValue(
        makeCardRow({
          creditLimit: new Prisma.Decimal('5000.00'),
          currentDebt: new Prisma.Decimal('1500.00'),
        }),
      );
      prismaMock.creditCard.update.mockResolvedValue(
        makeCardRow({
          creditLimit: new Prisma.Decimal('1500.00'),
          currentDebt: new Prisma.Decimal('1500.00'),
          issuer: null,
          lastFour: null,
        }),
      );

      const res = await service.updateCard(makeCtx(USER_A), {
        id: CARD_ID,
        creditLimit: '1500.00',
        issuer: null,
        lastFour: null,
      });

      expect(res.card.availableCredit).toBe('0.00');
      expect(res.card.issuer).toBeNull();
      expect(res.card.lastFour).toBeNull();
      expect(prismaMock.$queryRaw).toHaveBeenCalledTimes(1);
    });

    it('throws 409 Conflict on concurrent Prisma P2002 during updateCard', async () => {
      prismaMock.$queryRaw.mockResolvedValue([{ id: CARD_ID }]);
      prismaMock.creditCard.findFirst.mockResolvedValue(makeCardRow());
      prismaMock.creditCard.update.mockRejectedValue({ code: 'P2002' });

      await expectRpcStatus(
        service.updateCard(makeCtx(USER_A), { id: CARD_ID, name: 'Duplicate' }),
        409,
      );
    });
  });

  describe('archiveCard', () => {
    it('rejects archiving when currentDebt > 0 with 409 Conflict', async () => {
      prismaMock.$queryRaw.mockResolvedValue([{ id: CARD_ID }]);
      prismaMock.creditCard.findFirst.mockResolvedValue(
        makeCardRow({ currentDebt: new Prisma.Decimal('10.00') }),
      );

      await expectRpcStatus(service.archiveCard(makeCtx(USER_A), { id: CARD_ID }), 409);
    });

    it('rejects archiving an already archived card with 409 Conflict', async () => {
      prismaMock.$queryRaw.mockResolvedValue([{ id: CARD_ID }]);
      prismaMock.creditCard.findFirst.mockResolvedValue(makeCardRow({ isArchived: true }));

      await expectRpcStatus(service.archiveCard(makeCtx(USER_A), { id: CARD_ID }), 409);
    });

    it('archives card with currentDebt="0.00" using FOR UPDATE lock', async () => {
      prismaMock.$queryRaw.mockResolvedValue([{ id: CARD_ID }]);
      prismaMock.creditCard.findFirst.mockResolvedValue(makeCardRow());
      prismaMock.creditCard.update.mockResolvedValue(makeCardRow({ isArchived: true }));

      const res = await service.archiveCard(makeCtx(USER_A), { id: CARD_ID });

      expect(res.card.isArchived).toBe(true);
      expect(prismaMock.$queryRaw).toHaveBeenCalledTimes(1);
    });
  });
});
