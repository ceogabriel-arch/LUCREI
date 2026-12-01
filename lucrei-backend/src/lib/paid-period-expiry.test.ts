import { beforeEach, describe, expect, it, vi } from 'vitest';

const { prismaMock, hcMock, pushMock } = vi.hoisted(() => ({
  prismaMock: {
    subscription: { findMany: vi.fn(), findFirst: vi.fn(), update: vi.fn((args) => ({ op: 'sub.update', args })) },
    user: { findUnique: vi.fn(), update: vi.fn((args) => ({ op: 'user.update', args })) },
    $transaction: vi.fn(async (ops: unknown[]) => ops),
  },
  hcMock: { getSubscriptionByPaymentLinkId: vi.fn() },
  pushMock: { sendPushNotification: vi.fn().mockResolvedValue(undefined) },
}));

vi.mock('./prisma', () => ({ prisma: prismaMock }));
vi.mock('../hypercash-client', () => hcMock);
vi.mock('./push-notifications', () => pushMock);
vi.mock('./email', () => ({ sendOpsAlertEmail: vi.fn() }));
vi.mock('../mercadopago-client', () => ({ getPreapproval: vi.fn() }));

import { expireOverduePaidPeriods, isPaymentWarningExpired, needsPaymentWarning } from './paid-period-expiry';
import { resolveHypercashStatus } from './subscription-sync';

const NOW = new Date('2026-12-01T12:00:00Z').getTime();
const DAY_MS = 24 * 60 * 60 * 1000;
const daysAgo = (n: number) => new Date(NOW - n * DAY_MS);
const inDays = (n: number) => new Date(NOW + n * DAY_MS);

function sub(overrides: Record<string, unknown> = {}) {
  return {
    id: 'sub_1',
    userId: 'user_1',
    provider: 'hypercash',
    status: 'active',
    providerSubscriptionId: 'link_1',
    currentPeriodEnd: daysAgo(17),
    paymentDueAt: null as Date | null,
    ...overrides,
  };
}

describe('resolveHypercashStatus', () => {
  it('lets HyperCash "active" keep an active account active, even with an old period (watchdog warns first)', () => {
    expect(resolveHypercashStatus('active', daysAgo(17), 'active', NOW)).toBe('active');
  });

  it('does not lift past_due on "active" while the paid period is still in the past', () => {
    expect(resolveHypercashStatus('active', daysAgo(17), 'past_due', NOW)).toBe('past_due');
  });

  it('lifts past_due once HyperCash reports a new paid period', () => {
    expect(resolveHypercashStatus('active', inDays(29), 'past_due', NOW)).toBe('active');
  });

  it('keeps non-active mappings', () => {
    expect(resolveHypercashStatus('payment_failed', inDays(1), 'active', NOW)).toBe('past_due');
    expect(resolveHypercashStatus('cancelled', inDays(1), 'active', NOW)).toBe('canceled');
  });
});

describe('needsPaymentWarning / isPaymentWarningExpired', () => {
  it('warns when the paid period ended and no warning is running', () => {
    expect(needsPaymentWarning(sub(), NOW)).toBe(true);
    expect(isPaymentWarningExpired(sub(), NOW)).toBe(false);
  });

  it('does nothing while the paid period has not ended', () => {
    expect(needsPaymentWarning(sub({ currentPeriodEnd: inDays(3) }), NOW)).toBe(false);
  });

  it('keeps access during the 2-day warning', () => {
    const s = sub({ paymentDueAt: inDays(1) });
    expect(needsPaymentWarning(s, NOW)).toBe(false);
    expect(isPaymentWarningExpired(s, NOW)).toBe(false);
  });

  it('expires once the warning deadline passed', () => {
    expect(isPaymentWarningExpired(sub({ paymentDueAt: daysAgo(0.1) }), NOW)).toBe(true);
  });

  it('ignores Apple and non-active subscriptions', () => {
    expect(needsPaymentWarning(sub({ provider: 'apple_iap' }), NOW)).toBe(false);
    expect(needsPaymentWarning(sub({ status: 'past_due' }), NOW)).toBe(false);
    expect(needsPaymentWarning(sub({ status: 'trialing' }), NOW)).toBe(false);
  });
});

