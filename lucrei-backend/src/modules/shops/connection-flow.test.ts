import Fastify, { type FastifyInstance } from 'fastify';
import jwt from '@fastify/jwt';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// Teste de ponta a ponta (com banco e marketplace simulados) do fluxo de
// conexão de loja: state de uso único, fluxo antigo ainda vinculando direto,
// e o fluxo novo (finalize) só vinculando pra conta que iniciou a conexão.

type PendingRow = {
  id: string;
  codeHash: string;
  userId: string;
  marketplace: string;
  payload: unknown;
  expiresAt: Date;
  usedAt: Date | null;
};

const { prismaMock, db } = vi.hoisted(() => {
  const db = { usedJtis: new Set<string>(), pending: [] as PendingRow[] };
  const prismaMock = {
    oAuthStateUse: {
      createMany: vi.fn(async ({ data }: { data: { jti: string }[] }) => {
        if (db.usedJtis.has(data[0].jti)) return { count: 0 };
        db.usedJtis.add(data[0].jti);
        return { count: 1 };
      }),
      deleteMany: vi.fn(async () => ({ count: 0 })),
    },
    pendingShopConnection: {
      create: vi.fn(async ({ data }: { data: Omit<PendingRow, 'id' | 'usedAt'> }) => {
        const row = { ...data, id: `p${db.pending.length + 1}`, usedAt: null };
        db.pending.push(row);
        return row;
      }),
      findUnique: vi.fn(async ({ where }: { where: { codeHash: string } }) => {
        return db.pending.find((r) => r.codeHash === where.codeHash) ?? null;
      }),
      updateMany: vi.fn(async ({ where, data }: { where: { id: string; usedAt: null }; data: { usedAt: Date } }) => {
        const row = db.pending.find((r) => r.id === where.id && r.usedAt === null);
        if (!row) return { count: 0 };
        row.usedAt = data.usedAt;
        return { count: 1 };
      }),
      deleteMany: vi.fn(async () => ({ count: 0 })),
    },
    user: { findUnique: vi.fn(), update: vi.fn() },
    shop: { findUnique: vi.fn(), upsert: vi.fn(), update: vi.fn(), count: vi.fn() },
    subscription: { updateMany: vi.fn() },
    mercadoLivreOAuthToken: { upsert: vi.fn() },
    shopeeOAuthToken: { upsert: vi.fn() },
    tiktokShopOAuthToken: { upsert: vi.fn() },
  };
  return { prismaMock, db };
});

vi.mock('../../lib/prisma', () => ({ prisma: prismaMock }));
vi.mock('../../lib/crypto', () => ({ encrypt: (v: string) => `enc(${v})`, decrypt: (v: string) => v }));
vi.mock('../../lib/email', () => ({ sendShopReconnectAttemptEmail: vi.fn() }));
vi.mock('../../lib/mercadolivre-token', () => ({ getValidAccessToken: vi.fn() }));
vi.mock('../../lib/recent-order-events', () => ({
  trackRecentOrderEvent: vi.fn(),
  trackRecentMercadoLivreOrderEvent: vi.fn(),
}));
vi.mock('../../lib/sync-access', () => ({ isSyncBlockedCached: vi.fn() }));
vi.mock('../../mercadolivre-client', () => ({
  getAuthorizationUrl: (state: string) => `https://auth.mercadolivre.com.br/authorization?state=${encodeURIComponent(state)}`,
  exchangeCodeForToken: vi.fn(async () => ({ access_token: 'ml-access', refresh_token: 'ml-refresh', expires_in: 21600 })),
  getUser: vi.fn(async () => ({ id: 555, nickname: 'LOJA_DO_VENDEDOR' })),
  getOrder: vi.fn(),
}));
vi.mock('../../shopee-client', () => ({
  getAuthorizationUrl: vi.fn(),
  exchangeCodeForToken: vi.fn(),
  getShopInfo: vi.fn(),
}));
vi.mock('../../tiktokshop-client', () => ({ toExpiryDate: () => new Date() }));
vi.mock('../sync/mercadolivre-service', () => ({
  runShopSync: vi.fn(async () => undefined),
  syncOneMercadoLivreOrder: vi.fn(),
  ML_CANCELLED_STATUSES: new Set(),
}));
vi.mock('../sync/service', () => ({
  runShopSync: vi.fn(async () => undefined),
  syncOneOrder: vi.fn(),
  isEligibleShopeeStatus: vi.fn(),
  SHOPEE_CANCELLED_STATUSES: new Set(),
}));
vi.mock('../sync/tiktokshop-service', () => ({ runShopSync: vi.fn(async () => undefined) }));

import { mercadolivreRoutes } from '../mercadolivre/routes';
import { runShopSync as runMercadoLivreShopSync } from '../sync/mercadolivre-service';
import { shopRoutes } from './routes';

const WEB_RETURN = 'https://app.lucreiapp.com/mercadolivre-connected';
let app: FastifyInstance;

beforeAll(async () => {
  app = Fastify();
  await app.register(jwt, { secret: 'test-secret' });
  // app.authenticate de verdade fica em index.ts - aqui basta saber "quem
  // está logado".
  app.decorate('authenticate', async (request) => {
    request.user = { sub: String(request.headers['x-test-user']) };
  });
  await app.register(shopRoutes);
  await app.register(mercadolivreRoutes);
  await app.ready();
});

afterAll(async () => {
  await app.close();
});

beforeEach(() => {
  vi.clearAllMocks();
  db.usedJtis.clear();
  db.pending.length = 0;
  prismaMock.user.findUnique.mockResolvedValue({ id: 'x', plan: null, subscriptionStatus: 'active', trialEndsAt: null });
  prismaMock.shop.findUnique.mockResolvedValue(null);
  prismaMock.shop.upsert.mockImplementation(async ({ create }: { create: { userId: string } }) => ({
    id: 'shop-1',
    userId: create.userId,
  }));
});

