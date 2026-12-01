import { CARDS_PATTERNS } from '@app/shared';
import {
  ConflictException,
  INestApplication,
  NotFoundException,
  ValidationPipe,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { AuthCookiesService } from '../auth/auth-cookies.service';
import { AuthJwtService } from '../auth/auth-jwt.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { AllExceptionsFilter } from '../common/filters/all-exceptions.filter';
import { OriginCsrfGuard } from '../common/guards/origin-csrf.guard';
import { CoreTcpClientService } from '../core-client/core-tcp-client.service';
import { CardsController } from './cards.controller';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const CARD_ID = '33333333-3333-4333-8333-333333333333';
const CATEGORY_ID = '44444444-4444-4444-8444-444444444444';

describe('CardsController (HTTP)', () => {
  let app: INestApplication;
  let coreTcpClientMock: {
    buildRequestContext: jest.Mock;
    send: jest.Mock;
  };
  let authJwtServiceMock: {
    verifyAccessToken: jest.Mock;
  };

  beforeAll(async () => {
    coreTcpClientMock = {
      buildRequestContext: jest.fn().mockReturnValue({ requestId: 'req-1', userId: USER_ID }),
      send: jest.fn(),
    };

    authJwtServiceMock = {
      verifyAccessToken: jest.fn().mockResolvedValue({
        userId: USER_ID,
        email: 'user@moneyflow.pe',
        sessionId: 'sess-1',
      }),
    };

    const moduleFixture: TestingModule = await Test.createTestingModule({
      controllers: [CardsController],
      providers: [
        { provide: CoreTcpClientService, useValue: coreTcpClientMock },
        { provide: AuthJwtService, useValue: authJwtServiceMock },
        {
          provide: AuthCookiesService,
          useValue: { getAccessTokenFromRequest: jest.fn().mockReturnValue('valid-token') },
        },
        {
          provide: ConfigService,
          useValue: { get: jest.fn().mockReturnValue('http://localhost:3000') },
        },
        JwtAuthGuard,
        { provide: APP_FILTER, useClass: AllExceptionsFilter },
        { provide: APP_GUARD, useClass: OriginCsrfGuard },
      ],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    coreTcpClientMock.send.mockReset();
  });

  const authHeaders = {
    Cookie: 'mf_access_token=valid-token',
    Origin: 'http://localhost:3000',
  };

  describe('400 Bad Request validations', () => {
    it.each([['0'], ['-10'], ['10.123'], ['NaN'], [1000], ['1000000000000.00']])(
      'rejects invalid creditLimit %p with 400',
      async (creditLimit) => {
        await request(app.getHttpServer())
          .post('/api/v1/cards')
          .set(authHeaders)
          .send({
            name: 'Visa',
            currency: 'PEN',
            creditLimit,
            billingCloseDay: 15,
            paymentDueDay: 25,
          })
          .expect(400);
      },
    );

    it.each([[0], [29], [15.5], ['15']])(
      'rejects invalid billingCloseDay %p with 400',
      async (billingCloseDay) => {
        await request(app.getHttpServer())
          .post('/api/v1/cards')
          .set(authHeaders)
          .send({
            name: 'Visa',
            currency: 'PEN',
            creditLimit: '5000.00',
            billingCloseDay,
            paymentDueDay: 25,
          })
          .expect(400);
      },
    );

    it.each([['12a4'], ['123'], ['12345']])(
      'rejects invalid lastFour %p with 400',
      async (lastFour) => {
        await request(app.getHttpServer())
          .post('/api/v1/cards')
          .set(authHeaders)
          .send({
            name: 'Visa',
            currency: 'PEN',
            creditLimit: '5000.00',
            billingCloseDay: 15,
            paymentDueDay: 25,
            lastFour,
          })
          .expect(400);
      },
    );

    it('rejects whitespace-only name with 400', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/cards')
        .set(authHeaders)
        .send({
          name: '   ',
          currency: 'PEN',
          creditLimit: '5000.00',
          billingCloseDay: 15,
          paymentDueDay: 25,
        })
        .expect(400);
    });

    it('rejects non-whitelisted fields (currency, currentDebt, userId) on PATCH with 400', async () => {
      await request(app.getHttpServer())
        .patch(`/api/v1/cards/${CARD_ID}`)
        .set(authHeaders)
        .send({ currency: 'USD', currentDebt: '0.00', userId: USER_ID })
        .expect(400);
    });

    it('rejects non-UUID :id and invalid includeArchived query with 400', async () => {
      await request(app.getHttpServer())
        .get('/api/v1/cards/not-a-uuid')
        .set(authHeaders)
        .expect(400);

      await request(app.getHttpServer())
        .get('/api/v1/cards?includeArchived=invalid')
        .set(authHeaders)
        .expect(400);
    });
  });

  describe('happy paths and RPC error translation', () => {
    it('forwards POST /cards payload and userId to CoreTcpClientService', async () => {
      coreTcpClientMock.send.mockResolvedValue({ card: { id: CARD_ID } });

      await request(app.getHttpServer())
        .post('/api/v1/cards')
        .set(authHeaders)
        .send({
          name: '  Visa Signature  ',
          currency: 'PEN',
          creditLimit: '5000.00',
          billingCloseDay: 15,
          paymentDueDay: 25,
        })
        .expect(201);

      const calls = coreTcpClientMock.send.mock.calls as unknown[][];
      expect(calls[0][0]).toBe(CARDS_PATTERNS.CREATE);
      expect(calls[0][1]).toEqual({
        name: 'Visa Signature',
        currency: 'PEN',
        creditLimit: '5000.00',
        billingCloseDay: 15,
        paymentDueDay: 25,
      });
      expect(calls[0][2]).toEqual({ requestId: 'req-1', userId: USER_ID });
    });

    it('forwards GET /cards, GET /cards/:id, PATCH /cards/:id, and POST /cards/:id/archive', async () => {
      coreTcpClientMock.send.mockResolvedValue({ cards: [], totalsByCurrency: [] });
      await request(app.getHttpServer())
        .get('/api/v1/cards?includeArchived=true&currency=USD')
        .set(authHeaders)
        .expect(200);

      let calls = coreTcpClientMock.send.mock.calls as unknown[][];
      expect(calls[0][0]).toBe(CARDS_PATTERNS.LIST);
      expect(calls[0][1]).toEqual({ includeArchived: true, currency: 'USD' });

      coreTcpClientMock.send.mockResolvedValue({ card: { id: CARD_ID } });
      await request(app.getHttpServer())
        .get(`/api/v1/cards/${CARD_ID}`)
        .set(authHeaders)
        .expect(200);
      calls = coreTcpClientMock.send.mock.calls as unknown[][];
      expect(calls[1][0]).toBe(CARDS_PATTERNS.GET_BY_ID);
      expect(calls[1][1]).toEqual({ id: CARD_ID });

      await request(app.getHttpServer())
        .patch(`/api/v1/cards/${CARD_ID}`)
        .set(authHeaders)
        .send({ issuer: null, creditLimit: '6000.00' })
        .expect(200);
      calls = coreTcpClientMock.send.mock.calls as unknown[][];
      expect(calls[2][0]).toBe(CARDS_PATTERNS.UPDATE);
      expect(calls[2][1]).toEqual({
        id: CARD_ID,
        issuer: null,
        creditLimit: '6000.00',
      });

      await request(app.getHttpServer())
        .post(`/api/v1/cards/${CARD_ID}/archive`)
        .set(authHeaders)
        .expect(200);
      calls = coreTcpClientMock.send.mock.calls as unknown[][];
      expect(calls[3][0]).toBe(CARDS_PATTERNS.ARCHIVE);
      expect(calls[3][1]).toEqual({ id: CARD_ID });
    });

    it('translates 404 and 409 errors from CoreTcpClientService to HTTP responses', async () => {
      coreTcpClientMock.send.mockRejectedValueOnce(new NotFoundException('Credit card not found'));
      await request(app.getHttpServer())
        .get(`/api/v1/cards/${CARD_ID}`)
        .set(authHeaders)
        .expect(404);

      coreTcpClientMock.send.mockRejectedValueOnce(
        new ConflictException('An active credit card with this name already exists'),
      );
      await request(app.getHttpServer())
        .post('/api/v1/cards')
        .set(authHeaders)
        .send({
          name: 'Visa',
          currency: 'PEN',
          creditLimit: '5000.00',
          billingCloseDay: 15,
          paymentDueDay: 25,
        })
        .expect(409);
    });
  });

  describe('MF-026-01: purchases, operations and installments', () => {
    it('rejects POST /cards/:id/purchases when Idempotency-Key header is missing or exceeds 128 chars (400)', async () => {
      const validBody = {
        amount: '100.00',
        categoryId: CATEGORY_ID,
        description: 'Supermercado',
        installments: 3,
      };

      await request(app.getHttpServer())
        .post(`/api/v1/cards/${CARD_ID}/purchases`)
        .set(authHeaders)
        .send(validBody)
        .expect(400);

      await request(app.getHttpServer())
        .post(`/api/v1/cards/${CARD_ID}/purchases`)
        .set({ ...authHeaders, 'Idempotency-Key': 'a'.repeat(129) })
        .send(validBody)
        .expect(400);

      expect(coreTcpClientMock.send).not.toHaveBeenCalled();
    });

    it('rejects POST /cards/:id/purchases with invalid installments, date, numeric amount, or extra fields (400)', async () => {
      const headers = { ...authHeaders, 'Idempotency-Key': 'idem-purchase-1' };

      await request(app.getHttpServer())
        .post(`/api/v1/cards/${CARD_ID}/purchases`)
        .set(headers)
        .send({
          amount: '100.00',
          categoryId: CATEGORY_ID,
          description: 'Laptop',
          installments: '3',
        })
        .expect(400);

      await request(app.getHttpServer())
        .post(`/api/v1/cards/${CARD_ID}/purchases`)
        .set(headers)
        .send({
          amount: '100.00',
          categoryId: CATEGORY_ID,
          description: 'Laptop',
          installments: 61,
        })
        .expect(400);

      await request(app.getHttpServer())
        .post(`/api/v1/cards/${CARD_ID}/purchases`)
        .set(headers)
        .send({
          amount: '100.00',
          categoryId: CATEGORY_ID,
          description: 'Laptop',
          occurredOn: '2026-02-31',
        })
        .expect(400);

      await request(app.getHttpServer())
        .post(`/api/v1/cards/${CARD_ID}/purchases`)
        .set(headers)
        .send({
          amount: 100,
          categoryId: CATEGORY_ID,
          description: 'Laptop',
          extraField: true,
        })
        .expect(400);
    });

    it('forwards valid POST /cards/:id/purchases with required Idempotency-Key and returns 201', async () => {
      coreTcpClientMock.send.mockResolvedValueOnce({
        operation: { id: 'op-1' },
        installments: [],
        transaction: { id: 'tx-1' },
        card: { id: CARD_ID },
      });

      await request(app.getHttpServer())
        .post(`/api/v1/cards/${CARD_ID}/purchases`)
        .set({ ...authHeaders, 'Idempotency-Key': '  idem-purchase-ok  ' })
        .send({
          amount: '100.00',
          categoryId: CATEGORY_ID,
          description: '  Compra cuotas  ',
          installments: 3,
          occurredOn: '2026-11-25',
          notes: '  sin intereses  ',
        })
        .expect(201);

      expect(coreTcpClientMock.send).toHaveBeenCalledWith(
        CARDS_PATTERNS.RECORD_PURCHASE,
        {
          cardId: CARD_ID,
          amount: '100.00',
          categoryId: CATEGORY_ID,
          description: 'Compra cuotas',
          installments: 3,
          occurredOn: '2026-11-25',
          notes: 'sin intereses',
          idempotencyKey: 'idem-purchase-ok',
        },
        { requestId: 'req-1', userId: USER_ID },
      );
    });

    it('validates date ranges and forwards GET /cards/:id/operations and GET /cards/:id/installments', async () => {
      await request(app.getHttpServer())
        .get(`/api/v1/cards/${CARD_ID}/operations?fromDate=2026-12-01&toDate=2026-11-01`)
        .set(authHeaders)
        .expect(400);

      await request(app.getHttpServer())
        .get(`/api/v1/cards/${CARD_ID}/installments?fromDueDate=2027-02-01&toDueDate=2027-01-01`)
        .set(authHeaders)
        .expect(400);

      coreTcpClientMock.send.mockResolvedValueOnce({
        items: [],
        page: 1,
        limit: 10,
        total: 0,
        totalPages: 0,
      });
      await request(app.getHttpServer())
        .get(
          `/api/v1/cards/${CARD_ID}/operations?kind=PURCHASE&status=POSTED&fromDate=2026-11-01&toDate=2026-11-30&page=1&limit=10`,
        )
        .set(authHeaders)
        .expect(200);

      expect(coreTcpClientMock.send).toHaveBeenCalledWith(
        CARDS_PATTERNS.LIST_OPERATIONS,
        {
          cardId: CARD_ID,
          kind: 'PURCHASE',
          status: 'POSTED',
          fromDate: '2026-11-01',
          toDate: '2026-11-30',
          page: 1,
          limit: 10,
        },
        { requestId: 'req-1', userId: USER_ID },
      );

      coreTcpClientMock.send.mockResolvedValueOnce({
        items: [],
        page: 1,
        limit: 20,
        total: 0,
        totalPages: 0,
      });
      await request(app.getHttpServer())
        .get(
          `/api/v1/cards/${CARD_ID}/installments?status=SCHEDULED&fromDueDate=2026-12-01&toDueDate=2027-03-31`,
        )
        .set(authHeaders)
        .expect(200);

      expect(coreTcpClientMock.send).toHaveBeenCalledWith(
        CARDS_PATTERNS.LIST_INSTALLMENTS,
        {
          cardId: CARD_ID,
          status: 'SCHEDULED',
          fromDueDate: '2026-12-01',
          toDueDate: '2027-03-31',
        },
        { requestId: 'req-1', userId: USER_ID },
      );
    });
  });

  describe('MF-026-02: card payments', () => {
    const FUND_ID = '55555555-5555-4555-8555-555555555555';

    it('rejects POST /cards/:id/payments when Idempotency-Key header is missing or exceeds 128 chars (400)', async () => {
      const validBody = {
        fundId: FUND_ID,
        amount: '150.00',
      };

      await request(app.getHttpServer())
        .post(`/api/v1/cards/${CARD_ID}/payments`)
        .set(authHeaders)
        .send(validBody)
        .expect(400);

      await request(app.getHttpServer())
        .post(`/api/v1/cards/${CARD_ID}/payments`)
        .set({ ...authHeaders, 'Idempotency-Key': 'k'.repeat(129) })
        .send(validBody)
        .expect(400);

      expect(coreTcpClientMock.send).not.toHaveBeenCalled();
    });

    it('rejects POST /cards/:id/payments with non-UUID fundId, numeric amount, invalid date, or extra fields (400)', async () => {
      const headers = { ...authHeaders, 'Idempotency-Key': 'idem-payment-1' };

      await request(app.getHttpServer())
        .post(`/api/v1/cards/${CARD_ID}/payments`)
        .set(headers)
        .send({
          fundId: 'not-a-uuid',
          amount: '150.00',
        })
        .expect(400);

      await request(app.getHttpServer())
        .post(`/api/v1/cards/${CARD_ID}/payments`)
        .set(headers)
        .send({
          fundId: FUND_ID,
          amount: 150,
        })
        .expect(400);

      await request(app.getHttpServer())
        .post(`/api/v1/cards/${CARD_ID}/payments`)
        .set(headers)
        .send({
          fundId: FUND_ID,
          amount: '150.00',
          occurredOn: '2026-02-31',
        })
        .expect(400);

      await request(app.getHttpServer())
        .post(`/api/v1/cards/${CARD_ID}/payments`)
        .set(headers)
        .send({
          fundId: FUND_ID,
          amount: '150.00',
          extraField: 'unexpected',
        })
        .expect(400);

      expect(coreTcpClientMock.send).not.toHaveBeenCalled();
    });

    it('forwards valid POST /cards/:id/payments with required Idempotency-Key and returns 201', async () => {
      coreTcpClientMock.send.mockResolvedValueOnce({
        operation: { id: 'op-pay-1', kind: 'PAYMENT' },
        transaction: { id: 'tx-pay-1', type: 'CARD_PAYMENT' },
        card: { id: CARD_ID, currentDebt: '150.00' },
        fundBalanceAfter: '850.00',
      });

      await request(app.getHttpServer())
        .post(`/api/v1/cards/${CARD_ID}/payments`)
        .set({ ...authHeaders, 'Idempotency-Key': '  idem-payment-ok  ' })
        .send({
          fundId: FUND_ID,
          amount: '150.00',
          occurredOn: '2026-11-26',
          description: '  Pago tarjeta  ',
          notes: '  abono mensual  ',
        })
        .expect(201);

      expect(coreTcpClientMock.send).toHaveBeenCalledWith(
        CARDS_PATTERNS.RECORD_PAYMENT,
        {
          cardId: CARD_ID,
          fundId: FUND_ID,
          amount: '150.00',
          occurredOn: '2026-11-26',
          description: 'Pago tarjeta',
          notes: 'abono mensual',
          idempotencyKey: 'idem-payment-ok',
        },
        { requestId: 'req-1', userId: USER_ID },
      );
    });
  });
});
