import crypto from 'node:crypto';

import type { FastifyInstance, FastifyRequest } from 'fastify';

import { encrypt } from '../../lib/crypto';
import { sendShopReconnectAttemptEmail } from '../../lib/email';
import { safeOAuthReturnUrl } from '../../lib/oauth-return-url';
import { prisma } from '../../lib/prisma';
import { trackRecentOrderEvent } from '../../lib/recent-order-events';
import { isSyncBlockedCached } from '../../lib/sync-access';
import { exchangeCodeForToken, getAuthorizationUrl, getShopInfo } from '../../shopee-client';
import { isEligibleShopeeStatus, runShopSync, SHOPEE_CANCELLED_STATUSES, syncOneOrder } from '../sync/service';

type AuthorizeUrlQuery = {
  returnUrl?: string;
};

type CallbackQuery = {
  code?: string;
  shop_id?: string;
  state?: string;
};

type PushBody = {
  code?: number;
  shop_id?: number;
  data?: {
    ordersn?: string;
    order_sn?: string;
    status?: string;
    order_status?: string;
  };
};

type RequestWithRawBody = FastifyRequest & { rawBody?: string };

const DEFAULT_RETURN_URL = `${process.env.APP_SCHEME || 'lucreimobile'}://shopee-connected`;

// Code 2 = "shop_authorization_canceled_push" — disparado quando o lojista
// desconecta o app pelo painel da própria Shopee (não pelo nosso app).
const SHOP_AUTHORIZATION_CANCELED_PUSH_CODE = 2;

// Code 3 = "order status push", segundo a documentação da Shopee Open
// Platform. Não temos como testar contra um push real antes do primeiro
// pedido de verdade — se as notificações não chegarem, o primeiro passo é
// conferir o "code" que realmente vem no log de pushes não reconhecidos
// abaixo e ajustar essa constante.
const ORDER_STATUS_PUSH_CODE = 3;

// A notificação de "pedido concluído" agora é enviada de dentro do próprio
// processOrder (ver notifyOrderCompletedIfNeeded) - sincronizar o pedido
// aqui já cobre isso sozinho, webhook não precisa mais mandar o push por
// conta própria.

