import type { FastifyInstance } from 'fastify';

import { encrypt } from '../../lib/crypto';
import { sendShopReconnectAttemptEmail } from '../../lib/email';
import type { LinkShopResult } from '../../lib/marketplace-connection';
import { prisma } from '../../lib/prisma';
import { runShopSync } from '../sync/mercadolivre-service';

// Mesmo papel de ShopeeConnectionPayload (shops/shopee-link.ts): serializável,
// tokens já cifrados, datas em ISO.
export type MercadoLivreConnectionPayload = {
  mercadoLivreShopId: string;
  shopName: string;
  accessToken: string;
  refreshToken: string;
  accessTokenExpiresAt: string;
};

export function buildMercadoLivreConnectionPayload(
  token: { access_token: string; refresh_token: string; expires_in: number },
  info: { id: number | string; nickname: string },
  now = Date.now()
): MercadoLivreConnectionPayload {
  return {
    mercadoLivreShopId: String(info.id),
    shopName: info.nickname,
    accessToken: encrypt(token.access_token),
    refreshToken: encrypt(token.refresh_token),
    accessTokenExpiresAt: new Date(now + token.expires_in * 1000).toISOString(),
  };
}

// Vínculo da loja Mercado Livre à conta - o mesmo código que antes ficava
// dentro do /mercadolivre/callback, agora compartilhado entre o callback
// antigo (state sem flow=finalize) e POST /shops/connections/finalize.
export async function linkMercadoLivreShop(
  app: FastifyInstance,
  userId: string,
  p: MercadoLivreConnectionPayload
): Promise<LinkShopResult> {
  const { mercadoLivreShopId } = p;

  // Mesma proteção que a Shopee tem: sem isso, reconectar a mesma loja
  // ML noutra conta Lucrei assumiria o dono automaticamente (upsert por
  // mercadoLivreShopId) e levaria junto o histórico já sincronizado.
  const existingShop = await prisma.shop.findUnique({ where: { mercadoLivreShopId } });
  if (existingShop && existingShop.status === 'active' && existingShop.userId !== userId) {
    const currentOwner = await prisma.user.findUnique({ where: { id: existingShop.userId } });
    if (currentOwner) {
      await sendShopReconnectAttemptEmail(app, currentOwner.email, existingShop.shopName, 'Mercado Livre');
    }
    return { status: 'shop_taken' };
  }

  const shop = await prisma.shop.upsert({
    where: { mercadoLivreShopId },
    update: { userId, status: 'active', disconnectedAt: null, shopName: p.shopName },
    create: {
      mercadoLivreShopId,
      provider: 'mercado_livre',
      shopName: p.shopName,
      userId,
    },
  });

  // Mesmo raciocínio anti-abuso de teste grátis que a Shopee já tem -
  // "1 teste por loja, pra sempre", independente de marketplace. Usa
  // "existingShop" (estado ANTES do upsert) pra comparar o dono de
  // verdade - só é abuso quando quem consumiu o teste nessa loja antes
  // foi uma conta DIFERENTE (ver comentário equivalente em
  // shops/shopee-link.ts, mesmo bug ao vivo corrigido nos dois ao mesmo tempo).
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
    accessToken: p.accessToken,
    refreshToken: p.refreshToken,
    accessTokenExpiresAt: new Date(p.accessTokenExpiresAt),
  };
  await prisma.mercadoLivreOAuthToken.upsert({
    where: { shopId: shop.id },
    update: tokenData,
    create: { shopId: shop.id, ...tokenData },
  });

  // Mesmo motivo da Shopee: dispara a primeira sincronização sozinho,
  // sem esperar o usuário achar o botão manual.
  runShopSync(shop.id).catch((err) => app.log.error(err));

  return { status: 'linked', shopId: shop.id };
}
