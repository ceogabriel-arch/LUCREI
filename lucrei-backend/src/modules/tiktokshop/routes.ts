import type { FastifyInstance } from 'fastify';

import { consumeOAuthState, createPendingConnection, signOAuthState, withQuery } from '../../lib/marketplace-connection';
import { safeOAuthReturnUrl } from '../../lib/oauth-return-url';
import { prisma } from '../../lib/prisma';
import { exchangeCodeForToken, getAuthorizationUrl, getAuthorizedShops } from '../../tiktokshop-client';
import { buildTiktokShopConnectionPayload, linkTiktokShop } from './link';

type AuthorizeUrlQuery = {
  returnUrl?: string;
  // "finalize" = app novo (ver lib/marketplace-connection.ts).
  flow?: string;
};

// Nomes dos parâmetros de volta não confirmados contra uma autorização real:
// a documentação fala em "code" + "state", mas bibliotecas de terceiros usam
// "auth_code" e o fluxo antigo manda "tts_state" - aceita os três.
type CallbackQuery = {
  code?: string;
  auth_code?: string;
  state?: string;
  tts_state?: string;
  error?: string;
};

const DEFAULT_RETURN_URL = `${process.env.APP_SCHEME || 'lucreimobile'}://tiktokshop-connected`;

// Espelha mercadolivreRoutes (modules/mercadolivre/routes.ts) - mesmo padrão
// de state JWT, proteção "shop_taken" e consumo de trial. Sem rota de webhook
// por enquanto: o recebimento de pedido é pelo sync periódico (watchdog), igual
// o Mercado Livre antes de ter webhook.
export async function tiktokshopRoutes(app: FastifyInstance) {
  app.get<{ Querystring: AuthorizeUrlQuery }>(
    '/tiktokshop/authorize-url',
    { onRequest: [app.authenticate] },
    async (request, reply) => {
      const user = await prisma.user.findUnique({ where: { id: request.user.sub }, include: { plan: true } });
      const integrationsLimit = user?.plan?.integrationsLimit ?? null;

      if (integrationsLimit != null) {
        // Contado POR marketplace, não no total - mesmo critério de
        // shopee/mercadolivre (ver comentário equivalente nas duas rotas).
        const activeShops = await prisma.shop.count({
          where: { userId: request.user.sub, status: 'active', provider: 'tiktok_shop' },
        });
        if (activeShops >= integrationsLimit) {
          return reply.status(403).send({
            message:
              `Seu plano ${user?.plan?.name ?? ''} permite conectar até ${integrationsLimit} loja${integrationsLimit === 1 ? '' : 's'} TikTok Shop. ` +
              'Faça upgrade pra um plano com mais integrações pra conectar outra loja TikTok Shop.',
            code: 'integrations_limit_reached',
          });
        }
      }

      // Só destinos do próprio app - ver lib/oauth-return-url.ts.
      const returnUrl = safeOAuthReturnUrl(request.query.returnUrl, DEFAULT_RETURN_URL);
      const state = signOAuthState(app.jwt, {
        userId: request.user.sub,
        returnUrl,
        marketplace: 'tiktok_shop',
        finalize: request.query.flow === 'finalize',
      });
      const url = getAuthorizationUrl(state);
      return { url };
    }
  );

  app.get<{ Querystring: CallbackQuery }>('/tiktokshop/callback', async (request, reply) => {
    const code = request.query.code || request.query.auth_code;
    const state = request.query.state || request.query.tts_state;

    if (!code || !state) {
      const reason = request.query.error ? 'denied' : 'missing_params';
      return reply.redirect(`${DEFAULT_RETURN_URL}?status=error&reason=${reason}`);
    }

    // Vence em 15min e só vale uma vez - ver lib/marketplace-connection.ts.
    const consumed = await consumeOAuthState(app.jwt, state, 'tiktok_shop', DEFAULT_RETURN_URL);
    if (!consumed) {
      return reply.redirect(`${DEFAULT_RETURN_URL}?status=error&reason=invalid_state`);
    }
    const { userId, returnUrl } = consumed;

    try {
      const token = await exchangeCodeForToken(code);
      const shops = await getAuthorizedShops(token.access_token);
      // Uma autorização pode cobrir lojas de vários países - o Lucrei só
      // trabalha com o Brasil, então prefere a loja BR e cai pra primeira só
      // se nenhuma vier marcada assim.
      const authorizedShop = shops.find((s) => s.region?.toUpperCase() === 'BR') ?? shops[0];
      if (!authorizedShop) {
        return reply.redirect(`${returnUrl}?status=error&reason=no_shop`);
      }
      const payload = buildTiktokShopConnectionPayload(token, authorizedShop);

      if (consumed.finalize) {
        // Fluxo novo: só vincula em POST /shops/connections/finalize, logado
        // na conta que iniciou a conexão. Nenhum token vai na URL.
        const finalizeCode = await createPendingConnection(userId, 'tiktok_shop', payload);
        return reply.redirect(withQuery(returnUrl, { status: 'pending', code: finalizeCode }));
      }

      // Fluxo antigo (apps que ainda não pedem flow=finalize) - ver
      // LEGACY_DIRECT_LINK_ENABLED.
      const result = await linkTiktokShop(app, userId, payload);
      if (result.status === 'shop_taken') {
        return reply.redirect(`${returnUrl}?status=error&reason=shop_taken`);
      }
      return reply.redirect(`${returnUrl}?status=success`);
    } catch (err) {
      app.log.error(err);
      return reply.redirect(`${returnUrl}?status=error&reason=exchange_failed`);
    }
  });
}
