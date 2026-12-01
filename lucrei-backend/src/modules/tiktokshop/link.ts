import type { FastifyInstance } from 'fastify';

import { encrypt } from '../../lib/crypto';
import { sendShopReconnectAttemptEmail } from '../../lib/email';
import type { LinkShopResult } from '../../lib/marketplace-connection';
import { prisma } from '../../lib/prisma';
import { type AuthorizedShop, type TokenData, toExpiryDate } from '../../tiktokshop-client';
import { runShopSync } from '../sync/tiktokshop-service';

// Mesmo papel de ShopeeConnectionPayload (shops/shopee-link.ts): serializável,
// tokens já cifrados, datas em ISO.
export type TiktokShopConnectionPayload = {
  tiktokShopId: string;
  shopName: string;
  shopCipher: string;
  accessToken: string;
  refreshToken: string;
  accessTokenExpiresAt: string;
  refreshTokenExpiresAt: string | null;
};

export function buildTiktokShopConnectionPayload(
  token: TokenData,
  authorizedShop: AuthorizedShop
): TiktokShopConnectionPayload {
  return {
    tiktokShopId: String(authorizedShop.id),
    shopName: authorizedShop.name || token.seller_name || 'Loja TikTok Shop',
    shopCipher: authorizedShop.cipher,
    accessToken: encrypt(token.access_token),
    refreshToken: encrypt(token.refresh_token),
    accessTokenExpiresAt: toExpiryDate(token.access_token_expire_in, 7 * 24 * 60 * 60).toISOString(),
    refreshTokenExpiresAt: token.refresh_token_expire_in
      ? toExpiryDate(token.refresh_token_expire_in, 0).toISOString()
      : null,
  };
}

// Vínculo da loja TikTok Shop à conta - o mesmo código que antes ficava
// dentro do /tiktokshop/callback, agora compartilhado entre o callback
// antigo (state sem flow=finalize) e POST /shops/connections/finalize.
export async function linkTiktokShop(
  app: FastifyInstance,
  userId: string,
  p: TiktokShopConnectionPayload
): Promise<LinkShopResult> {
  const { tiktokShopId, shopName } = p;

  // Mesma proteção que Shopee/ML já têm: sem isso, reconectar a mesma
  // loja noutra conta Lucrei assumiria o dono automaticamente (upsert por
  // tiktokShopId) e levaria junto o histórico já sincronizado.
  const existingShop = await prisma.shop.findUnique({ where: { tiktokShopId } });
  if (existingShop && existingShop.status === 'active' && existingShop.userId !== userId) {
    const currentOwner = await prisma.user.findUnique({ where: { id: existingShop.userId } });
    if (currentOwner) {
      await sendShopReconnectAttemptEmail(app, currentOwner.email, existingShop.shopName, 'TikTok Shop');
    }
    return { status: 'shop_taken' };
  }

  const shop = await prisma.shop.upsert({
    where: { tiktokShopId },
    update: { userId, status: 'active', disconnectedAt: null, shopName },
    create: {
      tiktokShopId,
      provider: 'tiktok_shop',
      shopName,
      userId,
    },
  });

  // Mesmo raciocínio anti-abuso de teste grátis que Shopee/ML já têm -
  // "1 teste por loja, pra sempre", independente de marketplace (ver
  // comentário equivalente em mercadolivre/link.ts).
  const trialConsumedByAnotherAccount = Boolean(existingShop?.trialConsumedAt) && existingShop?.userId !== userId;

  if (!existingShop?.trialConsumedAt) {
    const owner = await prisma.user.findUnique({ where: { id: userId } });
    if (owner?.subscriptionStatus === 'trialing' && owner.trialEndsAt && owner.trialEndsAt > new Date()) {
      await prisma.shop.update({ where: { id: shop.id }, data: { trialConsumedAt: new Date() } });
    }
  } else if (trialConsumedByAnotherAccount) {
    const owner = await prisma.user.findUnique({ where: { id: userId } });
    if (owner?.subscriptionStatus === 'trialing' && owner.trialEndsAt && owner.trialEndsAt > new Date()) {
      await prisma.user.update({
        where: { id: userId },
        data: { subscriptionStatus: 'past_due', trialEndsAt: new Date() },
      });
      await prisma.subscription.updateMany({
        where: { userId, status: 'trialing' },
        data: { status: 'past_due' },
      });
    }
  }

  const tokenData = {
    shopCipher: p.shopCipher,
    accessToken: p.accessToken,
    refreshToken: p.refreshToken,
    accessTokenExpiresAt: new Date(p.accessTokenExpiresAt),
    refreshTokenExpiresAt: p.refreshTokenExpiresAt ? new Date(p.refreshTokenExpiresAt) : null,
  };
  await prisma.tiktokShopOAuthToken.upsert({
    where: { shopId: shop.id },
    update: tokenData,
    create: { shopId: shop.id, ...tokenData },
  });

  // Mesmo motivo de Shopee/ML: dispara a primeira sincronização sozinho,
  // sem esperar o usuário achar o botão manual.
  runShopSync(shop.id).catch((err) => app.log.error(err));

  return { status: 'linked', shopId: shop.id };
}
