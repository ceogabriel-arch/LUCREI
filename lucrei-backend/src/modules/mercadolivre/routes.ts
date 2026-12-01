import type { FastifyInstance } from 'fastify';

import { consumeOAuthState, createPendingConnection, signOAuthState, withQuery } from '../../lib/marketplace-connection';
import { getValidAccessToken as getValidMercadoLivreAccessToken } from '../../lib/mercadolivre-token';
import { safeOAuthReturnUrl } from '../../lib/oauth-return-url';
import { prisma } from '../../lib/prisma';
import { isSyncBlockedCached } from '../../lib/sync-access';
import { trackRecentMercadoLivreOrderEvent } from '../../lib/recent-order-events';
import { exchangeCodeForToken, getAuthorizationUrl, getOrder, getUser } from '../../mercadolivre-client';
import { ML_CANCELLED_STATUSES, syncOneMercadoLivreOrder } from '../sync/mercadolivre-service';
import { buildMercadoLivreConnectionPayload, linkMercadoLivreShop } from './link';

type AuthorizeUrlQuery = {
  returnUrl?: string;
  // "finalize" = app novo (ver lib/marketplace-connection.ts).
  flow?: string;
};

type CallbackQuery = {
  code?: string;
  state?: string;
  // OAuth2 padrão: ausência de "code" com "error" presente é o usuário
  // recusando a autorização na tela do Mercado Livre, não uma falha nossa.
  error?: string;
};

type WebhookBody = {
  resource?: string;
  topic?: string;
  user_id?: number | string;
  application_id?: number | string;
  attempts?: number;
  sent?: string;
  received?: string;
};

const DEFAULT_RETURN_URL = `${process.env.APP_SCHEME || 'lucreimobile'}://mercadolivre-connected`;

