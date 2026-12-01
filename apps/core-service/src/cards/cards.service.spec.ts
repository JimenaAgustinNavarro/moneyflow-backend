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
const CATEGORY_EXPENSE_ID = '66666666-6666-4666-8666-666666666666';
const FUND_ID = '99999999-9999-4999-8999-999999999999';
const ENTRY_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const TX_ID = '77777777-7777-4777-8777-777777777777';
const OP_ID = '88888888-8888-4888-8888-888888888888';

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
    category: {
      findFirst: jest.Mock;
    };
    fund: {
      findFirst: jest.Mock;
    };
    fundEntry: {
      aggregate: jest.Mock;
      create: jest.Mock;
    };
    financialTransaction: {
      findFirst: jest.Mock;
      create: jest.Mock;
    };
    creditCardOperation: {
      create: jest.Mock;
      count: jest.Mock;
      findMany: jest.Mock;
    };
    creditCardInstallment: {
      create: jest.Mock;
      count: jest.Mock;
      findMany: jest.Mock;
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
      category: {
        findFirst: jest.fn(),
      },
      fund: {
        findFirst: jest.fn(),
      },
      fundEntry: {
        aggregate: jest.fn(),
        create: jest.fn(),
      },
      financialTransaction: {
        findFirst: jest.fn(),
        create: jest.fn(),
      },
      creditCardOperation: {
        create: jest.fn(),
        count: jest.fn(),
        findMany: jest.fn(),
      },
      creditCardInstallment: {
        create: jest.fn(),
        count: jest.fn(),
        findMany: jest.fn(),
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

  describe('recordPurchase', () => {
    it('records a 1-installment purchase updating currentDebt without touching fund_entries', async () => {
      const card = makeCardRow({
        creditLimit: new Prisma.Decimal('3000.00'),
        currentDebt: new Prisma.Decimal('0.00'),
        billingCloseDay: 15,
        paymentDueDay: 5,
      });

      prismaMock.financialTransaction.findFirst.mockResolvedValue(null);
      prismaMock.$queryRaw.mockResolvedValue([{ id: CARD_ID }]);
      prismaMock.creditCard.findFirst.mockResolvedValue(card);
      prismaMock.category.findFirst.mockResolvedValue({
        id: CATEGORY_EXPENSE_ID,
        kind: 'EXPENSE',
        isArchived: false,
      });
      prismaMock.financialTransaction.create.mockResolvedValue({
        id: TX_ID,
        userId: USER_A,
        type: 'EXPENSE',
        status: 'POSTED',
        amount: new Prisma.Decimal('450.50'),
        currency: 'PEN',
        occurredOn: new Date(Date.UTC(2026, 10, 10)),
        recordedAt: new Date('2026-11-10T15:00:00.000Z'),
        description: 'Supermercado',
        notes: null,
        categoryId: CATEGORY_EXPENSE_ID,
        relatedTransactionId: null,
        idempotencyKey: 'idem-1',
        createdAt: new Date('2026-11-10T15:00:00.000Z'),
        updatedAt: new Date('2026-11-10T15:00:00.000Z'),
      });
      prismaMock.creditCardOperation.create.mockResolvedValue({
        id: OP_ID,
        creditCardId: CARD_ID,
        transactionId: TX_ID,
        kind: 'PURCHASE',
        status: 'POSTED',
        amount: new Prisma.Decimal('450.50'),
        currency: 'PEN',
        occurredOn: new Date(Date.UTC(2026, 10, 10)),
        description: 'Supermercado',
        notes: null,
        categoryId: CATEGORY_EXPENSE_ID,
        fundId: null,
        installmentsCount: 1,
        createdAt: new Date('2026-11-10T15:00:00.000Z'),
        updatedAt: new Date('2026-11-10T15:00:00.000Z'),
      });
      prismaMock.creditCardInstallment.create.mockImplementation(
        ({ data }: { data: Record<string, unknown> }) =>
          Promise.resolve({
            id: `inst-${String(data.installmentNumber)}`,
            ...data,
            amount: new Prisma.Decimal(String(data.amount)),
            createdAt: new Date('2026-11-10T15:00:00.000Z'),
            updatedAt: new Date('2026-11-10T15:00:00.000Z'),
          }),
      );
      prismaMock.creditCard.update.mockResolvedValue(
        makeCardRow({
          creditLimit: new Prisma.Decimal('3000.00'),
          currentDebt: new Prisma.Decimal('450.50'),
          billingCloseDay: 15,
          paymentDueDay: 5,
        }),
      );

      const res = await service.recordPurchase(makeCtx(USER_A), {
        cardId: CARD_ID,
        amount: '450.50',
        categoryId: CATEGORY_EXPENSE_ID,
        description: 'Supermercado',
        installments: 1,
        occurredOn: '2026-11-10',
        idempotencyKey: 'idem-1',
      });

      expect(res.card.currentDebt).toBe('450.50');
      expect(res.card.availableCredit).toBe('2549.50');
      expect(res.transaction.type).toBe('EXPENSE');
      expect(res.transaction.entries).toEqual([]);
      expect(res.installments).toHaveLength(1);
      expect(res.installments[0]).toMatchObject({
        installmentNumber: 1,
        totalInstallments: 1,
        amount: '450.50',
        billingStart: '2026-10-16',
        billingEnd: '2026-11-15',
        paymentDueDate: '2026-12-05',
      });
    });

    it('records a 6-installment purchase of 100.00 with equitable distribution summing 100.00', async () => {
      const card = makeCardRow({
        creditLimit: new Prisma.Decimal('1000.00'),
        currentDebt: new Prisma.Decimal('0.00'),
        billingCloseDay: 20,
        paymentDueDay: 5,
      });

      prismaMock.financialTransaction.findFirst.mockResolvedValue(null);
      prismaMock.$queryRaw.mockResolvedValue([{ id: CARD_ID }]);
      prismaMock.creditCard.findFirst.mockResolvedValue(card);
      prismaMock.category.findFirst.mockResolvedValue({
        id: CATEGORY_EXPENSE_ID,
        kind: 'EXPENSE',
        isArchived: false,
      });
      prismaMock.financialTransaction.create.mockResolvedValue({
        id: TX_ID,
        userId: USER_A,
        type: 'EXPENSE',
        status: 'POSTED',
        amount: new Prisma.Decimal('100.00'),
        currency: 'PEN',
        occurredOn: new Date(Date.UTC(2026, 10, 25)),
        recordedAt: new Date('2026-11-25T15:00:00.000Z'),
        description: 'Audifonos',
        notes: null,
        categoryId: CATEGORY_EXPENSE_ID,
        relatedTransactionId: null,
        idempotencyKey: 'idem-6',
        createdAt: new Date('2026-11-25T15:00:00.000Z'),
        updatedAt: new Date('2026-11-25T15:00:00.000Z'),
      });
      prismaMock.creditCardOperation.create.mockResolvedValue({
        id: OP_ID,
        creditCardId: CARD_ID,
        transactionId: TX_ID,
        kind: 'PURCHASE',
        status: 'POSTED',
        amount: new Prisma.Decimal('100.00'),
        currency: 'PEN',
        occurredOn: new Date(Date.UTC(2026, 10, 25)),
        description: 'Audifonos',
        notes: null,
        categoryId: CATEGORY_EXPENSE_ID,
        fundId: null,
        installmentsCount: 6,
        createdAt: new Date('2026-11-25T15:00:00.000Z'),
        updatedAt: new Date('2026-11-25T15:00:00.000Z'),
      });
      prismaMock.creditCardInstallment.create.mockImplementation(
        ({ data }: { data: Record<string, unknown> }) =>
          Promise.resolve({
            id: `inst-${String(data.installmentNumber)}`,
            ...data,
            amount: new Prisma.Decimal(String(data.amount)),
            createdAt: new Date('2026-11-25T15:00:00.000Z'),
            updatedAt: new Date('2026-11-25T15:00:00.000Z'),
          }),
      );
      prismaMock.creditCard.update.mockResolvedValue(
        makeCardRow({
          creditLimit: new Prisma.Decimal('1000.00'),
          currentDebt: new Prisma.Decimal('100.00'),
          billingCloseDay: 20,
          paymentDueDay: 5,
        }),
      );

      const res = await service.recordPurchase(makeCtx(USER_A), {
        cardId: CARD_ID,
        amount: '100.00',
        categoryId: CATEGORY_EXPENSE_ID,
        description: 'Audifonos',
        installments: 6,
        occurredOn: '2026-11-25',
        idempotencyKey: 'idem-6',
      });

      expect(res.installments.map((i) => i.amount)).toEqual([
        '16.67',
        '16.67',
        '16.67',
        '16.67',
        '16.66',
        '16.66',
      ]);
      expect(res.installments[0].paymentDueDate).toBe('2027-01-05');
      expect(res.installments[5].paymentDueDate).toBe('2027-06-05');
    });

    it('uses America/Lima date when occurredOn is omitted during 19:00-23:59 Lima window', async () => {
      jest.useFakeTimers().setSystemTime(new Date('2026-12-01T04:30:00.000Z'));
      try {
        const card = makeCardRow({
          creditLimit: new Prisma.Decimal('1000.00'),
          currentDebt: new Prisma.Decimal('0.00'),
        });
        prismaMock.financialTransaction.findFirst.mockResolvedValue(null);
        prismaMock.$queryRaw.mockResolvedValue([{ id: CARD_ID }]);
        prismaMock.creditCard.findFirst.mockResolvedValue(card);
        prismaMock.category.findFirst.mockResolvedValue({
          id: CATEGORY_EXPENSE_ID,
          kind: 'EXPENSE',
          isArchived: false,
        });
        prismaMock.financialTransaction.create.mockImplementation(
          ({ data }: { data: Record<string, unknown> }) =>
            Promise.resolve({
              id: TX_ID,
              ...data,
              amount: new Prisma.Decimal(String(data.amount)),
              recordedAt: new Date('2026-12-01T04:30:00.000Z'),
              relatedTransactionId: null,
              createdAt: new Date('2026-12-01T04:30:00.000Z'),
              updatedAt: new Date('2026-12-01T04:30:00.000Z'),
            }),
        );
        prismaMock.creditCardOperation.create.mockImplementation(
          ({ data }: { data: Record<string, unknown> }) =>
            Promise.resolve({
              id: OP_ID,
              ...data,
              amount: new Prisma.Decimal(String(data.amount)),
              createdAt: new Date('2026-12-01T04:30:00.000Z'),
              updatedAt: new Date('2026-12-01T04:30:00.000Z'),
            }),
        );
        prismaMock.creditCardInstallment.create.mockImplementation(
          ({ data }: { data: Record<string, unknown> }) =>
            Promise.resolve({
              id: 'inst-1',
              ...data,
              amount: new Prisma.Decimal(String(data.amount)),
              createdAt: new Date('2026-12-01T04:30:00.000Z'),
              updatedAt: new Date('2026-12-01T04:30:00.000Z'),
            }),
        );
        prismaMock.creditCard.update.mockResolvedValue(
          makeCardRow({ currentDebt: new Prisma.Decimal('50.00') }),
        );

        const res = await service.recordPurchase(makeCtx(USER_A), {
          cardId: CARD_ID,
          amount: '50.00',
          categoryId: CATEGORY_EXPENSE_ID,
          description: 'Cena tardia',
          idempotencyKey: 'idem-lima-night',
        });

        expect(res.operation.occurredOn).toBe('2026-11-30');
        expect(res.transaction.occurredOn).toBe('2026-11-30');
      } finally {
        jest.useRealTimers();
      }
    });

    it('rejects amount < installments * 0.01 with 400 Bad Request', async () => {
      await expectRpcStatus(
        service.recordPurchase(makeCtx(USER_A), {
          cardId: CARD_ID,
          amount: '0.20',
          categoryId: CATEGORY_EXPENSE_ID,
          description: 'Micro compra',
          installments: 60,
          idempotencyKey: 'idem-micro',
        }),
        400,
      );
    });

    it('rejects over-limit purchase (409), archived card (409), non-EXPENSE category (400), archived category (409), and missing category (404)', async () => {
      prismaMock.financialTransaction.findFirst.mockResolvedValue(null);
      prismaMock.$queryRaw.mockResolvedValue([{ id: CARD_ID }]);
      prismaMock.creditCard.findFirst.mockResolvedValue(
        makeCardRow({
          creditLimit: new Prisma.Decimal('1000.00'),
          currentDebt: new Prisma.Decimal('800.00'),
        }),
      );
      prismaMock.category.findFirst.mockResolvedValue({
        id: CATEGORY_EXPENSE_ID,
        kind: 'EXPENSE',
        isArchived: false,
      });

      await expectRpcStatus(
        service.recordPurchase(makeCtx(USER_A), {
          cardId: CARD_ID,
          amount: '200.01',
          categoryId: CATEGORY_EXPENSE_ID,
          description: 'Sobrecupo',
          idempotencyKey: 'idem-overlimit',
        }),
        409,
      );

      prismaMock.creditCard.findFirst.mockResolvedValue(makeCardRow({ isArchived: true }));
      await expectRpcStatus(
        service.recordPurchase(makeCtx(USER_A), {
          cardId: CARD_ID,
          amount: '10.00',
          categoryId: CATEGORY_EXPENSE_ID,
          description: 'Archivada',
          idempotencyKey: 'idem-archived-card',
        }),
        409,
      );

      prismaMock.creditCard.findFirst.mockResolvedValue(makeCardRow());
      prismaMock.category.findFirst.mockResolvedValue(null);
      await expectRpcStatus(
        service.recordPurchase(makeCtx(USER_A), {
          cardId: CARD_ID,
          amount: '10.00',
          categoryId: CATEGORY_EXPENSE_ID,
          description: 'Cat inexistente',
          idempotencyKey: 'idem-missing-cat',
        }),
        404,
      );

      prismaMock.category.findFirst.mockResolvedValue({
        id: CATEGORY_EXPENSE_ID,
        kind: 'INCOME',
        isArchived: false,
      });
      await expectRpcStatus(
        service.recordPurchase(makeCtx(USER_A), {
          cardId: CARD_ID,
          amount: '10.00',
          categoryId: CATEGORY_EXPENSE_ID,
          description: 'Cat ingreso',
          idempotencyKey: 'idem-income-cat',
        }),
        400,
      );

      prismaMock.category.findFirst.mockResolvedValue({
        id: CATEGORY_EXPENSE_ID,
        kind: 'EXPENSE',
        isArchived: true,
      });
      await expectRpcStatus(
        service.recordPurchase(makeCtx(USER_A), {
          cardId: CARD_ID,
          amount: '10.00',
          categoryId: CATEGORY_EXPENSE_ID,
          description: 'Cat archivada',
          idempotencyKey: 'idem-archived-cat',
        }),
        409,
      );
    });

    it('replays identical purchase on same Idempotency-Key and rejects mismatched or voided key with 409', async () => {
      const existingTx = {
        id: TX_ID,
        type: 'EXPENSE',
        status: 'POSTED',
        amount: new Prisma.Decimal('100.00'),
        currency: 'PEN',
        occurredOn: new Date(Date.UTC(2026, 10, 25)),
        recordedAt: new Date('2026-11-25T15:00:00.000Z'),
        description: 'Compra',
        notes: null,
        categoryId: CATEGORY_EXPENSE_ID,
        relatedTransactionId: null,
        idempotencyKey: 'idem-replay',
        createdAt: new Date('2026-11-25T15:00:00.000Z'),
        updatedAt: new Date('2026-11-25T15:00:00.000Z'),
        creditCardOperation: {
          id: OP_ID,
          creditCardId: CARD_ID,
          transactionId: TX_ID,
          kind: 'PURCHASE',
          status: 'POSTED',
          amount: new Prisma.Decimal('100.00'),
          currency: 'PEN',
          occurredOn: new Date(Date.UTC(2026, 10, 25)),
          description: 'Compra',
          notes: null,
          categoryId: CATEGORY_EXPENSE_ID,
          fundId: null,
          installmentsCount: 3,
          createdAt: new Date('2026-11-25T15:00:00.000Z'),
          updatedAt: new Date('2026-11-25T15:00:00.000Z'),
          installments: [],
        },
      };

      prismaMock.financialTransaction.findFirst.mockResolvedValue(existingTx);
      prismaMock.creditCard.findFirst.mockResolvedValue(
        makeCardRow({ currentDebt: new Prisma.Decimal('100.00') }),
      );

      const replay = await service.recordPurchase(makeCtx(USER_A), {
        cardId: CARD_ID,
        amount: '100.00',
        categoryId: CATEGORY_EXPENSE_ID,
        description: 'Compra',
        installments: 3,
        occurredOn: '2026-11-25',
        idempotencyKey: 'idem-replay',
      });
      expect(replay.operation.id).toBe(OP_ID);
      expect(prismaMock.$transaction).not.toHaveBeenCalled();

      await expectRpcStatus(
        service.recordPurchase(makeCtx(USER_A), {
          cardId: CARD_ID,
          amount: '120.00',
          categoryId: CATEGORY_EXPENSE_ID,
          description: 'Compra',
          installments: 3,
          occurredOn: '2026-11-25',
          idempotencyKey: 'idem-replay',
        }),
        409,
      );

      prismaMock.financialTransaction.findFirst.mockResolvedValue({
        ...existingTx,
        status: 'VOIDED',
      });
      await expectRpcStatus(
        service.recordPurchase(makeCtx(USER_A), {
          cardId: CARD_ID,
          amount: '100.00',
          categoryId: CATEGORY_EXPENSE_ID,
          description: 'Compra',
          installments: 3,
          occurredOn: '2026-11-25',
          idempotencyKey: 'idem-replay',
        }),
        409,
      );
    });
  });

  describe('listOperations and listInstallments', () => {
    it('enforces user_id isolation (404 for userB) and rejects inverted date ranges (400)', async () => {
      prismaMock.creditCard.findFirst.mockResolvedValue(null);

      await expectRpcStatus(service.listOperations(makeCtx(USER_B), { cardId: CARD_ID }), 404);
      await expectRpcStatus(service.listInstallments(makeCtx(USER_B), { cardId: CARD_ID }), 404);

      await expectRpcStatus(
        service.listOperations(makeCtx(USER_A), {
          cardId: CARD_ID,
          fromDate: '2026-12-01',
          toDate: '2026-11-01',
        }),
        400,
      );

      await expectRpcStatus(
        service.listInstallments(makeCtx(USER_A), {
          cardId: CARD_ID,
          fromDueDate: '2027-02-01',
          toDueDate: '2027-01-01',
        }),
        400,
      );
    });

    it('lists operations and installments for owned cards (including archived cards)', async () => {
      prismaMock.creditCard.findFirst.mockResolvedValue({ id: CARD_ID });
      prismaMock.creditCardOperation.count.mockResolvedValue(1);
      prismaMock.creditCardOperation.findMany.mockResolvedValue([
        {
          id: OP_ID,
          creditCardId: CARD_ID,
          transactionId: TX_ID,
          kind: 'PURCHASE',
          status: 'POSTED',
          amount: new Prisma.Decimal('100.00'),
          currency: 'PEN',
          occurredOn: new Date(Date.UTC(2026, 10, 25)),
          description: 'Compra',
          notes: null,
          categoryId: CATEGORY_EXPENSE_ID,
          fundId: null,
          installmentsCount: 3,
          createdAt: new Date('2026-11-25T15:00:00.000Z'),
          updatedAt: new Date('2026-11-25T15:00:00.000Z'),
        },
      ]);

      const ops = await service.listOperations(makeCtx(USER_A), {
        cardId: CARD_ID,
        kind: 'PURCHASE',
        page: 1,
        limit: 10,
      });
      expect(ops.total).toBe(1);
      expect(ops.items[0].amount).toBe('100.00');

      prismaMock.creditCardInstallment.count.mockResolvedValue(1);
      prismaMock.creditCardInstallment.findMany.mockResolvedValue([
        {
          id: 'inst-1',
          operationId: OP_ID,
          creditCardId: CARD_ID,
          installmentNumber: 1,
          totalInstallments: 3,
          amount: new Prisma.Decimal('33.34'),
          currency: 'PEN',
          billingStart: new Date(Date.UTC(2026, 10, 21)),
          billingEnd: new Date(Date.UTC(2026, 11, 20)),
          paymentDueDate: new Date(Date.UTC(2027, 0, 5)),
          status: 'SCHEDULED',
          createdAt: new Date('2026-11-25T15:00:00.000Z'),
          updatedAt: new Date('2026-11-25T15:00:00.000Z'),
        },
      ]);

      const insts = await service.listInstallments(makeCtx(USER_A), {
        cardId: CARD_ID,
        status: 'SCHEDULED',
      });
      expect(insts.total).toBe(1);
      expect(insts.items[0].amount).toBe('33.34');
      expect(insts.items[0].paymentDueDate).toBe('2027-01-05');
    });
  });

  describe('MF-026-02: recordPayment', () => {
    const baseNow = new Date('2026-11-26T15:00:00.000Z');

    function makeFundRow(overrides: Record<string, unknown> = {}) {
      return {
        id: FUND_ID,
        userId: USER_A,
        name: 'Cuenta Sueldo',
        currency: 'PEN',
        allowNegativeBalance: false,
        isArchived: false,
        ...overrides,
      };
    }

    it('records a partial payment enforcing DAG lock order (4 credit_cards -> 5 funds)', async () => {
      const lockOrder: string[] = [];
      prismaMock.financialTransaction.findFirst.mockResolvedValue(null);
      prismaMock.$queryRaw.mockImplementation((strings: TemplateStringsArray) => {
        const sql = strings.join(' ');
        if (sql.includes('credit_cards')) {
          lockOrder.push('4:credit_cards');
          return Promise.resolve([{ id: CARD_ID }]);
        }
        if (sql.includes('funds')) {
          lockOrder.push('5:funds');
          return Promise.resolve([{ id: FUND_ID }]);
        }
        return Promise.resolve([]);
      });
      prismaMock.creditCard.findFirst.mockResolvedValue(
        makeCardRow({ currentDebt: new Prisma.Decimal('400.00') }),
      );
      prismaMock.fund.findFirst.mockResolvedValue(makeFundRow());
      prismaMock.fundEntry.aggregate.mockResolvedValue({
        _sum: { signedAmount: new Prisma.Decimal('1000.00') },
      });
      prismaMock.financialTransaction.create.mockResolvedValue({
        id: TX_ID,
        type: 'CARD_PAYMENT',
        status: 'POSTED',
        amount: new Prisma.Decimal('150.00'),
        currency: 'PEN',
        occurredOn: new Date(Date.UTC(2026, 10, 26)),
        recordedAt: baseNow,
        description: 'Pago parcial',
        notes: null,
        categoryId: null,
        relatedTransactionId: null,
        idempotencyKey: 'pay-partial-1',
        createdAt: baseNow,
        updatedAt: baseNow,
      });
      prismaMock.fundEntry.create.mockResolvedValue({
        id: ENTRY_ID,
        fundId: FUND_ID,
        signedAmount: new Prisma.Decimal('-150.00'),
        currency: 'PEN',
        occurredOn: new Date(Date.UTC(2026, 10, 26)),
        createdAt: baseNow,
      });
      prismaMock.creditCardOperation.create.mockResolvedValue({
        id: OP_ID,
        creditCardId: CARD_ID,
        transactionId: TX_ID,
        kind: 'PAYMENT',
        status: 'POSTED',
        amount: new Prisma.Decimal('150.00'),
        currency: 'PEN',
        occurredOn: new Date(Date.UTC(2026, 10, 26)),
        description: 'Pago parcial',
        notes: null,
        categoryId: null,
        fundId: FUND_ID,
        installmentsCount: null,
        createdAt: baseNow,
        updatedAt: baseNow,
      });
      prismaMock.creditCard.update.mockResolvedValue(
        makeCardRow({ currentDebt: new Prisma.Decimal('250.00') }),
      );

      const res = await service.recordPayment(makeCtx(USER_A), {
        cardId: CARD_ID,
        fundId: FUND_ID,
        amount: '150.00',
        occurredOn: '2026-11-26',
        description: 'Pago parcial',
        idempotencyKey: 'pay-partial-1',
      });

      expect(lockOrder).toEqual(['4:credit_cards', '5:funds']);
      expect(res.transaction.type).toBe('CARD_PAYMENT');
      expect(res.transaction.entries).toHaveLength(1);
      expect(res.transaction.entries[0].signedAmount).toBe('-150.00');
      expect(res.operation.kind).toBe('PAYMENT');
      expect(res.operation.fundId).toBe(FUND_ID);
      expect(res.operation.categoryId).toBeNull();
      expect(res.operation.installmentsCount).toBeNull();
      expect(res.card.currentDebt).toBe('250.00');
      expect(res.card.availableCredit).toBe('4750.00');
      expect(res.fundBalanceAfter).toBe('850.00');
    });

    it('records a full payment bringing currentDebt to 0.00 and allows archiving the card afterwards', async () => {
      prismaMock.financialTransaction.findFirst.mockResolvedValue(null);
      prismaMock.$queryRaw
        .mockResolvedValueOnce([{ id: CARD_ID }])
        .mockResolvedValueOnce([{ id: FUND_ID }])
        .mockResolvedValueOnce([{ id: CARD_ID }]);
      prismaMock.creditCard.findFirst
        .mockResolvedValueOnce(makeCardRow({ currentDebt: new Prisma.Decimal('300.00') }))
        .mockResolvedValueOnce(makeCardRow({ currentDebt: new Prisma.Decimal('0.00') }));
      prismaMock.fund.findFirst.mockResolvedValue(makeFundRow());
      prismaMock.fundEntry.aggregate.mockResolvedValue({
        _sum: { signedAmount: new Prisma.Decimal('500.00') },
      });
      prismaMock.financialTransaction.create.mockResolvedValue({
        id: TX_ID,
        type: 'CARD_PAYMENT',
        status: 'POSTED',
        amount: new Prisma.Decimal('300.00'),
        currency: 'PEN',
        occurredOn: new Date(Date.UTC(2026, 10, 26)),
        recordedAt: baseNow,
        description: 'Pago de tarjeta: Visa Signature',
        notes: null,
        categoryId: null,
        relatedTransactionId: null,
        idempotencyKey: 'pay-full-1',
        createdAt: baseNow,
        updatedAt: baseNow,
      });
      prismaMock.fundEntry.create.mockResolvedValue({
        id: ENTRY_ID,
        fundId: FUND_ID,
        signedAmount: new Prisma.Decimal('-300.00'),
        currency: 'PEN',
        occurredOn: new Date(Date.UTC(2026, 10, 26)),
        createdAt: baseNow,
      });
      prismaMock.creditCardOperation.create.mockResolvedValue({
        id: OP_ID,
        creditCardId: CARD_ID,
        transactionId: TX_ID,
        kind: 'PAYMENT',
        status: 'POSTED',
        amount: new Prisma.Decimal('300.00'),
        currency: 'PEN',
        occurredOn: new Date(Date.UTC(2026, 10, 26)),
        description: 'Pago de tarjeta: Visa Signature',
        notes: null,
        categoryId: null,
        fundId: FUND_ID,
        installmentsCount: null,
        createdAt: baseNow,
        updatedAt: baseNow,
      });
      prismaMock.creditCard.update
        .mockResolvedValueOnce(makeCardRow({ currentDebt: new Prisma.Decimal('0.00') }))
        .mockResolvedValueOnce(
          makeCardRow({ currentDebt: new Prisma.Decimal('0.00'), isArchived: true }),
        );

      const payRes = await service.recordPayment(makeCtx(USER_A), {
        cardId: CARD_ID,
        fundId: FUND_ID,
        amount: '300.00',
        occurredOn: '2026-11-26',
        idempotencyKey: 'pay-full-1',
      });
      expect(payRes.card.currentDebt).toBe('0.00');
      expect(payRes.fundBalanceAfter).toBe('200.00');

      const archiveRes = await service.archiveCard(makeCtx(USER_A), { id: CARD_ID });
      expect(archiveRes.card.isArchived).toBe(true);
    });

    it('rejects payment when fund currency differs from card currency (400)', async () => {
      prismaMock.financialTransaction.findFirst.mockResolvedValue(null);
      prismaMock.$queryRaw
        .mockResolvedValueOnce([{ id: CARD_ID }])
        .mockResolvedValueOnce([{ id: FUND_ID }]);
      prismaMock.creditCard.findFirst.mockResolvedValue(
        makeCardRow({ currency: 'PEN', currentDebt: new Prisma.Decimal('200.00') }),
      );
      prismaMock.fund.findFirst.mockResolvedValue(makeFundRow({ currency: 'USD' }));

      await expectRpcStatus(
        service.recordPayment(makeCtx(USER_A), {
          cardId: CARD_ID,
          fundId: FUND_ID,
          amount: '100.00',
          occurredOn: '2026-11-26',
          idempotencyKey: 'pay-currency-mismatch',
        }),
        400,
      );
    });

    it('rejects payment on archived card or archived fund (409)', async () => {
      prismaMock.financialTransaction.findFirst.mockResolvedValue(null);
      prismaMock.$queryRaw
        .mockResolvedValueOnce([{ id: CARD_ID }])
        .mockResolvedValueOnce([{ id: FUND_ID }]);
      prismaMock.creditCard.findFirst.mockResolvedValue(
        makeCardRow({ isArchived: true, currentDebt: new Prisma.Decimal('200.00') }),
      );
      prismaMock.fund.findFirst.mockResolvedValue(makeFundRow());

      await expectRpcStatus(
        service.recordPayment(makeCtx(USER_A), {
          cardId: CARD_ID,
          fundId: FUND_ID,
          amount: '100.00',
          occurredOn: '2026-11-26',
          idempotencyKey: 'pay-archived-card',
        }),
        409,
      );

      prismaMock.$queryRaw
        .mockResolvedValueOnce([{ id: CARD_ID }])
        .mockResolvedValueOnce([{ id: FUND_ID }]);
      prismaMock.creditCard.findFirst.mockResolvedValue(
        makeCardRow({ currentDebt: new Prisma.Decimal('200.00') }),
      );
      prismaMock.fund.findFirst.mockResolvedValue(makeFundRow({ isArchived: true }));

      await expectRpcStatus(
        service.recordPayment(makeCtx(USER_A), {
          cardId: CARD_ID,
          fundId: FUND_ID,
          amount: '100.00',
          occurredOn: '2026-11-26',
          idempotencyKey: 'pay-archived-fund',
        }),
        409,
      );
    });

    it('rejects payment when fund has insufficient balance or payment exceeds currentDebt (409)', async () => {
      // Insufficient balance
      prismaMock.financialTransaction.findFirst.mockResolvedValue(null);
      prismaMock.$queryRaw
        .mockResolvedValueOnce([{ id: CARD_ID }])
        .mockResolvedValueOnce([{ id: FUND_ID }]);
      prismaMock.creditCard.findFirst.mockResolvedValue(
        makeCardRow({ currentDebt: new Prisma.Decimal('500.00') }),
      );
      prismaMock.fund.findFirst.mockResolvedValue(makeFundRow({ allowNegativeBalance: false }));
      prismaMock.fundEntry.aggregate.mockResolvedValue({
        _sum: { signedAmount: new Prisma.Decimal('50.00') },
      });

      await expectRpcStatus(
        service.recordPayment(makeCtx(USER_A), {
          cardId: CARD_ID,
          fundId: FUND_ID,
          amount: '100.00',
          occurredOn: '2026-11-26',
          idempotencyKey: 'pay-low-balance',
        }),
        409,
      );

      // Overpayment (amount > currentDebt)
      prismaMock.$queryRaw
        .mockResolvedValueOnce([{ id: CARD_ID }])
        .mockResolvedValueOnce([{ id: FUND_ID }]);
      prismaMock.creditCard.findFirst.mockResolvedValue(
        makeCardRow({ currentDebt: new Prisma.Decimal('80.00') }),
      );
      prismaMock.fund.findFirst.mockResolvedValue(makeFundRow());

      await expectRpcStatus(
        service.recordPayment(makeCtx(USER_A), {
          cardId: CARD_ID,
          fundId: FUND_ID,
          amount: '100.00',
          occurredOn: '2026-11-26',
          idempotencyKey: 'pay-overpay',
        }),
        409,
      );

      // Zero debt
      prismaMock.$queryRaw
        .mockResolvedValueOnce([{ id: CARD_ID }])
        .mockResolvedValueOnce([{ id: FUND_ID }]);
      prismaMock.creditCard.findFirst.mockResolvedValue(
        makeCardRow({ currentDebt: new Prisma.Decimal('0.00') }),
      );
      prismaMock.fund.findFirst.mockResolvedValue(makeFundRow());

      await expectRpcStatus(
        service.recordPayment(makeCtx(USER_A), {
          cardId: CARD_ID,
          fundId: FUND_ID,
          amount: '10.00',
          occurredOn: '2026-11-26',
          idempotencyKey: 'pay-zero-debt',
        }),
        409,
      );
    });

    it('handles payment idempotency replay (deterministic description), parameter mismatch (409), and VOIDED tx (409)', async () => {
      const existingTx = {
        id: TX_ID,
        type: 'CARD_PAYMENT',
        status: 'POSTED',
        amount: new Prisma.Decimal('150.00'),
        currency: 'PEN',
        occurredOn: new Date(Date.UTC(2026, 10, 26)),
        recordedAt: baseNow,
        description: 'Pago de tarjeta: Visa Signature',
        notes: null,
        categoryId: null,
        relatedTransactionId: null,
        idempotencyKey: 'pay-idem-1',
        createdAt: baseNow,
        updatedAt: baseNow,
        fundEntries: [
          {
            id: ENTRY_ID,
            fundId: FUND_ID,
            signedAmount: new Prisma.Decimal('-150.00'),
            currency: 'PEN',
            occurredOn: new Date(Date.UTC(2026, 10, 26)),
            createdAt: baseNow,
          },
        ],
        creditCardOperation: {
          id: OP_ID,
          creditCardId: CARD_ID,
          transactionId: TX_ID,
          kind: 'PAYMENT',
          status: 'POSTED',
          amount: new Prisma.Decimal('150.00'),
          currency: 'PEN',
          occurredOn: new Date(Date.UTC(2026, 10, 26)),
          description: 'Pago de tarjeta: Visa Signature',
          notes: null,
          categoryId: null,
          fundId: FUND_ID,
          installmentsCount: null,
          createdAt: baseNow,
          updatedAt: baseNow,
          installments: [],
        },
      };

      // Replay with omitted description matches deterministic description
      prismaMock.financialTransaction.findFirst.mockResolvedValueOnce(existingTx);
      prismaMock.creditCard.findFirst.mockResolvedValueOnce(
        makeCardRow({ currentDebt: new Prisma.Decimal('250.00') }),
      );
      prismaMock.fundEntry.aggregate.mockResolvedValueOnce({
        _sum: { signedAmount: new Prisma.Decimal('850.00') },
      });

      const replay = await service.recordPayment(makeCtx(USER_A), {
        cardId: CARD_ID,
        fundId: FUND_ID,
        amount: '150.00',
        occurredOn: '2026-11-26',
        idempotencyKey: 'pay-idem-1',
      });
      expect(replay.transaction.id).toBe(TX_ID);
      expect(replay.fundBalanceAfter).toBe('850.00');
      expect(prismaMock.$transaction).not.toHaveBeenCalled();

      // Parameter mismatch (different amount) -> 409
      prismaMock.financialTransaction.findFirst.mockResolvedValueOnce(existingTx);
      await expectRpcStatus(
        service.recordPayment(makeCtx(USER_A), {
          cardId: CARD_ID,
          fundId: FUND_ID,
          amount: '200.00',
          occurredOn: '2026-11-26',
          idempotencyKey: 'pay-idem-1',
        }),
        409,
      );

      // Existing tx is VOIDED -> 409
      prismaMock.financialTransaction.findFirst.mockResolvedValueOnce({
        ...existingTx,
        status: 'VOIDED',
      });
      await expectRpcStatus(
        service.recordPayment(makeCtx(USER_A), {
          cardId: CARD_ID,
          fundId: FUND_ID,
          amount: '150.00',
          occurredOn: '2026-11-26',
          idempotencyKey: 'pay-idem-1',
        }),
        409,
      );
    });

    it('defaults occurredOn to America/Lima local date during 19:00-23:59 Lima window', async () => {
      jest.useFakeTimers();
      try {
        // 2026-11-26T03:30:00.000Z === 2026-11-25 22:30:00 America/Lima
        jest.setSystemTime(new Date('2026-11-26T03:30:00.000Z'));

        prismaMock.financialTransaction.findFirst.mockResolvedValue(null);
        prismaMock.$queryRaw
          .mockResolvedValueOnce([{ id: CARD_ID }])
          .mockResolvedValueOnce([{ id: FUND_ID }]);
        prismaMock.creditCard.findFirst.mockResolvedValue(
          makeCardRow({ currentDebt: new Prisma.Decimal('200.00') }),
        );
        prismaMock.fund.findFirst.mockResolvedValue(makeFundRow());
        prismaMock.fundEntry.aggregate.mockResolvedValue({
          _sum: { signedAmount: new Prisma.Decimal('500.00') },
        });
        prismaMock.financialTransaction.create.mockResolvedValue({
          id: TX_ID,
          type: 'CARD_PAYMENT',
          status: 'POSTED',
          amount: new Prisma.Decimal('50.00'),
          currency: 'PEN',
          occurredOn: new Date(Date.UTC(2026, 10, 25)),
          recordedAt: baseNow,
          description: 'Pago de tarjeta: Visa Signature',
          notes: null,
          categoryId: null,
          relatedTransactionId: null,
          idempotencyKey: 'pay-lima-1',
          createdAt: baseNow,
          updatedAt: baseNow,
        });
        prismaMock.fundEntry.create.mockResolvedValue({
          id: ENTRY_ID,
          fundId: FUND_ID,
          signedAmount: new Prisma.Decimal('-50.00'),
          currency: 'PEN',
          occurredOn: new Date(Date.UTC(2026, 10, 25)),
          createdAt: baseNow,
        });
        prismaMock.creditCardOperation.create.mockResolvedValue({
          id: OP_ID,
          creditCardId: CARD_ID,
          transactionId: TX_ID,
          kind: 'PAYMENT',
          status: 'POSTED',
          amount: new Prisma.Decimal('50.00'),
          currency: 'PEN',
          occurredOn: new Date(Date.UTC(2026, 10, 25)),
          description: 'Pago de tarjeta: Visa Signature',
          notes: null,
          categoryId: null,
          fundId: FUND_ID,
          installmentsCount: null,
          createdAt: baseNow,
          updatedAt: baseNow,
        });
        prismaMock.creditCard.update.mockResolvedValue(
          makeCardRow({ currentDebt: new Prisma.Decimal('150.00') }),
        );

        const res = await service.recordPayment(makeCtx(USER_A), {
          cardId: CARD_ID,
          fundId: FUND_ID,
          amount: '50.00',
          idempotencyKey: 'pay-lima-1',
        });

        expect(res.operation.occurredOn).toBe('2026-11-25');
        expect(res.transaction.occurredOn).toBe('2026-11-25');
      } finally {
        jest.useRealTimers();
      }
    });
  });
});
