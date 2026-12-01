import { prisma } from './prisma';

export type CouponValidation = { ok: true; coupon: { id: string; code: string; percentOff: number } } | { ok: false; message: string };

// Cupom só desconta a 1ª cobrança de uma assinatura via Pix (ver comentário
// em Subscription.pendingCouponPercentOff) - não existe fluxo de cartão
// aqui de propósito.
export async function validateCoupon(rawCode: string, userId: string): Promise<CouponValidation> {
  const code = rawCode.trim().toUpperCase();
  if (!code) return { ok: false, message: 'Informe um código de cupom.' };

  const coupon = await prisma.coupon.findUnique({ where: { code } });
  if (!coupon || !coupon.active) return { ok: false, message: 'Cupom inválido.' };
  if (coupon.expiresAt && coupon.expiresAt < new Date()) return { ok: false, message: 'Esse cupom expirou.' };
  if (coupon.maxRedemptions !== null && coupon.redeemedCount >= coupon.maxRedemptions) {
    return { ok: false, message: 'Esse cupom já atingiu o limite de usos.' };
  }

  // Limite por conta (independente do limite global acima) - uma vez usado,
  // nunca mais volta a valer pra essa mesma conta, mesmo cancelando e
  // assinando de novo depois.
  const alreadyRedeemed = await prisma.couponRedemption.findUnique({
    where: { couponId_userId: { couponId: coupon.id, userId } },
  });
  if (alreadyRedeemed) return { ok: false, message: 'Você já usou esse cupom antes.' };

  return { ok: true, coupon: { id: coupon.id, code: coupon.code, percentOff: coupon.percentOff } };
}

class CouponLimitReachedError extends Error {}

export type CouponClaim = { ok: true } | { ok: false; message: string };

/**
 * Reserva o uso do cupom de forma atômica - chamado só quando uma cobrança de
 * verdade vai ser gerada com ele (ver /plans/select). validateCoupon sozinho
 * não basta: entre validar e gravar, duas requisições simultâneas (da mesma
 * conta ou de contas diferentes) passavam as duas pela checagem e o limite
 * global (maxRedemptions) estourava; e a 2ª da mesma conta quebrava com erro
 * de índice único DEPOIS do link com desconto já ter sido criado.
 * - índice único (couponId, userId) garante 1 uso por conta;
 * - o UPDATE condicional só incrementa se ainda houver vaga, na mesma
 *   transação - se não houver, a reserva inteira é desfeita.
 */
export async function claimCouponRedemption(couponId: string, userId: string): Promise<CouponClaim> {
  try {
    await prisma.$transaction(async (tx) => {
      await tx.couponRedemption.create({ data: { couponId, userId } });
      const updated = await tx.$executeRaw`
        UPDATE "Coupon" SET "redeemedCount" = "redeemedCount" + 1
        WHERE "id" = ${couponId} AND ("maxRedemptions" IS NULL OR "redeemedCount" < "maxRedemptions")`;
      if (updated === 0) throw new CouponLimitReachedError();
    });
    return { ok: true };
  } catch (err) {
    if (err instanceof CouponLimitReachedError) return { ok: false, message: 'Esse cupom já atingiu o limite de usos.' };
    if ((err as { code?: string })?.code === 'P2002') return { ok: false, message: 'Você já usou esse cupom antes.' };
    throw err;
  }
}

/**
 * Desfaz claimCouponRedemption quando a cobrança não chegou a ser criada
 * (falha na HyperCash) - o cupom não foi usado de verdade, então volta a
 * valer pra essa conta e devolve a vaga no limite global.
 */
export async function releaseCouponRedemption(couponId: string, userId: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const deleted = await tx.couponRedemption.deleteMany({ where: { couponId, userId } });
    if (deleted.count > 0) {
      await tx.coupon.update({ where: { id: couponId }, data: { redeemedCount: { decrement: 1 } } });
    }
  });
}

export function applyPercentOff(amount: number, percentOff: number): number {
  const discounted = amount * (1 - percentOff / 100);
  // Duas casas, sem passar de centavo por arredondamento binário de ponto
  // flutuante (0.145 * 100 vira 14.499999999999998 sem isso).
  return Math.round(discounted * 100) / 100;
}