describe('expireOverduePaidPeriods', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    prismaMock.subscription.findFirst.mockResolvedValue({ id: 'sub_1' });
    prismaMock.user.findUnique.mockResolvedValue({
      id: 'user_1',
      email: 'cliente@exemplo.com',
      subscriptionStatus: 'active',
      pushToken: 'ExponentPushToken[x]',
    });
  });

  it('first run on an overdue account: starts the 2-day warning, does not block, sends a push', async () => {
    prismaMock.subscription.findMany.mockResolvedValue([sub()]);
    hcMock.getSubscriptionByPaymentLinkId.mockResolvedValue({ status: 'active', currentPeriodEnd: daysAgo(17).toISOString() });
    const alert = vi.fn().mockResolvedValue(undefined);

    const result = await expireOverduePaidPeriods(undefined, alert);

    expect(result).toMatchObject({ warned: 1, expired: 0 });
    expect(prismaMock.subscription.update).toHaveBeenCalledWith({ where: { id: 'sub_1' }, data: { paymentDueAt: inDays(2) } });
    expect(prismaMock.user.update).not.toHaveBeenCalled();
    expect(pushMock.sendPushNotification).toHaveBeenCalledTimes(1);
    expect(alert).toHaveBeenCalledTimes(1);
  });

  it('during the warning: nothing changes', async () => {
    prismaMock.subscription.findMany.mockResolvedValue([sub({ paymentDueAt: inDays(1) })]);
    hcMock.getSubscriptionByPaymentLinkId.mockResolvedValue({ status: 'active', currentPeriodEnd: daysAgo(17).toISOString() });

    const result = await expireOverduePaidPeriods();

    expect(result).toMatchObject({ warned: 0, expired: 0 });
    expect(prismaMock.subscription.update).not.toHaveBeenCalled();
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it('warning deadline passed: subscription and user go past_due', async () => {
    prismaMock.subscription.findMany.mockResolvedValue([sub({ paymentDueAt: daysAgo(0.1) })]);
    hcMock.getSubscriptionByPaymentLinkId.mockResolvedValue({ status: 'active', currentPeriodEnd: daysAgo(17).toISOString() });

    const result = await expireOverduePaidPeriods();

    expect(result.expired).toBe(1);
    expect(prismaMock.subscription.update).toHaveBeenCalledWith({ where: { id: 'sub_1' }, data: { status: 'past_due' } });
    expect(prismaMock.user.update).toHaveBeenCalledWith({ where: { id: 'user_1' }, data: { subscriptionStatus: 'past_due' } });
  });

  it('renewal paid but webhook lost: stores the new period, clears the warning, keeps access', async () => {
    prismaMock.subscription.findMany.mockResolvedValue([sub({ paymentDueAt: inDays(1) })]);
    const renewedEnd = inDays(29);
    hcMock.getSubscriptionByPaymentLinkId.mockResolvedValue({ status: 'active', currentPeriodEnd: renewedEnd.toISOString() });

    const result = await expireOverduePaidPeriods();

    expect(result).toMatchObject({ renewed: 1, warned: 0, expired: 0 });
    expect(prismaMock.subscription.update).toHaveBeenCalledWith({
      where: { id: 'sub_1' },
      data: { currentPeriodEnd: renewedEnd, paymentDueAt: null },
    });
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it('never warns nor blocks when HyperCash cannot be reached', async () => {
    prismaMock.subscription.findMany.mockResolvedValue([sub({ paymentDueAt: daysAgo(1) })]);
    hcMock.getSubscriptionByPaymentLinkId.mockRejectedValue(new Error('timeout'));

    const result = await expireOverduePaidPeriods();

    expect(result).toMatchObject({ warned: 0, expired: 0 });
    expect(prismaMock.subscription.update).not.toHaveBeenCalled();
  });

  it('alerts instead of acting when there is no period end anywhere', async () => {
    prismaMock.subscription.findMany.mockResolvedValue([sub({ currentPeriodEnd: null })]);
    hcMock.getSubscriptionByPaymentLinkId.mockResolvedValue({ status: 'active', currentPeriodEnd: null });
    const alert = vi.fn().mockResolvedValue(undefined);

    const result = await expireOverduePaidPeriods(undefined, alert);

    expect(result).toMatchObject({ alerted: 1, warned: 0, expired: 0 });
    expect(prismaMock.subscription.update).not.toHaveBeenCalled();
  });

  it('Pix subscription: warns without calling HyperCash', async () => {
    prismaMock.subscription.findMany.mockResolvedValue([sub({ provider: 'mercado_pago_pix', providerSubscriptionId: null })]);

    const result = await expireOverduePaidPeriods();

    expect(result.warned).toBe(1);
    expect(hcMock.getSubscriptionByPaymentLinkId).not.toHaveBeenCalled();
  });

  it('does not touch the user when a newer subscription is the current one', async () => {
    prismaMock.subscription.findMany.mockResolvedValue([sub({ paymentDueAt: daysAgo(1) })]);
    hcMock.getSubscriptionByPaymentLinkId.mockResolvedValue({ status: 'active', currentPeriodEnd: daysAgo(17).toISOString() });
    prismaMock.subscription.findFirst.mockResolvedValue({ id: 'sub_newer_apple' });

    await expireOverduePaidPeriods();

    expect(prismaMock.subscription.update).toHaveBeenCalledWith({ where: { id: 'sub_1' }, data: { status: 'past_due' } });
    expect(prismaMock.user.update).not.toHaveBeenCalled();
  });
});