async function startConnection(userId: string, flow?: 'finalize') {
  const res = await app.inject({
    method: 'GET',
    url: `/mercadolivre/authorize-url?returnUrl=${encodeURIComponent(WEB_RETURN)}${flow ? `&flow=${flow}` : ''}`,
    headers: { 'x-test-user': userId },
  });
  expect(res.statusCode).toBe(200);
  return new URL(res.json().url).searchParams.get('state')!;
}

function callback(state: string) {
  return app.inject({ method: 'GET', url: `/mercadolivre/callback?code=ml-code&state=${encodeURIComponent(state)}` });
}

function finalize(userId: string, code: string) {
  return app.inject({
    method: 'POST',
    url: '/shops/connections/finalize',
    headers: { 'x-test-user': userId, 'content-type': 'application/json' },
    payload: JSON.stringify({ code }),
  });
}

describe('old-style flow (apps without flow=finalize)', () => {
  it('still links the shop straight from the callback', async () => {
    const state = await startConnection('old-app-user');
    const res = await callback(state);

    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe(`${WEB_RETURN}?status=success`);
    expect(prismaMock.shop.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ where: { mercadoLivreShopId: '555' }, create: expect.objectContaining({ userId: 'old-app-user' }) })
    );
    expect(prismaMock.mercadoLivreOAuthToken.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ create: expect.objectContaining({ shopId: 'shop-1', accessToken: 'enc(ml-access)' }) })
    );
    expect(runMercadoLivreShopSync).toHaveBeenCalledWith('shop-1');
    expect(prismaMock.pendingShopConnection.create).not.toHaveBeenCalled();
  });

  it('refuses the same state a second time', async () => {
    const state = await startConnection('old-app-user');
    await callback(state);
    prismaMock.shop.upsert.mockClear();

    const res = await callback(state);

    expect(res.headers.location).toBe('lucreimobile://mercadolivre-connected?status=error&reason=invalid_state');
    expect(prismaMock.shop.upsert).not.toHaveBeenCalled();
  });

  it('keeps the shop_taken protection', async () => {
    prismaMock.shop.findUnique.mockResolvedValue({ id: 'shop-1', userId: 'someone-else', status: 'active', shopName: 'X' });
    const res = await callback(await startConnection('old-app-user'));

    expect(res.headers.location).toBe(`${WEB_RETURN}?status=error&reason=shop_taken`);
    expect(prismaMock.shop.upsert).not.toHaveBeenCalled();
  });
});

describe('finalize flow', () => {
  async function pendingCodeFor(startedBy: string) {
    const res = await callback(await startConnection(startedBy, 'finalize'));
    expect(res.statusCode).toBe(302);
    const location = new URL(res.headers.location as string);
    expect(`${location.origin}${location.pathname}`).toBe(WEB_RETURN);
    expect(location.searchParams.get('status')).toBe('pending');
    // Nenhum token do marketplace na URL de volta.
    expect(res.headers.location).not.toContain('ml-access');
    return location.searchParams.get('code')!;
  }

  it('does not link in the callback, only after finalize by the same account', async () => {
    const code = await pendingCodeFor('seller');
    expect(prismaMock.shop.upsert).not.toHaveBeenCalled();

    const res = await finalize('seller', code);

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'success', marketplace: 'mercado_livre', shopId: 'shop-1' });
    expect(prismaMock.shop.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ create: expect.objectContaining({ userId: 'seller', mercadoLivreShopId: '555' }) })
    );
    expect(runMercadoLivreShopSync).toHaveBeenCalledWith('shop-1');
  });

  it('refuses when the link was started by another account (the CSRF case)', async () => {
    const code = await pendingCodeFor('attacker');

    const res = await finalize('seller', code);

    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({ message: 'Essa conexão foi iniciada por outra conta.', code: 'wrong_account' });
    expect(prismaMock.shop.upsert).not.toHaveBeenCalled();

    // O código fica queimado: nem quem iniciou consegue usar depois.
    const retry = await finalize('attacker', code);
    expect(retry.statusCode).toBe(410);
    expect(prismaMock.shop.upsert).not.toHaveBeenCalled();
  });

  it('refuses reusing a code', async () => {
    const code = await pendingCodeFor('seller');
    expect((await finalize('seller', code)).statusCode).toBe(200);
    prismaMock.shop.upsert.mockClear();

    const res = await finalize('seller', code);

    expect(res.statusCode).toBe(410);
    expect(res.json()).toEqual({ message: 'Esse link de conexão expirou, tente conectar de novo.', code: 'connection_expired' });
    expect(prismaMock.shop.upsert).not.toHaveBeenCalled();
  });

  it('refuses an expired code', async () => {
    const code = await pendingCodeFor('seller');
    db.pending[0].expiresAt = new Date(Date.now() - 1000);

    const res = await finalize('seller', code);

    expect(res.statusCode).toBe(410);
    expect(res.json().code).toBe('connection_expired');
    expect(prismaMock.shop.upsert).not.toHaveBeenCalled();
  });

  it('keeps the shop_taken protection at finalize', async () => {
    const code = await pendingCodeFor('seller');
    prismaMock.shop.findUnique.mockResolvedValue({ id: 'shop-1', userId: 'someone-else', status: 'active', shopName: 'X' });

    const res = await finalize('seller', code);

    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe('shop_taken');
    expect(prismaMock.shop.upsert).not.toHaveBeenCalled();
  });
});
