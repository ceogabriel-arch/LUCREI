import Fastify, { type FastifyInstance } from 'fastify';
import jwt from '@fastify/jwt';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const { prismaMock } = vi.hoisted(() => ({
  prismaMock: {
    oAuthStateUse: { createMany: vi.fn(), deleteMany: vi.fn() },
    pendingShopConnection: { create: vi.fn(), findUnique: vi.fn(), updateMany: vi.fn(), deleteMany: vi.fn() },
  },
}));

vi.mock('./prisma', () => ({ prisma: prismaMock }));

import {
  claimPendingConnection,
  consumeOAuthState,
  createPendingConnection,
  OAUTH_STATE_TTL_SECONDS,
  signOAuthState,
  withQuery,
} from './marketplace-connection';

const DEFAULT_RETURN = 'lucreimobile://shopee-connected';
let app: FastifyInstance;

// Simula a tabela OAuthStateUse: jti repetido = count 0 (skipDuplicates).
const usedJtis = new Set<string>();

beforeAll(async () => {
  app = Fastify();
  await app.register(jwt, { secret: 'test-secret' });
  await app.ready();
});

afterAll(async () => {
  await app.close();
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.useRealTimers();
  usedJtis.clear();
  prismaMock.oAuthStateUse.createMany.mockImplementation(async ({ data }: { data: { jti: string }[] }) => {
    const jti = data[0].jti;
    if (usedJtis.has(jti)) return { count: 0 };
    usedJtis.add(jti);
    return { count: 1 };
  });
  prismaMock.oAuthStateUse.deleteMany.mockResolvedValue({ count: 0 });
  prismaMock.pendingShopConnection.deleteMany.mockResolvedValue({ count: 0 });
});

function sign(finalize = false, marketplace: 'shopee' | 'mercado_livre' = 'shopee') {
  return signOAuthState(app.jwt, { userId: 'user-a', returnUrl: 'https://app.lucreiapp.com/shopee-connected', marketplace, finalize });
}

describe('OAuth state', () => {
  it('accepts a fresh state once and returns the user and return URL', async () => {
    const state = sign();
    const consumed = await consumeOAuthState(app.jwt, state, 'shopee', DEFAULT_RETURN);
    expect(consumed).toEqual({ userId: 'user-a', returnUrl: 'https://app.lucreiapp.com/shopee-connected', finalize: false });
  });

  it('rejects the same state the second time (single use)', async () => {
    const state = sign();
    expect(await consumeOAuthState(app.jwt, state, 'shopee', DEFAULT_RETURN)).not.toBeNull();
    expect(await consumeOAuthState(app.jwt, state, 'shopee', DEFAULT_RETURN)).toBeNull();
  });

  it('rejects a state after 15 minutes', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-01T12:00:00Z'));
    const state = sign();
    vi.setSystemTime(new Date(Date.now() + OAUTH_STATE_TTL_SECONDS * 1000 + 1000));
    expect(await consumeOAuthState(app.jwt, state, 'shopee', DEFAULT_RETURN)).toBeNull();
    expect(prismaMock.oAuthStateUse.createMany).not.toHaveBeenCalled();
  });

  it('still accepts a state just before 15 minutes', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-01T12:00:00Z'));
    const state = sign();
    vi.setSystemTime(new Date(Date.now() + OAUTH_STATE_TTL_SECONDS * 1000 - 5000));
    expect(await consumeOAuthState(app.jwt, state, 'shopee', DEFAULT_RETURN)).not.toBeNull();
  });

  it('rejects a state issued for another marketplace', async () => {
    const state = sign(false, 'mercado_livre');
    expect(await consumeOAuthState(app.jwt, state, 'shopee', DEFAULT_RETURN)).toBeNull();
  });

  it('rejects a login token and a pre-change state (no kind/jti) used as state', async () => {
    const loginToken = app.jwt.sign({ sub: 'user-a', tv: 0 });
    const oldStyleState = app.jwt.sign({ sub: 'user-a', returnUrl: DEFAULT_RETURN }, { expiresIn: '30m' });
    expect(await consumeOAuthState(app.jwt, loginToken, 'shopee', DEFAULT_RETURN)).toBeNull();
    expect(await consumeOAuthState(app.jwt, oldStyleState, 'shopee', DEFAULT_RETURN)).toBeNull();
  });

  it('carries the finalize flag', async () => {
    const consumed = await consumeOAuthState(app.jwt, sign(true), 'shopee', DEFAULT_RETURN);
    expect(consumed?.finalize).toBe(true);
  });

  it('falls back to the default return URL for a foreign returnUrl', async () => {
    const state = signOAuthState(app.jwt, { userId: 'u', returnUrl: 'https://evil.example/x', marketplace: 'shopee', finalize: false });
    const consumed = await consumeOAuthState(app.jwt, state, 'shopee', DEFAULT_RETURN);
    expect(consumed?.returnUrl).toBe(DEFAULT_RETURN);
  });
});