// Espelha shopRoutes (shops/routes.ts) - mesmo padrão de state JWT, proteção
// "shop_taken" e consumo de trial, adaptado pro OAuth2 padrão do Mercado
// Livre (Bearer token, sem assinatura HMAC, sem shop_id na query de volta -
// só code/state).
export async function mercadolivreRoutes(app: FastifyInstance) {
  app.get<{ Querystring: AuthorizeUrlQuery }>(
    '/mercadolivre/authorize-url',
    { onRequest: [app.authenticate] },
    async (request, reply) => {
      const user = await prisma.user.findUnique({ where: { id: request.user.sub }, include: { plan: true } });
      const integrationsLimit = user?.plan?.integrationsLimit ?? null;

      if (integrationsLimit != null) {
        // Contado POR marketplace, não no total - ver comentário equivalente
        // em shops/routes.ts (/shopee/authorize-url).
        const activeShops = await prisma.shop.count({
          where: { userId: request.user.sub, status: 'active', provider: 'mercado_livre' },
        });
        if (activeShops >= integrationsLimit) {
          return reply.status(403).send({
            message:
              `Seu plano ${user?.plan?.name ?? ''} permite conectar até ${integrationsLimit} loja${integrationsLimit === 1 ? '' : 's'} Mercado Livre. ` +
              'Faça upgrade pra um plano com mais integrações pra conectar outra loja Mercado Livre.',
            code: 'integrations_limit_reached',
          });
        }
      }

      // Só destinos do próprio app - ver lib/oauth-return-url.ts.
      const returnUrl = safeOAuthReturnUrl(request.query.returnUrl, DEFAULT_RETURN_URL);
      const state = signOAuthState(app.jwt, {
        userId: request.user.sub,
        returnUrl,
        marketplace: 'mercado_livre',
        finalize: request.query.flow === 'finalize',
      });
      const url = getAuthorizationUrl(state);
      return { url };
    }
  );

  app.get<{ Querystring: CallbackQuery }>('/mercadolivre/callback', async (request, reply) => {
    const { code, state, error } = request.query;

    if (!code || !state) {
      const reason = error ? 'denied' : 'missing_params';
      return reply.redirect(`${DEFAULT_RETURN_URL}?status=error&reason=${reason}`);
    }

    // Vence em 15min e só vale uma vez - ver lib/marketplace-connection.ts.
    const consumed = await consumeOAuthState(app.jwt, state, 'mercado_livre', DEFAULT_RETURN_URL);
    if (!consumed) {
      return reply.redirect(`${DEFAULT_RETURN_URL}?status=error&reason=invalid_state`);
    }
    const { userId, returnUrl } = consumed;

    try {
      const token = await exchangeCodeForToken(code);
      const info = await getUser(token.access_token);
      const payload = buildMercadoLivreConnectionPayload(token, info);

      if (consumed.finalize) {
        // Fluxo novo: só vincula em POST /shops/connections/finalize, logado
        // na conta que iniciou a conexão. Nenhum token vai na URL.
        const finalizeCode = await createPendingConnection(userId, 'mercado_livre', payload);
        return reply.redirect(withQuery(returnUrl, { status: 'pending', code: finalizeCode }));
      }

      // Fluxo antigo (apps que ainda não pedem flow=finalize) - ver
      // LEGACY_DIRECT_LINK_ENABLED.
      const result = await linkMercadoLivreShop(app, userId, payload);
      if (result.status === 'shop_taken') {
        return reply.redirect(`${returnUrl}?status=error&reason=shop_taken`);
      }
      return reply.redirect(`${returnUrl}?status=success`);
    } catch (err) {
      app.log.error(err);
      return reply.redirect(`${returnUrl}?status=error&reason=exchange_failed`);
    }
  });

  app.post<{ Body: WebhookBody }>('/mercadolivre/webhook', async (request, reply) => {
    const { resource, topic, user_id: userId } = request.body ?? {};

    // A ML exige resposta rápida (reenvia se não confirmar) e manda só um
    // ponteiro, não dado - então dispara o processamento de verdade sem
    // esperar por ele, e responde 200 na hora. Qualquer notificação de
    // topic que não seja orders_v2 (items, questions, etc.) é ignorada por
    // enquanto - só pedido interessa pra Fase 2.
    if (topic === 'orders_v2' && resource && userId) {
      const match = /^\/orders\/(\d+)/.exec(resource);
      if (match) {
        handleOrderNotification(String(userId), Number(match[1])).catch((err) => app.log.error(err));
      }
    }

    return reply.send({ received: true });
  });

  // Nunca confia no CONTEÚDO da notificação (não é assinada - não achamos
  // confirmação de um esquema tipo HMAC pra esse produto específico da ML,
  // diferente da Mercado Pago - ver nota no plano) - só usa pra saber qual
  // pedido buscar. A autorização de verdade acontece aqui: só processa se o
  // user_id bater com uma loja NOSSA de verdade, e a busca do pedido sempre
  // usa o token dessa loja (nunca confia em dado vindo de fora).
  async function handleOrderNotification(mercadoLivreShopId: string, orderId: number) {
    const shop = await prisma.shop.findFirst({
      where: { mercadoLivreShopId, provider: 'mercado_livre', status: 'active' },
    });
    if (!shop) return;

    // Conta bloqueada (pagamento atrasado / limite de vendas) não sincroniza
    // nem pelo botão - a notificação já foi respondida 200 lá em cima (a ML
    // não fica reenviando), e o sync periódico pega esse pedido depois do
    // pagamento/upgrade.
    if (await isSyncBlockedCached(shop.userId)) return;

    const { accessToken } = await getValidMercadoLivreAccessToken(shop.id);
    const order = await getOrder(accessToken, orderId);

    // Alimenta a previsão de lucro na hora, pra QUALQUER status - mesmo
    // papel do push da Shopee, só que vindo de notificação real agora, não
    // só do sync periódico.
    await trackRecentMercadoLivreOrderEvent(shop.id, String(orderId), order.status ?? 'unknown');

    if (order.status === 'paid') {
      await syncOneMercadoLivreOrder(shop.id, orderId);
    } else if (ML_CANCELLED_STATUSES.has(order.status ?? '')) {
      // Pedido já sincronizado como "paid" antes e cancelado/invalidado
      // depois - some do banco em vez de ficar contando como venda à toa
      // (mesmo tratamento que a Shopee já faz, ver sync/service.ts).
      await prisma.order.deleteMany({ where: { shopId: shop.id, mercadoLivreOrderId: String(orderId) } });
    }
  }
}
