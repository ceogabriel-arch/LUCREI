import { beforeEach, describe, expect, it, vi } from 'vitest';

const { txMock, prismaMock } = vi.hoisted(() => {
  const txMock = {
    couponRedemption: { create: vi.fn(), deleteMany: vi.fn() },
    coupon: { update: vi.fn() },
    $executeRaw: vi.fn(),
  };
  return {
    txMock,
    prismaMock: {
      $transaction: vi.fn(async (fn: (tx: typeof txMock) => Promise<unknown>) => fn(txMock)),
    },
  };
});

vi.mock('./prisma', () => ({ prisma: prismaMock }));

import { claimCouponRedemption, releaseCouponRedemption } from './coupons';

describe('claimCouponRedemption', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    txMock.couponRedemption.create.mockResolvedValue({});
  });

  it('reserva quando ainda há vaga', async () => {
    txMock.$executeRaw.mockResolvedValue(1);
    await expect(claimCouponRedemption('c1', 'u1')).resolves.toEqual({ ok: true });
    expect(txMock.couponRedemption.create).toHaveBeenCalledWith({ data: { couponId: 'c1', userId: 'u1' } });
  });

  it('recusa (e desfaz a transação) quando o limite global já foi atingido', async () => {
    txMock.$executeRaw.mockResolvedValue(0);
    await expect(claimCouponRedemption('c1', 'u1')).resolves.toEqual({
      ok: false,
      message: 'Esse cupom já atingiu o limite de usos.',
    });
  });

  it('recusa segundo uso da mesma conta (índice único) em vez de estourar 500', async () => {
    txMock.couponRedemption.create.mockRejectedValue(Object.assign(new Error('unique'), { code: 'P2002' }));
    await expect(claimCouponRedemption('c1', 'u1')).resolves.toEqual({ ok: false, message: 'Você já usou esse cupom antes.' });
    expect(txMock.$executeRaw).not.toHaveBeenCalled();
  });

  it('propaga erro inesperado do banco', async () => {
    txMock.couponRedemption.create.mockRejectedValue(new Error('db down'));
    await expect(claimCouponRedemption('c1', 'u1')).rejects.toThrow('db down');
  });
});

describe('releaseCouponRedemption', () => {
  beforeEach(() => vi.clearAllMocks());

  it('apaga a reserva e devolve a vaga', async () => {
    txMock.couponRedemption.deleteMany.mockResolvedValue({ count: 1 });
    await releaseCouponRedemption('c1', 'u1');
    expect(txMock.coupon.update).toHaveBeenCalledWith({ where: { id: 'c1' }, data: { redeemedCount: { decrement: 1 } } });
  });

  it('não mexe no contador se não havia reserva', async () => {
    txMock.couponRedemption.deleteMany.mockResolvedValue({ count: 0 });
    await releaseCouponRedemption('c1', 'u1');
    expect(txMock.coupon.update).not.toHaveBeenCalled();
  });
});