describe('withQuery', () => {
  it('appends with ? or &', () => {
    expect(withQuery('lucreimobile://shopee-connected', { code: 'a' })).toBe('lucreimobile://shopee-connected?code=a');
    expect(withQuery('exp://host/--/shopee-connected?x=1', { code: 'a' })).toBe('exp://host/--/shopee-connected?x=1&code=a');
  });
});

describe('pending connection (finalize)', () => {
  const NOW = new Date('2026-12-01T12:00:00Z').getTime();

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });

  it('stores only a hash of the code, with a 10 minute expiry', async () => {
    prismaMock.pendingShopConnection.create.mockResolvedValue({});
    const code = await createPendingConnection('user-a', 'shopee', { shopeeShopId: '1' });
    const data = prismaMock.pendingShopConnection.create.mock.calls[0][0].data;
    expect(code.length).toBeGreaterThan(30);
    expect(data.codeHash).not.toBe(code);
    expect(data.userId).toBe('user-a');
    expect(data.expiresAt.getTime()).toBe(NOW + 10 * 60 * 1000);
  });

  it('succeeds for the account that started the connection', async () => {
    prismaMock.pendingShopConnection.findUnique.mockResolvedValue({
      id: 'p1',
      userId: 'user-a',
      marketplace: 'mercado_livre',
      payload: { mercadoLivreShopId: '9' },
      expiresAt: new Date(NOW + 60_000),
      usedAt: null,
    });
    prismaMock.pendingShopConnection.updateMany.mockResolvedValue({ count: 1 });

    const result = await claimPendingConnection('code', 'user-a');

    expect(result).toEqual({ ok: true, marketplace: 'mercado_livre', payload: { mercadoLivreShopId: '9' } });
    expect(prismaMock.pendingShopConnection.updateMany).toHaveBeenCalledWith({
      where: { id: 'p1', userId: 'user-a', usedAt: null, expiresAt: { gt: new Date(NOW) } },
      data: { usedAt: new Date(NOW) },
    });
  });

  it('refuses (and burns the code) when another account tries to finalize', async () => {
    prismaMock.pendingShopConnection.findUnique.mockResolvedValue({
      id: 'p1',
      userId: 'attacker',
      marketplace: 'shopee',
      payload: {},
      expiresAt: new Date(NOW + 60_000),
      usedAt: null,
    });
    prismaMock.pendingShopConnection.updateMany.mockResolvedValue({ count: 1 });

    const result = await claimPendingConnection('code', 'seller');

    expect(result).toEqual({ ok: false, reason: 'wrong_account' });
    expect(prismaMock.pendingShopConnection.updateMany).toHaveBeenCalledWith({
      where: { id: 'p1', usedAt: null },
      data: { usedAt: new Date(NOW) },
    });
  });

  it('refuses an expired code', async () => {
    prismaMock.pendingShopConnection.findUnique.mockResolvedValue({
      id: 'p1',
      userId: 'user-a',
      marketplace: 'shopee',
      payload: {},
      expiresAt: new Date(NOW - 1),
      usedAt: null,
    });
    expect(await claimPendingConnection('code', 'user-a')).toEqual({ ok: false, reason: 'expired' });
    expect(prismaMock.pendingShopConnection.updateMany).not.toHaveBeenCalled();
  });

  it('refuses a code that was already used', async () => {
    prismaMock.pendingShopConnection.findUnique.mockResolvedValue({
      id: 'p1',
      userId: 'user-a',
      marketplace: 'shopee',
      payload: {},
      expiresAt: new Date(NOW + 60_000),
      usedAt: new Date(NOW - 1000),
    });
    expect(await claimPendingConnection('code', 'user-a')).toEqual({ ok: false, reason: 'used' });
  });

  it('refuses when a concurrent call already claimed the code', async () => {
    prismaMock.pendingShopConnection.findUnique.mockResolvedValue({
      id: 'p1',
      userId: 'user-a',
      marketplace: 'shopee',
      payload: {},
      expiresAt: new Date(NOW + 60_000),
      usedAt: null,
    });
    prismaMock.pendingShopConnection.updateMany.mockResolvedValue({ count: 0 });
    expect(await claimPendingConnection('code', 'user-a')).toEqual({ ok: false, reason: 'used' });
  });

  it('refuses an unknown or malformed code', async () => {
    prismaMock.pendingShopConnection.findUnique.mockResolvedValue(null);
    expect(await claimPendingConnection('nope', 'user-a')).toEqual({ ok: false, reason: 'invalid' });
    expect(await claimPendingConnection(undefined, 'user-a')).toEqual({ ok: false, reason: 'invalid' });
    expect(await claimPendingConnection({ $ne: null }, 'user-a')).toEqual({ ok: false, reason: 'invalid' });
  });
});