export async function shopRoutes(app: FastifyInstance) {
  app.get<{ Querystring: AuthorizeUrlQuery }>(
    '/shopee/authorize-url',
    { onRequest: [app.authenticate] },
    async (request, reply) => {
      // Bloqueia aqui, antes de mandar pro login da Shopee - sem isso o
      // usuário passava por login, SMS e tela de autorização só pra
      // descobrir no final que não podia conectar mais uma loja.
      const user = await prisma.user.findUnique({ where: { id: request.user.sub }, include: { plan: true } });
      const integrationsLimit = user?.plan?.integrationsLimit ?? null;

      if (integrationsLimit != null) {
        // Contado POR marketplace, não no total - o limite do plano vale
        // pra "quantas lojas Shopee" e "quantas lojas Mercado Livre"
        // independentemente, senão já ter uma Shopee conectada bloquearia
        // conectar a primeira Mercado Livre no plano Start (visto ao vivo).
        const activeShops = await prisma.shop.count({
          where: { userId: request.user.sub, status: 'active', provider: 'shopee' },
        });
        if (activeShops >= integrationsLimit) {
          return reply.status(403).send({
            message:
              `Seu plano ${user?.plan?.name ?? ''} permite conectar até ${integrationsLimit} loja${integrationsLimit === 1 ? '' : 's'} Shopee. ` +
              'Faça upgrade pra um plano com mais integrações pra conectar outra loja Shopee.',
            code: 'integrations_limit_reached',
          });
        }
      }

      // Só destinos do próprio app - ver lib/oauth-return-url.ts.
      const returnUrl = safeOAuthReturnUrl(request.query.returnUrl, DEFAULT_RETURN_URL);
      // 15min dava "invalid_state" pra quem demorasse no login/SMS da própria
      // Shopee (2FA, trocar de conta, etc) - o link em si continua válido,
      // só o nosso token de estado é que vencia cedo demais.
      const state = app.jwt.sign({ sub: request.user.sub, returnUrl }, { expiresIn: '30m' });
      const url = getAuthorizationUrl(state);
      return { url };
    }
  );

  app.get<{ Querystring: CallbackQuery }>('/shopee/callback', async (request, reply) => {
    const { code, shop_id: shopIdRaw, state } = request.query;

    if (!code || !shopIdRaw || !state) {
      return reply.redirect(`${DEFAULT_RETURN_URL}?status=error&reason=missing_params`);
    }

    let userId: string;
    let returnUrl: string;
    try {
      const payload = app.jwt.verify<{ sub: string; returnUrl: string }>(state);
      userId = payload.sub;
      // Conferido de novo aqui: cobre states emitidos antes dessa validação.
      returnUrl = safeOAuthReturnUrl(payload.returnUrl, DEFAULT_RETURN_URL);
    } catch {
      return reply.redirect(`${DEFAULT_RETURN_URL}?status=error&reason=invalid_state`);
    }

    const shopId = Number(shopIdRaw);

    // Sem essa checagem, qualquer conta Lucrei que reconectasse a mesma loja
    // Shopee assumiria o dono automaticamente (upsert por shopeeShopId) - e
    // junto levaria todo o histórico de pedidos/lucro já sincronizado, sem o
    // dono atual saber ou aprovar. O dono atual precisa desconectar a loja
    // primeiro (em Configurações) antes dela poder ser reivindicada por
    // outra conta.
    const existingShop = await prisma.shop.findUnique({ where: { shopeeShopId: String(shopId) } });
    if (existingShop && existingShop.status === 'active' && existingShop.userId !== userId) {
      const currentOwner = await prisma.user.findUnique({ where: { id: existingShop.userId } });
      if (currentOwner) {
        await sendShopReconnectAttemptEmail(app, currentOwner.email, existingShop.shopName);
      }
      return reply.redirect(`${returnUrl}?status=error&reason=shop_taken`);
    }

    try {
      const token = await exchangeCodeForToken(code, shopId);
      const info = await getShopInfo(token.access_token, shopId);

      const shop = await prisma.shop.upsert({
        where: { shopeeShopId: String(shopId) },
        update: { userId, status: 'active', disconnectedAt: null, shopName: info.shop_name, region: info.region },
        create: {
          shopeeShopId: String(shopId),
          shopName: info.shop_name,
          region: info.region,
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

      const now = Date.now();
      await prisma.shopeeOAuthToken.upsert({
        where: { shopId: shop.id },
        update: {
          accessToken: encrypt(token.access_token),
          refreshToken: encrypt(token.refresh_token),
          accessTokenExpiresAt: new Date(now + token.expire_in * 1000),
          refreshTokenExpiresAt: new Date(now + 30 * 24 * 60 * 60 * 1000),
        },
        create: {
          shopId: shop.id,
          accessToken: encrypt(token.access_token),
          refreshToken: encrypt(token.refresh_token),
          accessTokenExpiresAt: new Date(now + token.expire_in * 1000),
          refreshTokenExpiresAt: new Date(now + 30 * 24 * 60 * 60 * 1000),
        },
      });

      // Dispara a primeira sincronização sozinho, sem esperar o usuário
      // achar e tocar em "Sincronizar agora" - ficava implícito demais que
      // conectar a loja não trazia nenhum pedido sozinho. Não segura o
      // redirect esperando terminar (uma loja com histórico grande demora);
      // o app já mostra o status via GET /shops/:shopId/sync normalmente.
      runShopSync(shop.id).catch((err) => app.log.error(err));

      return reply.redirect(`${returnUrl}?status=success`);
    } catch (err) {
      app.log.error(err);
      return reply.redirect(`${returnUrl}?status=error&reason=exchange_failed`);
    }
  });

  // Nome da rota ficou "/shopee/shops" por histórico, mas devolve as lojas
  // de QUALQUER marketplace conectado (Shopee e Mercado Livre) - manter uma
  // lista só é mais simples pro app do que separar por provider.
  app.get('/shopee/shops', { onRequest: [app.authenticate] }, async (request) => {
    const shops = await prisma.shop.findMany({
      where: { userId: request.user.sub },
      select: {
        id: true,
        shopName: true,
        status: true,
        connectedAt: true,
        disconnectedAt: true,
        provider: true,
        historyBackfillStatus: true,
        taxRatePercent: true,
        ifoodCommissionPercent: true,
        ifoodDeliveryBySeller: true,
        taxpayerType: true,
        syncStatus: true,
      },
    });
    return {
      shops: shops.map((s) => ({
        ...s,
        taxRatePercent: s.taxRatePercent != null ? Number(s.taxRatePercent) : null,
        ifoodCommissionPercent: s.ifoodCommissionPercent != null ? Number(s.ifoodCommissionPercent) : null,
      })),
    };
  });

  app.post<{ Params: { shopId: string } }>(
    '/shops/:shopId/disconnect',
    { onRequest: [app.authenticate] },
    async (request, reply) => {
      const shop = await prisma.shop.findFirst({
        where: { id: request.params.shopId, userId: request.user.sub },
      });
      if (!shop) return reply.status(404).send({ message: 'Loja não encontrada.' });

      // deleteMany não erra quando não acha nada - seguro chamar os dois
      // mesmo sabendo que só um vai ter linha de verdade, dependendo do
      // provider dessa loja.
      await prisma.shopeeOAuthToken.deleteMany({ where: { shopId: shop.id } });
      await prisma.mercadoLivreOAuthToken.deleteMany({ where: { shopId: shop.id } });
      await prisma.ifoodOAuthToken.deleteMany({ where: { shopId: shop.id } });
      await prisma.tiktokShopOAuthToken.deleteMany({ where: { shopId: shop.id } });
      await prisma.food99OAuthToken.deleteMany({ where: { shopId: shop.id } });
      const updated = await prisma.shop.update({
        where: { id: shop.id },
        data: { status: 'disconnected', disconnectedAt: new Date() },
      });

      return { id: updated.id, status: updated.status, disconnectedAt: updated.disconnectedAt };
    }
  );

  app.patch<{ Params: { shopId: string }; Body: { taxRatePercent: number | null } }>(
    '/shops/:shopId/tax-rate',
    {
      onRequest: [app.authenticate],
      schema: {
        body: {
          type: 'object',
          required: ['taxRatePercent'],
          properties: { taxRatePercent: { type: ['number', 'null'], minimum: 0, maximum: 100 } },
        },
      },
    },
    async (request, reply) => {
      const shop = await prisma.shop.findFirst({
        where: { id: request.params.shopId, userId: request.user.sub },
      });
      if (!shop) return reply.status(404).send({ message: 'Loja não encontrada.' });

      const updated = await prisma.shop.update({
        where: { id: shop.id },
        data: { taxRatePercent: request.body.taxRatePercent },
      });

      return { id: updated.id, taxRatePercent: updated.taxRatePercent != null ? Number(updated.taxRatePercent) : null };
    }
  );

  app.patch<{ Params: { shopId: string }; Body: { ifoodCommissionPercent: number | null } }>(
    '/shops/:shopId/ifood-commission',
    {
      onRequest: [app.authenticate],
      schema: {
        body: {
          type: 'object',
          required: ['ifoodCommissionPercent'],
          properties: { ifoodCommissionPercent: { type: ['number', 'null'], minimum: 0, maximum: 100 } },
        },
      },
    },
    async (request, reply) => {
      const shop = await prisma.shop.findFirst({
        where: { id: request.params.shopId, userId: request.user.sub },
      });
      if (!shop) return reply.status(404).send({ message: 'Loja não encontrada.' });

      const updated = await prisma.shop.update({
        where: { id: shop.id },
        data: { ifoodCommissionPercent: request.body.ifoodCommissionPercent },
      });

      return {
        id: updated.id,
        ifoodCommissionPercent: updated.ifoodCommissionPercent != null ? Number(updated.ifoodCommissionPercent) : null,
      };
    }
  );

  // Separado do endpoint de comissão acima porque o lojista pode trocar de
  // plano (Básico ↔ Entrega) sem alterar a %. Usado por ifood-service.ts
  // pra decidir se desconta o total.deliveryFee do pedido do lucro.
  app.patch<{ Params: { shopId: string }; Body: { ifoodDeliveryBySeller: boolean } }>(
    '/shops/:shopId/ifood-delivery-by-seller',
    {
      onRequest: [app.authenticate],
      schema: {
        body: {
          type: 'object',
          required: ['ifoodDeliveryBySeller'],
          properties: { ifoodDeliveryBySeller: { type: 'boolean' } },
        },
      },
    },
    async (request, reply) => {
      const shop = await prisma.shop.findFirst({
        where: { id: request.params.shopId, userId: request.user.sub },
      });
      if (!shop) return reply.status(404).send({ message: 'Loja não encontrada.' });

      const updated = await prisma.shop.update({
        where: { id: shop.id },
        data: { ifoodDeliveryBySeller: request.body.ifoodDeliveryBySeller },
      });

      return { id: updated.id, ifoodDeliveryBySeller: updated.ifoodDeliveryBySeller };
    }
  );

  app.patch<{ Params: { shopId: string }; Body: { taxpayerType: 'cnpj' | 'cpf' } }>(
    '/shops/:shopId/taxpayer-type',
    {
      onRequest: [app.authenticate],
      schema: {
        body: {
          type: 'object',
          required: ['taxpayerType'],
          properties: { taxpayerType: { type: 'string', enum: ['cnpj', 'cpf'] } },
        },
      },
    },
    async (request, reply) => {
      const shop = await prisma.shop.findFirst({
        where: { id: request.params.shopId, userId: request.user.sub },
      });
      if (!shop) return reply.status(404).send({ message: 'Loja não encontrada.' });

      const updated = await prisma.shop.update({
        where: { id: shop.id },
        data: { taxpayerType: request.body.taxpayerType },
      });

      return { id: updated.id, taxpayerType: updated.taxpayerType };
    }
  );

  // Captura o corpo bruto (só neste plugin, não afeta o resto do app) — a
  // assinatura do push da Shopee é calculada sobre a string exata do body.
  // Precisa registrar "application/json" explicitamente além do "*": o
  // Fastify já tem um parser padrão pra esse tipo específico, que tem
  // prioridade sobre um catch-all e não preenche o rawBody.
  const captureRawBody = (req: RequestWithRawBody, body: unknown, done: (err: Error | null, body?: unknown) => void) => {
    const text = body as string;
    req.rawBody = text;
    try {
      done(null, text.length > 0 ? JSON.parse(text) : {});
    } catch {
      done(null, {});
    }
  };
  app.addContentTypeParser('application/json', { parseAs: 'string' }, captureRawBody);
  app.addContentTypeParser('*', { parseAs: 'string' }, captureRawBody);

  app.post<{ Body: PushBody }>('/shopee/push', async (request, reply) => {
    const partnerKey = process.env.SHOPEE_LIVE_PUSH_PARTNER_KEY;
    if (!partnerKey) {
      app.log.error('SHOPEE_LIVE_PUSH_PARTNER_KEY não configurada — recusando push da Shopee.');
      return reply.status(500).send({ message: 'Servidor não configurado para validar pushes.' });
    }

    const pushUrl = `${process.env.PUBLIC_APP_URL || ''}/shopee/push`;
    const rawBody = (request as RequestWithRawBody).rawBody ?? '';
    const expected = crypto.createHmac('sha256', partnerKey).update(`${pushUrl}|${rawBody}`).digest('hex');
    const provided = request.headers.authorization ?? '';
    const signatureValid =
      expected.length === provided.length && crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(provided));

    if (!signatureValid) {
      app.log.warn('Assinatura inválida no push da Shopee.');
      return reply.status(401).send({ message: 'Assinatura inválida.' });
    }

    const { code, shop_id: shopeeShopId, data } = request.body;

    if (code === SHOP_AUTHORIZATION_CANCELED_PUSH_CODE && shopeeShopId) {
      const shop = await prisma.shop.findUnique({ where: { shopeeShopId: String(shopeeShopId) } });
      if (shop) {
        await prisma.shopeeOAuthToken.deleteMany({ where: { shopId: shop.id } });
        await prisma.shop.update({
          where: { id: shop.id },
          data: { status: 'disconnected', disconnectedAt: new Date() },
        });
      }
    } else if (code === ORDER_STATUS_PUSH_CODE && shopeeShopId) {
      const orderSn = data?.ordersn ?? data?.order_sn;
      const status = data?.status ?? data?.order_status;

      if (orderSn && status) {
        const shop = await prisma.shop.findUnique({ where: { shopeeShopId: String(shopeeShopId) } });
        // Conta bloqueada (pagamento atrasado / limite de vendas depois da
        // carência) não processa o push - mas ainda responde 200 lá embaixo,
        // senão a Shopee fica reenviando pra sempre. O sync periódico pega
        // esses pedidos de volta depois do pagamento/upgrade. Falha ao
        // checar não pode derrubar a resposta do push.
        const blocked = shop
          ? await isSyncBlockedCached(shop.userId).catch((err) => {
              app.log.error(err);
              return false;
            })
          : false;
        if (shop && !blocked) {
          // Alimenta a previsão de lucro do Início (contagem de pedidos
          // recém-comprados) pra QUALQUER status, não só concluído - nunca
          // deixa isso atrapalhar/atrasar a resposta pra Shopee nem o fluxo
          // de sincronização de verdade abaixo.
          trackRecentOrderEvent(shop.id, orderSn, status).catch((err) => app.log.error(err));

          if (isEligibleShopeeStatus(status)) {
            // Sincroniza assim que QUALQUER status de venda de verdade chega
            // (não só COMPLETED mais - ver isEligibleShopeeStatus) - não
            // deixa a Shopee esperando o pedido inteiro ser processado e a
            // notificação ser enviada — responde 200 e termina em segundo
            // plano. syncOneOrder já manda a notificação sozinho quando o
            // status for COMPLETED (ver notifyOrderCompletedIfNeeded dentro
            // de processOrder).
            syncOneOrder(shop.id, orderSn, status).catch((err) => app.log.error(err));
          } else if (SHOPEE_CANCELLED_STATUSES.has(status)) {
            // Pedido cancelado antes de concluir - se já tínhamos
            // sincronizado como venda (status anterior elegível), remove na
            // hora em vez de esperar o próximo sync periódico retirar.
            prisma.order
              .deleteMany({ where: { shopId: shop.id, shopeeOrderSn: orderSn } })
              .catch((err) => app.log.error(err));
          }
        }
      }
    } else if (code !== undefined && code !== SHOP_AUTHORIZATION_CANCELED_PUSH_CODE) {
      app.log.info({ pushCode: code, pushBody: request.body }, 'Push da Shopee com code não tratado.');
    }

    return reply.send({});
  });
}
