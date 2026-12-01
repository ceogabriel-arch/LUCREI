import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { prismaMock } = vi.hoisted(() => ({
  prismaMock: {
    user: { updateMany: vi.fn() },
  },
}));

vi.mock('../../lib/prisma', () => ({ prisma: prismaMock }));

import {
  buildVerifyEmailLink,
  consumeEmailVerificationToken,
  EMAIL_VERIFICATION_TTL_MS,
  hashEmailVerificationToken,
  newEmailVerificationToken,
} from './verification';

const NOW = new Date('2026-12-02T10:00:00Z');

describe('newEmailVerificationToken', () => {
  it('creates a random 32-byte token, stores only its hash, valid for 48h', () => {
    const { rawToken, data } = newEmailVerificationToken(NOW);
    expect(rawToken).toMatch(/^[0-9a-f]{64}$/);
    expect(data.emailVerificationTokenHash).toBe(hashEmailVerificationToken(rawToken));
    expect(data.emailVerificationTokenHash).not.toBe(rawToken);
    expect(data.emailVerificationTokenExpiresAt.getTime() - NOW.getTime()).toBe(48 * 60 * 60 * 1000);
    expect(EMAIL_VERIFICATION_TTL_MS).toBe(48 * 60 * 60 * 1000);
    expect(newEmailVerificationToken(NOW).rawToken).not.toBe(rawToken);
  });
});

describe('consumeEmailVerificationToken', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('marks the e-mail verified and clears the token in one conditional update (single use, not expired)', async () => {
    prismaMock.user.updateMany.mockResolvedValue({ count: 1 });
    const { rawToken } = newEmailVerificationToken(NOW);

    await expect(consumeEmailVerificationToken(rawToken, NOW)).resolves.toBe(true);
    expect(prismaMock.user.updateMany).toHaveBeenCalledWith({
      where: {
        emailVerificationTokenHash: hashEmailVerificationToken(rawToken),
        emailVerificationTokenExpiresAt: { gt: NOW },
      },
      data: { emailVerifiedAt: NOW, emailVerificationTokenHash: null, emailVerificationTokenExpiresAt: null },
    });
  });

  it('returns false for an expired, unknown or already used token', async () => {
    prismaMock.user.updateMany.mockResolvedValue({ count: 0 });
    await expect(consumeEmailVerificationToken('abc', NOW)).resolves.toBe(false);
  });

  it('returns false without touching the database for an empty token', async () => {
    await expect(consumeEmailVerificationToken('', NOW)).resolves.toBe(false);
    expect(prismaMock.user.updateMany).not.toHaveBeenCalled();
  });
});

describe('buildVerifyEmailLink', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    delete process.env.PUBLIC_APP_URL;
    delete process.env.RESET_LINK_ALLOWED_HOSTS;
    process.env.NODE_ENV = 'production';
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('uses a known host', () => {
    expect(buildVerifyEmailLink('app.lucreiapp.com', 'abc')).toBe('https://app.lucreiapp.com/auth/verify-email?token=abc');
  });

  it('never trusts a spoofed Host header', () => {
    process.env.PUBLIC_APP_URL = 'https://app.lucreiapp.com';
    expect(buildVerifyEmailLink('evil.example.com', 'abc')).toBe('https://app.lucreiapp.com/auth/verify-email?token=abc');
  });
});
