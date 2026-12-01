import { BUDGETS_PATTERNS } from '@app/shared';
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
import { BudgetsController } from './budgets.controller';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const CATEGORY_ID = '33333333-3333-4333-8333-333333333333';
const BUDGET_ID = '66666666-6666-4666-8666-666666666666';

describe('BudgetsController (HTTP)', () => {
  let app: INestApplication;
  let coreTcpClientMock: {
    buildRequestContext: jest.Mock;
    send: jest.Mock;
  };
  let authJwtServiceMock: {
    verifyAccessToken: jest.Mock;
  };
  let authCookiesServiceMock: {
    getAccessTokenFromRequest: jest.Mock;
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

    authCookiesServiceMock = {
      getAccessTokenFromRequest: jest.fn().mockReturnValue('valid-token'),
    };

    const moduleFixture: TestingModule = await Test.createTestingModule({
      controllers: [BudgetsController],
      providers: [
        { provide: CoreTcpClientService, useValue: coreTcpClientMock },
        { provide: AuthJwtService, useValue: authJwtServiceMock },
        { provide: AuthCookiesService, useValue: authCookiesServiceMock },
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
    authCookiesServiceMock.getAccessTokenFromRequest.mockReturnValue('valid-token');
  });

  const authHeaders = {
    Cookie: 'mf_access_token=valid-token',
    Origin: 'http://localhost:3000',
  };

  it('GET /api/v1/budgets forwards optional yearMonth and currency with authenticated userId', async () => {
    const expected = { yearMonth: '2026-03', budgets: [], totalsByCurrency: [] };
    coreTcpClientMock.send.mockResolvedValue(expected);

    const response = await request(app.getHttpServer() as Parameters<typeof request>[0])
      .get('/api/v1/budgets?yearMonth=2026-03&currency=PEN')
      .set(authHeaders)
      .expect(200);

    expect(response.body).toEqual(expected);
    expect(coreTcpClientMock.send).toHaveBeenCalledWith(
      BUDGETS_PATTERNS.LIST,
      { yearMonth: '2026-03', currency: 'PEN' },
      { requestId: 'req-1', userId: USER_ID },
    );
  });

  it('POST /api/v1/budgets returns 201 and forwards validated payload using JWT userId', async () => {
    const expected = {
      budget: {
        id: BUDGET_ID,
        categoryId: CATEGORY_ID,
        currency: 'PEN',
        yearMonth: '2026-03',
        amount: '500.00',
        alertThresholdPercent: 85,
      },
    };
    coreTcpClientMock.send.mockResolvedValue(expected);

    const response = await request(app.getHttpServer() as Parameters<typeof request>[0])
      .post('/api/v1/budgets')
      .set(authHeaders)
      .send({
        categoryId: CATEGORY_ID,
        currency: 'PEN',
        yearMonth: '2026-03',
        amount: ' 500.00 ',
        alertThresholdPercent: 85,
      })
      .expect(201);

    expect(response.body).toEqual(expected);
    expect(coreTcpClientMock.send).toHaveBeenCalledWith(
      BUDGETS_PATTERNS.CREATE,
      {
        categoryId: CATEGORY_ID,
        currency: 'PEN',
        yearMonth: '2026-03',
        amount: '500.00',
        alertThresholdPercent: 85,
      },
      { requestId: 'req-1', userId: USER_ID },
    );
  });

  it('POST /api/v1/budgets/copy-from-previous returns 200 and forwards optional targetYearMonth', async () => {
    const expected = {
      sourceYearMonth: '2026-02',
      targetYearMonth: '2026-03',
      createdCount: 1,
      skippedExistingCount: 0,
      skippedInactiveCategoryCount: 0,
      createdBudgets: [],
    };
    coreTcpClientMock.send.mockResolvedValue(expected);

    const server = app.getHttpServer() as Parameters<typeof request>[0];

    const resWithBody = await request(server)
      .post('/api/v1/budgets/copy-from-previous')
      .set(authHeaders)
      .send({ targetYearMonth: '2026-03' })
      .expect(200);

    expect(resWithBody.body).toEqual(expected);
    expect(coreTcpClientMock.send).toHaveBeenCalledWith(
      BUDGETS_PATTERNS.COPY_FROM_PREVIOUS,
      { targetYearMonth: '2026-03' },
      { requestId: 'req-1', userId: USER_ID },
    );

    coreTcpClientMock.send.mockClear();

    await request(server).post('/api/v1/budgets/copy-from-previous').set(authHeaders).expect(200);

    expect(coreTcpClientMock.send).toHaveBeenCalledWith(
      BUDGETS_PATTERNS.COPY_FROM_PREVIOUS,
      {},
      { requestId: 'req-1', userId: USER_ID },
    );
  });

  it('PATCH /api/v1/budgets/:id returns 200 and rejects empty body {} with 400 without calling TCP', async () => {
    const server = app.getHttpServer() as Parameters<typeof request>[0];

    await request(server)
      .patch(`/api/v1/budgets/${BUDGET_ID}`)
      .set(authHeaders)
      .send({})
      .expect(400);

    expect(coreTcpClientMock.send).not.toHaveBeenCalled();

    const expected = { budget: { id: BUDGET_ID, amount: '750.00', alertThresholdPercent: 90 } };
    coreTcpClientMock.send.mockResolvedValue(expected);

    const res = await request(server)
      .patch(`/api/v1/budgets/${BUDGET_ID}`)
      .set(authHeaders)
      .send({ amount: '750.00', alertThresholdPercent: 90 })
      .expect(200);

    expect(res.body).toEqual(expected);
    expect(coreTcpClientMock.send).toHaveBeenCalledWith(
      BUDGETS_PATTERNS.UPDATE,
      { id: BUDGET_ID, amount: '750.00', alertThresholdPercent: 90 },
      { requestId: 'req-1', userId: USER_ID },
    );
  });

  it('DELETE /api/v1/budgets/:id returns 200 with { deleted: true, id }', async () => {
    const expected = { deleted: true, id: BUDGET_ID };
    coreTcpClientMock.send.mockResolvedValue(expected);

    const res = await request(app.getHttpServer() as Parameters<typeof request>[0])
      .delete(`/api/v1/budgets/${BUDGET_ID}`)
      .set(authHeaders)
      .expect(200);

    expect(res.body).toEqual(expected);
    expect(coreTcpClientMock.send).toHaveBeenCalledWith(
      BUDGETS_PATTERNS.DELETE,
      { id: BUDGET_ID },
      { requestId: 'req-1', userId: USER_ID },
    );
  });

  it('rejects invalid yearMonth, currency, amount, alertThresholdPercent, UUID, and non-whitelisted fields (including userId) with 400', async () => {
    const server = app.getHttpServer() as Parameters<typeof request>[0];

    await request(server).get('/api/v1/budgets?yearMonth=2026-13').set(authHeaders).expect(400);
    await request(server).get('/api/v1/budgets?currency=EUR').set(authHeaders).expect(400);

    await request(server)
      .post('/api/v1/budgets')
      .set(authHeaders)
      .send({
        categoryId: CATEGORY_ID,
        currency: 'PEN',
        yearMonth: '2026-03',
        amount: '0.00',
      })
      .expect(400);

    await request(server)
      .post('/api/v1/budgets')
      .set(authHeaders)
      .send({
        categoryId: CATEGORY_ID,
        currency: 'PEN',
        yearMonth: '2026-03',
        amount: '100.123',
      })
      .expect(400);

    await request(server)
      .post('/api/v1/budgets')
      .set(authHeaders)
      .send({
        categoryId: CATEGORY_ID,
        currency: 'PEN',
        yearMonth: '2026-03',
        amount: '100.00',
        alertThresholdPercent: '80',
      })
      .expect(400);

    await request(server)
      .post('/api/v1/budgets')
      .set(authHeaders)
      .send({
        categoryId: CATEGORY_ID,
        currency: 'PEN',
        yearMonth: '2026-03',
        amount: '100.00',
        alertThresholdPercent: 101,
      })
      .expect(400);

    await request(server)
      .post('/api/v1/budgets')
      .set(authHeaders)
      .send({
        categoryId: CATEGORY_ID,
        currency: 'PEN',
        yearMonth: '2026-03',
        amount: '100.00',
        userId: USER_ID,
      })
      .expect(400);

    await request(server).delete('/api/v1/budgets/not-a-uuid').set(authHeaders).expect(400);

    expect(coreTcpClientMock.send).not.toHaveBeenCalled();
  });

  it('rejects unauthenticated requests with 401 and invalid CSRF Origin on mutations with 403', async () => {
    const server = app.getHttpServer() as Parameters<typeof request>[0];

    authCookiesServiceMock.getAccessTokenFromRequest.mockReturnValueOnce(null);
    await request(server).get('/api/v1/budgets').expect(401);

    await request(server)
      .post('/api/v1/budgets')
      .set({ Cookie: 'mf_access_token=valid-token', Origin: 'https://evil.example.com' })
      .send({
        categoryId: CATEGORY_ID,
        currency: 'PEN',
        yearMonth: '2026-03',
        amount: '100.00',
      })
      .expect(403);
  });

  it('propagates Core RpcException statuses (404 Not Found, 409 Conflict) via AllExceptionsFilter', async () => {
    const server = app.getHttpServer() as Parameters<typeof request>[0];

    coreTcpClientMock.send.mockRejectedValueOnce(new NotFoundException('Budget not found'));
    await request(server).delete(`/api/v1/budgets/${BUDGET_ID}`).set(authHeaders).expect(404);

    coreTcpClientMock.send.mockRejectedValueOnce(
      new ConflictException('A budget already exists for this category, currency, and yearMonth'),
    );
    await request(server)
      .post('/api/v1/budgets')
      .set(authHeaders)
      .send({
        categoryId: CATEGORY_ID,
        currency: 'PEN',
        yearMonth: '2026-03',
        amount: '500.00',
      })
      .expect(409);
  });
});
