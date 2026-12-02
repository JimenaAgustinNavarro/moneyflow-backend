import { GOALS_PATTERNS } from '@app/shared';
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
import { GoalsController } from './goals.controller';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const FUND_ID = '44444444-4444-4444-8444-444444444444';
const GOAL_ID = '77777777-7777-4777-8777-777777777777';

interface ErrorBody {
  statusCode: number;
  message: string | string[];
  error?: string;
}

describe('GoalsController (HTTP)', () => {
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
      controllers: [GoalsController],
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

  const sampleGoal = {
    id: GOAL_ID,
    fundId: FUND_ID,
    fundName: 'Fondo Emergencia',
    fundType: 'SAVINGS',
    fundColor: '#0EA5E9',
    fundIcon: 'piggy-bank',
    fundIsArchived: false,
    currency: 'PEN',
    name: 'Meta Emergencia',
    targetAmount: '6000.00',
    currentAmount: '1500.00',
    remainingAmount: '4500.00',
    exceededAmount: '0.00',
    progressPercent: '25.00',
    targetDate: '2026-12-31',
    monthlySuggestedAmount: '450.00',
    isOverdue: false,
    notes: 'Prioridad alta',
    status: 'ACTIVE',
    completedAt: null,
    archivedAt: null,
    createdAt: '2026-03-01T10:00:00.000Z',
    updatedAt: '2026-03-01T10:00:00.000Z',
  };

  it('GET /api/v1/goals forwards optional status and currency with authenticated userId', async () => {
    const expected = { goals: [sampleGoal], totalsByCurrency: [] };
    coreTcpClientMock.send.mockResolvedValue(expected);

    const response = await request(app.getHttpServer() as Parameters<typeof request>[0])
      .get('/api/v1/goals?status=ACTIVE&currency=PEN')
      .set(authHeaders)
      .expect(200);

    expect(response.body).toEqual(expected);
    expect(coreTcpClientMock.send).toHaveBeenCalledWith(
      GOALS_PATTERNS.LIST,
      { status: 'ACTIVE', currency: 'PEN' },
      { requestId: 'req-1', userId: USER_ID },
    );
  });

  it('GET /api/v1/goals/:id returns 200 and rejects invalid UUID with 400', async () => {
    const expected = { goal: sampleGoal };
    coreTcpClientMock.send.mockResolvedValue(expected);

    const okResponse = await request(app.getHttpServer() as Parameters<typeof request>[0])
      .get(`/api/v1/goals/${GOAL_ID}`)
      .set(authHeaders)
      .expect(200);

    expect(okResponse.body).toEqual(expected);
    expect(coreTcpClientMock.send).toHaveBeenCalledWith(
      GOALS_PATTERNS.GET_BY_ID,
      { id: GOAL_ID },
      { requestId: 'req-1', userId: USER_ID },
    );

    coreTcpClientMock.send.mockReset();

    await request(app.getHttpServer() as Parameters<typeof request>[0])
      .get('/api/v1/goals/not-a-uuid')
      .set(authHeaders)
      .expect(400);

    expect(coreTcpClientMock.send).not.toHaveBeenCalled();
  });

  it('POST /api/v1/goals returns 201 and forwards trimmed validated payload using JWT userId', async () => {
    const expected = { goal: sampleGoal };
    coreTcpClientMock.send.mockResolvedValue(expected);

    const response = await request(app.getHttpServer() as Parameters<typeof request>[0])
      .post('/api/v1/goals')
      .set(authHeaders)
      .send({
        fundId: FUND_ID,
        name: '  Meta Emergencia  ',
        targetAmount: ' 6000.00 ',
        targetDate: '2026-12-31',
        notes: '  Prioridad alta  ',
      })
      .expect(201);

    expect(response.body).toEqual(expected);
    expect(coreTcpClientMock.send).toHaveBeenCalledWith(
      GOALS_PATTERNS.CREATE,
      {
        fundId: FUND_ID,
        name: 'Meta Emergencia',
        targetAmount: '6000.00',
        targetDate: '2026-12-31',
        notes: 'Prioridad alta',
      },
      { requestId: 'req-1', userId: USER_ID },
    );
  });

  it('POST /api/v1/goals rejects invalid targetDate, invalid targetAmount, invalid name, notes > 500, and userId injection with 400 without TCP', async () => {
    const server = app.getHttpServer() as Parameters<typeof request>[0];

    await request(server)
      .post('/api/v1/goals')
      .set(authHeaders)
      .send({
        fundId: FUND_ID,
        name: 'Meta',
        targetAmount: '500.00',
        targetDate: '2026-02-30',
      })
      .expect(400);

    await request(server)
      .post('/api/v1/goals')
      .set(authHeaders)
      .send({
        fundId: FUND_ID,
        name: 'Meta',
        targetAmount: '0.00',
      })
      .expect(400);

    await request(server)
      .post('/api/v1/goals')
      .set(authHeaders)
      .send({
        fundId: FUND_ID,
        name: 'Meta',
        targetAmount: '10.123',
      })
      .expect(400);

    await request(server)
      .post('/api/v1/goals')
      .set(authHeaders)
      .send({
        fundId: FUND_ID,
        name: '   ',
        targetAmount: '100.00',
      })
      .expect(400);

    await request(server)
      .post('/api/v1/goals')
      .set(authHeaders)
      .send({
        fundId: FUND_ID,
        name: 'Meta',
        targetAmount: '100.00',
        notes: 'a'.repeat(501),
      })
      .expect(400);

    const injectedRes = await request(server)
      .post('/api/v1/goals')
      .set(authHeaders)
      .send({
        fundId: FUND_ID,
        name: 'Meta',
        targetAmount: '100.00',
        userId: '99999999-9999-4999-8999-999999999999',
      })
      .expect(400);

    const body = injectedRes.body as ErrorBody;
    expect(body.statusCode).toBe(400);
    expect(coreTcpClientMock.send).not.toHaveBeenCalled();
  });

  it('PATCH /api/v1/goals/:id accepts { targetDate: null, notes: null } and forwards explicit nulls to TCP', async () => {
    const updatedGoal = { ...sampleGoal, targetDate: null, notes: null };
    coreTcpClientMock.send.mockResolvedValue({ goal: updatedGoal });

    const response = await request(app.getHttpServer() as Parameters<typeof request>[0])
      .patch(`/api/v1/goals/${GOAL_ID}`)
      .set(authHeaders)
      .send({ targetDate: null, notes: null })
      .expect(200);

    expect(response.body).toEqual({ goal: updatedGoal });
    expect(coreTcpClientMock.send).toHaveBeenCalledWith(
      GOALS_PATTERNS.UPDATE,
      { id: GOAL_ID, targetDate: null, notes: null },
      { requestId: 'req-1', userId: USER_ID },
    );
  });

  it('PATCH /api/v1/goals/:id rejects empty body {} and null on non-nullable fields with 400 without calling TCP', async () => {
    const server = app.getHttpServer() as Parameters<typeof request>[0];

    const emptyRes = await request(server)
      .patch(`/api/v1/goals/${GOAL_ID}`)
      .set(authHeaders)
      .send({})
      .expect(400);

    expect((emptyRes.body as ErrorBody).message).toBe(
      'At least one field must be provided to update a savings goal',
    );

    await request(server)
      .patch(`/api/v1/goals/${GOAL_ID}`)
      .set(authHeaders)
      .send({ name: null })
      .expect(400);

    await request(server)
      .patch(`/api/v1/goals/${GOAL_ID}`)
      .set(authHeaders)
      .send({ targetAmount: null })
      .expect(400);

    await request(server)
      .patch(`/api/v1/goals/${GOAL_ID}`)
      .set(authHeaders)
      .send({ status: null })
      .expect(400);

    expect(coreTcpClientMock.send).not.toHaveBeenCalled();
  });

  it('DELETE /api/v1/goals/:id returns 404 Not Found because deletion is not exposed', async () => {
    await request(app.getHttpServer() as Parameters<typeof request>[0])
      .delete(`/api/v1/goals/${GOAL_ID}`)
      .set(authHeaders)
      .expect(404);

    expect(coreTcpClientMock.send).not.toHaveBeenCalled();
  });

  it('propagates 404 NotFoundException and 409 ConflictException from Core TCP service', async () => {
    const server = app.getHttpServer() as Parameters<typeof request>[0];

    coreTcpClientMock.send.mockRejectedValueOnce(new NotFoundException('Savings goal not found'));
    const notFoundRes = await request(server)
      .get(`/api/v1/goals/${GOAL_ID}`)
      .set(authHeaders)
      .expect(404);
    expect((notFoundRes.body as ErrorBody).message).toBe('Savings goal not found');

    coreTcpClientMock.send.mockRejectedValueOnce(
      new ConflictException('Fund already has an active savings goal'),
    );
    const conflictRes = await request(server)
      .post('/api/v1/goals')
      .set(authHeaders)
      .send({
        fundId: FUND_ID,
        name: 'Meta Duplicada',
        targetAmount: '1000.00',
      })
      .expect(409);
    expect((conflictRes.body as ErrorBody).message).toBe('Fund already has an active savings goal');
  });

  it('rejects unauthenticated requests with 401 and invalid Origin on mutations with 403', async () => {
    const server = app.getHttpServer() as Parameters<typeof request>[0];

    authCookiesServiceMock.getAccessTokenFromRequest.mockReturnValueOnce(null);
    await request(server).get('/api/v1/goals').expect(401);

    await request(server)
      .post('/api/v1/goals')
      .set({
        Cookie: 'mf_access_token=valid-token',
        Origin: 'https://evil.example.com',
      })
      .send({
        fundId: FUND_ID,
        name: 'Meta',
        targetAmount: '100.00',
      })
      .expect(403);

    expect(coreTcpClientMock.send).not.toHaveBeenCalled();
  });
});
