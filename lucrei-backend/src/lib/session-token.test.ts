import jwt from '@fastify/jwt';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  isSessionTokenAccepted,
  LEGACY_TOKEN_CUTOFF,
  type SessionClaims,
  shouldRefreshSessionToken,
  signSessionToken,
} from './session-token';

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-12-01T12:00:00Z');
const nowSec = Math.floor(NOW.getTime() / 1000);

describe('isSessionTokenAccepted', () => {
  it('accepts a new token (with exp) whose tv matches', () => {
    expect(isSessionTokenAccepted({ sub: 'u1', tv: 3, iat: nowSec, exp: nowSec + 60 * 86400 }, 3, NOW)).toBe(true);
  });

  it('rejects when tokenVersion changed (password change/reset/provider link) - both token kinds', () => {
    expect(isSessionTokenAccepted({ sub: 'u1', tv: 3, iat: nowSec, exp: nowSec + 1000 }, 4, NOW)).toBe(false);
    expect(isSessionTokenAccepted({ sub: 'u1', tv: 3, iat: nowSec }, 4, NOW)).toBe(false);
  });

  it('rejects when the user no longer exists', () => {
    expect(isSessionTokenAccepted({ sub: 'u1', tv: 0, iat: nowSec, exp: nowSec + 1000 }, null, NOW)).toBe(false);
  });

  it('rejects JWTs without a numeric tv (OAuth state, iFood linkToken)', () => {
    expect(isSessionTokenAccepted({ sub: 'u1', iat: nowSec, exp: nowSec + 1800 }, 0, NOW)).toBe(false);
    expect(isSessionTokenAccepted({ sub: 'u1', tv: '0', iat: nowSec, exp: nowSec + 1800 }, 0, NOW)).toBe(false);
  });

  it('accepts a legacy token (no exp) until the cutoff, and rejects it from the cutoff on', () => {
    const legacy: SessionClaims = { sub: 'u1', tv: 0, iat: nowSec - 400 * 86400 };
    expect(isSessionTokenAccepted(legacy, 0, NOW)).toBe(true);
    expect(isSessionTokenAccepted(legacy, 0, new Date(LEGACY_TOKEN_CUTOFF.getTime() - 1))).toBe(true);
    expect(isSessionTokenAccepted(legacy, 0, LEGACY_TOKEN_CUTOFF)).toBe(false);
    expect(isSessionTokenAccepted(legacy, 0, new Date(LEGACY_TOKEN_CUTOFF.getTime() + DAY_MS))).toBe(false);
  });

  it('keeps accepting new tokens after the legacy cutoff', () => {
    const after = new Date(LEGACY_TOKEN_CUTOFF.getTime() + DAY_MS);
    const s = Math.floor(after.getTime() / 1000);
    expect(isSessionTokenAccepted({ sub: 'u1', tv: 0, iat: s, exp: s + 1000 }, 0, after)).toBe(true);
  });
});

describe('shouldRefreshSessionToken', () => {
  it('does not refresh a token younger than 7 days', () => {
    const iat = nowSec - 6 * 86400;
    expect(shouldRefreshSessionToken({ iat, exp: iat + 60 * 86400 }, NOW)).toBe(false);
  });

  it('refreshes a token 7 days old or more', () => {
    const iat = nowSec - 7 * 86400;
    expect(shouldRefreshSessionToken({ iat, exp: iat + 60 * 86400 }, NOW)).toBe(true);
    expect(shouldRefreshSessionToken({ iat: nowSec - 30 * 86400, exp: nowSec + 30 * 86400 }, NOW)).toBe(true);
  });

  it('always refreshes a legacy token without exp, even a fresh one', () => {
    expect(shouldRefreshSessionToken({ iat: nowSec }, NOW)).toBe(true);
    expect(shouldRefreshSessionToken({}, NOW)).toBe(true);
  });
});

describe('signSessionToken (real @fastify/jwt)', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = Fastify();
    await app.register(jwt, { secret: 'test-secret' });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it('issues a token with tv and a 60-day exp, accepted and not due for refresh', () => {
    const token = signSessionToken(app, { id: 'u1', tokenVersion: 2 });
    const claims = app.jwt.verify<SessionClaims>(token);
    expect(claims.sub).toBe('u1');
    expect(claims.tv).toBe(2);
    expect(claims.exp! - claims.iat!).toBe(60 * 86400);
    expect(isSessionTokenAccepted(claims, 2)).toBe(true);
    expect(shouldRefreshSessionToken(claims)).toBe(false);
  });

  it('a legacy token (signed like before, no exp) still verifies and is accepted before the cutoff', () => {
    const legacy = app.jwt.sign({ sub: 'u1', tv: 0 });
    const claims = app.jwt.verify<SessionClaims>(legacy);
    expect(claims.exp).toBeUndefined();
    expect(isSessionTokenAccepted(claims, 0, NOW)).toBe(true);
    expect(shouldRefreshSessionToken(claims, NOW)).toBe(true);
  });

  it('an OAuth state token signed with the same secret still verifies for its own purpose but is not a session', () => {
    const state = app.jwt.sign({ sub: 'u1', returnUrl: 'https://app.lucreiapp.com/' }, { expiresIn: '30m' });
    const claims = app.jwt.verify<SessionClaims & { returnUrl: string }>(state);
    expect(claims.returnUrl).toBe('https://app.lucreiapp.com/');
    expect(isSessionTokenAccepted(claims, 0)).toBe(false);
  });
});
