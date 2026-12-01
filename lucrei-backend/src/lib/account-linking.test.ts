import bcrypt from 'bcryptjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { prismaMock } = vi.hoisted(() => ({
  prismaMock: {
    user: { update: vi.fn() },
  },
}));

vi.mock('./prisma', () => ({ prisma: prismaMock }));

import {
  linkProviderToExistingUser,
  mustInvalidatePasswordOnLink,
  shouldMarkVerifiedOnProviderLogin,
} from './account-linking';

const NOW = new Date('2026-12-02T10:00:00Z');

describe('mustInvalidatePasswordOnLink', () => {
  it('is true only for an unverified account that has a password', () => {
    expect(mustInvalidatePasswordOnLink({ id: 'u', emailVerifiedAt: null, hasPassword: true })).toBe(true);
    expect(mustInvalidatePasswordOnLink({ id: 'u', emailVerifiedAt: NOW, hasPassword: true })).toBe(false);
    expect(mustInvalidatePasswordOnLink({ id: 'u', emailVerifiedAt: null, hasPassword: false })).toBe(false);
  });
});

describe('linkProviderToExistingUser', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    prismaMock.user.update.mockResolvedValue({ id: 'u1' });
  });

  it('pre-account takeover: unverified password account loses the password, sessions are revoked, e-mail is verified', async () => {
    await linkProviderToExistingUser({ id: 'u1', emailVerifiedAt: null, hasPassword: true }, { googleId: 'g-123' }, NOW);

    expect(prismaMock.user.update).toHaveBeenCalledTimes(1);
    const { where, data } = prismaMock.user.update.mock.calls[0][0];
    expect(where).toEqual({ id: 'u1' });
    expect(data).toMatchObject({
      googleId: 'g-123',
      emailVerifiedAt: NOW,
      hasPassword: false,
      tokenVersion: { increment: 1 },
      passwordResetTokenHash: null,
      passwordResetTokenExpiresAt: null,
      emailVerificationTokenHash: null,
      emailVerificationTokenExpiresAt: null,
    });
    // A senha antiga (que quem pré-criou a conta conhece) não confere mais.
    expect(typeof data.passwordHash).toBe('string');
    expect(await bcrypt.compare('senha-do-atacante', data.passwordHash)).toBe(false);
  });

  it('verified account: just links (password and sessions untouched)', async () => {
    const verifiedAt = new Date('2026-01-01');
    await linkProviderToExistingUser({ id: 'u1', emailVerifiedAt: verifiedAt, hasPassword: true }, { appleId: 'a-1' }, NOW);

    const { data } = prismaMock.user.update.mock.calls[0][0];
    expect(data).toEqual({ appleId: 'a-1', emailVerifiedAt: verifiedAt });
  });

  it('unverified account without a real password: links and marks verified without bumping tokenVersion', async () => {
    await linkProviderToExistingUser({ id: 'u1', emailVerifiedAt: null, hasPassword: false }, { appleId: 'a-1' }, NOW);

    const { data } = prismaMock.user.update.mock.calls[0][0];
    expect(data).toEqual({ appleId: 'a-1', emailVerifiedAt: NOW });
  });
});

describe('shouldMarkVerifiedOnProviderLogin', () => {
  it('marks only an unverified account whose e-mail matches the provider e-mail', () => {
    expect(shouldMarkVerifiedOnProviderLogin({ email: 'a@x.com', emailVerifiedAt: null }, 'a@x.com')).toBe(true);
    expect(shouldMarkVerifiedOnProviderLogin({ email: 'a@x.com', emailVerifiedAt: null }, 'relay@privaterelay.appleid.com')).toBe(false);
    expect(shouldMarkVerifiedOnProviderLogin({ email: 'a@x.com', emailVerifiedAt: NOW }, 'a@x.com')).toBe(false);
  });
});
