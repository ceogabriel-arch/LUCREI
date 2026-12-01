import type { FastifyInstance } from 'fastify';

import { encrypt } from '../../lib/crypto';
import { sendShopReconnectAttemptEmail } from '../../lib/email';
import type { LinkShopResult } from '../../lib/marketplace-connection';
import { prisma } from '../../lib/prisma';
import { runShopSync } from '../sync/service';

// Tudo que precisa pra vincular uma loja Shopee depois da troca do code -
// serializável (vai pro banco em PendingShopConnection.payload no fluxo
// finalize), por isso os tokens já vão cifrados e as datas em ISO.
export type ShopeeConnectionPayload = {
  shopeeShopId: string;
  shopName: string;
  region: string;
  accessToken: string;
  refreshToken: string;
  accessTokenExpiresAt: string;
  refreshTokenExpiresAt: string;
};

export function buildShopeeConnectionPayload(
  shopId: number,
  token: { access_token: string; refresh_token: string; expire_in: number },
  info: { shop_name: string; region: string },
  now = Date.now()
): ShopeeConnectionPayload {
  return {
    shopeeShopId: String(shopId),
    shopName: info.shop_name,
    region: info.region,
    accessToken: encrypt(token.access_token),
    refreshToken: encrypt(token.refresh_token),
    accessTokenExpiresAt: new Date(now + token.expire_in * 1000).toISOString(),
    refreshTokenExpiresAt: new Date(now + 30 * 24 * 60 * 60 * 1000).toISOString(),
  };
}

// Vínculo da loja Shopee à conta - o mesmo código que antes ficava dentro do
// /shopee/callback, agora compartilhado entre o callback antigo (state sem
// flow=finalize) e POST /shops/connections/finalize.
export async function linkShopeeShop(
  app: FastifyInstance,
  userId: string,
  p: ShopeeConnectionPayload
): Promise<LinkShopResult> {
  // Sem essa checagem, qualquer conta Lucrei que reconectasse a mesma loja
  // Shopee assumiria o dono automaticamente (upsert por shopeeShopId) - e
  // junto levaria todo o histórico de pedidos/lucro já sincronizado, sem o
  // dono atual saber ou aprovar. O dono atual precisa desconectar a loja
  // primeiro (em Configurações) antes dela poder ser reivindicada por
  // outra conta.
  const existingShop = await prisma.shop.findUnique({ where: { shopeeShopId: p.shopeeShopId } });
  if (existingShop && existingShop.status === 'active' && existingShop.userId !== userId) {
    const currentOwner = await prisma.user.findUnique({ where: { id: existingShop.userId } });
    if (currentOwner) {
      await sendShopReconnectAttemptEmail(app, currentOwner.email, existingShop.shopName);
    }
    return { status: 'shop_taken' };
  }

  const shop = await prisma.shop.upsert({
    where: { shopeeShopId: p.shopeeShopId },
    update: { userId, status: 'active', disconnectedAt: null, shopName: p.shopName, region: p.region },
    create: {
      shopeeShopId: p.shopeeShopId,
      shopName: p.shopName,
      region: p.region,
      userId,
    },
  });

  // Só é abuso de verdade quando quem consumiu o teste nessa loja ANTES
  // foi uma conta DIFERENTE da atual - reconectar a própria loja (ex:
  // desconectou e reconectou, ou o callback disparou de novo) nunca
  // deveria custar o teste de quem já era dono legítimo dela. Bug ao
  // vivo: usar "shop.trialConsumedAt" (já depois do upsert, sempre
  // preenchido a partir da 2ª conexão) revogava o teste em QUALQUER
  // reconexão da mesma loja pela mesma pessoa - "existingShop" (estado
  // ANTES do upsert) é o que permite comparar o dono de verdade.
  const trialConsumedByAnotherAccount = Boolean(existingShop?.trialConsumedAt) && existingShop?.userId !== userId;

  if (!existingShop?.trialConsumedAt) {
    // Se a conta já está no meio de um teste grátis e essa loja ainda
    // não tinha consumido teste em nenhuma outra conta, marca ela como
    // "gasta" agora - impede reconectar essa mesma loja em outra conta
    // pra ganhar um segundo teste, mesmo quando a loja é conectada
    // depois de escolher o plano.
    const owner = await prisma.user.findUnique({ where: { id: userId } });
    if (owner?.subscriptionStatus === 'trialing' && owner.trialEndsAt && owner.trialEndsAt > new Date()) {
      await prisma.shop.update({ where: { id: shop.id }, data: { trialConsumedAt: new Date() } });
    }
  } else if (trialConsumedByAnotherAccount) {
    // Essa loja já tinha consumido teste antes, em OUTRA conta. A única
    // forma da conta atual estar em teste agora é a loja ter sido
    // conectada DEPOIS de escolher o plano - resolveTrial só enxerga as
    // lojas já conectadas na hora da escolha, então essa reconexão é
    // exatamente a brecha que a regra "1 teste por loja, pra sempre"
    // deveria impedir. Revoga o teste concedido indevidamente (só o
    // status local - não mexe em nada na Mercado Pago).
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
    refreshTokenExpiresAt: new Date(p.refreshTokenExpiresAt),
  };
  await prisma.shopeeOAuthToken.upsert({
    where: { shopId: shop.id },
    update: tokenData,
    create: { shopId: shop.id, ...tokenData },
  });

  // Dispara a primeira sincronização sozinho, sem esperar o usuário
  // achar e tocar em "Sincronizar agora" - ficava implícito demais que
  // conectar a loja não trazia nenhum pedido sozinho. Não segura o
  // redirect esperando terminar (uma loja com histórico grande demora);
  // o app já mostra o status via GET /shops/:shopId/sync normalmente.
  runShopSync(shop.id).catch((err) => app.log.error(err));

  return { status: 'linked', shopId: shop.id };
}
