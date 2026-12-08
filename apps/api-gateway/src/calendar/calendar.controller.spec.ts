import { CALENDAR_PATTERNS } from '@app/shared';
import { BadRequestException, INestApplication, ValidationPipe } from '@nestjs/common';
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
import { CalendarController } from './calendar.controller';

const USER_ID = '11111111-1111-4111-8111-111111111111';

describe('CalendarController (HTTP)', () => {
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

  const httpServer = (): Parameters<typeof request>[0] =>
    app.getHttpServer() as Parameters<typeof request>[0];

  beforeAll(async () => {
    coreTcpClientMock = {
      buildRequestContext: jest.fn().mockReturnValue({ requestId: 'req-cal-1', userId: USER_ID }),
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
      controllers: [CalendarController],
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

  it('GET /api/v1/calendar forwards optional month with authenticated JWT userId', async () => {
    const expected = {
      month: '2026-03',
      fromDate: '2026-03-01',
      toDate: '2026-03-31',
      todayLima: '2026-03-15',
      summary: { byCurrency: [] },
      days: [],
    };
    coreTcpClientMock.send.mockResolvedValue(expected);

    const response = await request(httpServer())
      .get('/api/v1/calendar?month=2026-03')
      .set(authHeaders)
      .expect(200);

    expect(response.body).toEqual(expected);
    expect(coreTcpClientMock.send).toHaveBeenCalledWith(
      CALENDAR_PATTERNS.GET_MONTH,
      { month: '2026-03' },
      { requestId: 'req-cal-1', userId: USER_ID },
    );
  });

  it('GET /api/v1/calendar allows omitting month and forwards empty payload with authenticated userId', async () => {
    const expected = {
      month: '2026-03',
      fromDate: '2026-03-01',
      toDate: '2026-03-31',
      todayLima: '2026-03-15',
      summary: { byCurrency: [] },
      days: [],
    };
    coreTcpClientMock.send.mockResolvedValue(expected);

    const response = await request(httpServer())
      .get('/api/v1/calendar')
      .set(authHeaders)
      .expect(200);

    expect(response.body).toEqual(expected);
    expect(coreTcpClientMock.send).toHaveBeenCalledWith(
      CALENDAR_PATTERNS.GET_MONTH,
      {},
      { requestId: 'req-cal-1', userId: USER_ID },
    );
  });

  it('GET /api/v1/calendar trims month whitespace before forwarding', async () => {
    coreTcpClientMock.send.mockResolvedValue({
      month: '2026-03',
      fromDate: '2026-03-01',
      toDate: '2026-03-31',
      todayLima: '2026-03-15',
      summary: { byCurrency: [] },
      days: [],
    });

    await request(httpServer())
      .get('/api/v1/calendar?month=%202026-03%20')
      .set(authHeaders)
      .expect(200);

    expect(coreTcpClientMock.send).toHaveBeenCalledWith(
      CALENDAR_PATTERNS.GET_MONTH,
      { month: '2026-03' },
      { requestId: 'req-cal-1', userId: USER_ID },
    );
  });

  it('GET /api/v1/calendar rejects invalid month formats (2026-00, 2026-13, 2026-3, abc) with 400', async () => {
    for (const invalid of ['2026-00', '2026-13', '2026-3', 'abc']) {
      await request(httpServer())
        .get(`/api/v1/calendar?month=${invalid}`)
        .set(authHeaders)
        .expect(400);
    }
    expect(coreTcpClientMock.send).not.toHaveBeenCalled();
  });

  it('GET /api/v1/calendar rejects unknown query parameters (e.g. userId, extra) with 400', async () => {
    await request(httpServer())
      .get('/api/v1/calendar?month=2026-03&userId=22222222-2222-4222-8222-222222222222')
      .set(authHeaders)
      .expect(400);

    await request(httpServer()).get('/api/v1/calendar?extra=1').set(authHeaders).expect(400);

    expect(coreTcpClientMock.send).not.toHaveBeenCalled();
  });

  it('GET /api/v1/calendar rejects unauthenticated requests with 401', async () => {
    authCookiesServiceMock.getAccessTokenFromRequest.mockReturnValue(undefined);

    await request(httpServer()).get('/api/v1/calendar?month=2026-03').expect(401);
    expect(coreTcpClientMock.send).not.toHaveBeenCalled();
  });

  it('GET /api/v1/calendar maps core RPC errors through AllExceptionsFilter', async () => {
    coreTcpClientMock.send.mockRejectedValue(
      new BadRequestException('month must be in YYYY-MM format'),
    );

    const response = await request(httpServer())
      .get('/api/v1/calendar?month=2026-03')
      .set(authHeaders)
      .expect(400);

    expect(response.body).toMatchObject({
      statusCode: 400,
      message: 'month must be in YYYY-MM format',
    });
  });
});
