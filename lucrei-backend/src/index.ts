import fsSync from 'node:fs';
import path from 'node:path';

import 'dotenv/config';
import compress from '@fastify/compress';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import jwt from '@fastify/jwt';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import staticFiles from '@fastify/static';
import Fastify, { type FastifyError } from 'fastify';

import { prisma } from './lib/prisma';
import { redactUrlSecrets } from './lib/log-redact';
import { resolvePublicAssetPath } from './lib/static-path';
import { isSessionTokenAccepted } from './lib/session-token';
import { startCanceledSubscriptionExpiryWatchdog } from './lib/canceled-subscription-expiry-watchdog';
import { startHypercashExpiryWatchdog } from './lib/hypercash-expiry-watchdog';
import { startPaidPeriodExpiryWatchdog } from './lib/paid-period-expiry';
import { startIfoodPollWatchdog } from './lib/ifood-poll-watchdog';
import { startFood99FinancialWatchdog } from './lib/food99-financial-watchdog';
import { startShopSyncWatchdog } from './lib/shop-sync-watchdog';
import { startSyncWatchdog } from './lib/sync-watchdog';
import { startTrialExpiryWatchdog } from './lib/trial-expiry-watchdog';
import { adminRoutes } from './modules/admin/routes';
import { announcementsRoutes } from './modules/announcements/routes';
import { appleIapRoutes } from './modules/apple-iap/routes';
import { authRoutes } from './modules/auth/routes';
import { billingRoutes } from './modules/billing/routes';
import { labelRoutes } from './modules/labels/routes';
import { legalRoutes } from './modules/legal/routes';
import { orderRoutes } from './modules/orders/routes';
import { orderForecastRoutes } from './modules/order-forecast/routes';
import { passwordResetRoutes } from './modules/password-reset/routes';
import { emailVerificationRoutes } from './modules/email-verification/routes';
import { plansRoutes } from './modules/plans/routes';
import { productRoutes } from './modules/products/routes';
import { productImageProxyRoutes } from './modules/products/image-proxy';
import { rewardsRoutes } from './modules/rewards/routes';
import { shopRoutes } from './modules/shops/routes';
import { ifoodRoutes } from './modules/ifood/routes';
import { food99Routes } from './modules/food99/routes';
import { marketplacesRoutes } from './modules/marketplaces/routes';
import { mercadolivreRoutes } from './modules/mercadolivre/routes';
import { tiktokshopRoutes } from './modules/tiktokshop/routes';
import { summaryRoutes } from './modules/summary/routes';
import { syncRoutes } from './modules/sync/routes';

// Railway coloca a API atrás de um proxy - sem isso, request.ip volta sempre
// o IP interno do proxy (o mesmo pra todo mundo), o que quebraria o rate
// limit por IP abaixo.
const app = Fastify({
  logger: {
    serializers: {
      // Mesmos campos do serializer padrão do Fastify, só com a query string
      // sem segredos (token de redefinição de senha, code/state de OAuth) -
      // ver lib/log-redact.ts.
      req(request) {
        return {
          method: request.method,
          url: redactUrlSecrets(request.url),
          host: request.host,
          remoteAddress: request.ip,
          remotePort: request.socket?.remotePort,
        };
      },
    },
  },
  trustProxy: true,
});

async function main() {
  if (!process.env.JWT_SECRET) {
    throw new Error('JWT_SECRET não configurado no .env');
  }

  // O default do @fastify/cors (v11) pra "methods" é só 'GET,HEAD,POST' -
  // qualquer PATCH/PUT/DELETE chamado da web (não do app nativo, que não faz
  // preflight) falhava no preflight OPTIONS com "Method X is not allowed by
  // Access-Control-Allow-Methods", sem nenhum log do lado do servidor (o
  // navegador bloqueia antes da requisição de verdade sair). Encontrado ao
  // vivo testando "Meta diária de lucro" (PATCH) pela web - mas o mesmo bug
  // já afetava "Alterar nome" (PATCH /auth/me) antes disso, só não tinha
  // sido notado.
  await app.register(cors, { origin: true, methods: ['GET', 'HEAD', 'POST', 'PATCH', 'PUT', 'DELETE'] });
  // Cabeçalhos básicos de segurança (X-Frame-Options, X-Content-Type-Options,
  // Referrer-Policy etc.) - nenhum existia antes. CSP desligado de propósito:
  // o padrão do helmet é restritivo e bloquearia o script do Google Sign-In
  // (accounts.google.com/gsi/client) e do Sentry sem eu conseguir testar ao
  // vivo contra produção - escrever uma CSP sob medida fica pra depois, com
  // tempo pra validar cada origem externa que o site carrega. COOP também
  // desligado: o padrão do helmet (same-origin) é incompatível com o popup
  // de login do Google, que precisa de postMessage entre janelas de origens
  // diferentes pra devolver o resultado do login. CORP também desligado
  // pelo mesmo motivo de fundo: essa API é chamada entre origens de
  // propósito (app.lucreiapp.com chamando lucrei-production-....railway.app,
  // domínios diferentes) - o padrão do helmet ('same-origin') é pensado pra
  // API que só serve o próprio front, não o nosso caso.
  await app.register(helmet, {
    contentSecurityPolicy: false,
    crossOriginOpenerPolicy: false,
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: false,
  });
  // Achado depois de trocar o zstd por br/gzip/deflate: o problema não era
  // zstd - QUALQUER compressão (br OU gzip) devolve Content-Encoding e
  // Content-Length corretos só que corpo vazio, especificamente nas rotas
  // /termos e /privacidade (as outras duas rotas legais, mais curtas,
  // comprimem normal - reproduzido de forma 100% determinística, não é
  // flutuação de rede). Comprimir esses mesmos arquivos localmente com
  // zlib puro funciona sem erro, então a causa real ainda não está clara -
  // pode afetar outras respostas grandes o bastante em produção, não só
  // essas duas páginas. Desativa a compressão de resposta inteira até
  // investigar direito (mantém a descompressão de request ligada, caso
  // algum webhook mande corpo comprimido).
  await app.register(compress, { global: true, globalCompression: false });
  await app.register(jwt, { secret: process.env.JWT_SECRET });
  // Limite generoso: etiquetas em PDF costumam ter várias páginas (um pedido
  // por página) quando o vendedor baixa um lote inteiro da Shopee de uma vez.
  await app.register(multipart, { limits: { fileSize: 25 * 1024 * 1024 } });
  // Limite geral (por IP) contra abuso/DoS; rotas de login/cadastro/reset têm
  // limites bem mais apertados registrados junto com cada rota.
  await app.register(rateLimit, {
    global: true,
    max: 300,
    timeWindow: '1 minute',
    errorResponseBuilder: (_req, context) => {
      const err = new Error('Muitas tentativas. Aguarde um pouco e tente de novo.') as FastifyError;
      err.statusCode = context.statusCode;
      return err;
    },
  });

  app.decorate('authenticate', async (request, reply) => {
    try {
      await request.jwtVerify();
      // "tv" (token version) precisa bater com o valor atual do usuário -
      // trocar a senha incrementa tokenVersion e derruba qualquer token
      // emitido antes disso, mesmo que ele ainda não tenha expirado. Token
      // sem "exp" (sessão antiga) só vale até LEGACY_TOKEN_CUTOFF - ver
      // lib/session-token.ts.
      const user = await prisma.user.findUnique({
        where: { id: request.user.sub },
        select: { tokenVersion: true },
      });
      if (!isSessionTokenAccepted(request.user, user?.tokenVersion ?? null)) {
        return reply.status(401).send({ message: 'Sessão expirada, faça login novamente.' });
      }
    } catch (err) {
      reply.send(err);
    }
  });

  // Sem isso, qualquer exceção não tratada (ex: banco fora do ar) vaza a
  // mensagem crua do erro (stack, host do banco etc.) direto pro cliente -
  // Fastify não esconde isso sozinho por padrão.
  app.setErrorHandler((error: FastifyError, _request, reply) => {
    app.log.error(error);
    if (error.validation) {
      return reply.status(400).send({ message: 'Dados inválidos.' });
    }
    const statusCode = error.statusCode ?? 500;
    if (statusCode < 500) {
      return reply.status(statusCode).send({ message: error.message });
    }
    return reply.status(500).send({ message: 'Algo deu errado no servidor. Tente novamente em instantes.' });
  });

  app.get('/health', async () => ({ status: 'ok' }));

  // Serve o .br/.gz pré-gerado (ver scripts/compress-public-assets.js) pro
  // bundle JS/CSS do web build, quando existir e o navegador aceitar. Não
  // usa @fastify/compress pra isso de propósito: a compressão AO VIVO desse
  // pacote (@fastify/compress 9.2.1) devolve corpo vazio em qualquer
  // resposta grande no Node 24 (fastify/fastify-compress#393, reproduzido
  // aqui mesmo) - path separado e pré-computado evita esse bug de vez.
  app.addHook('onRequest', async (request, reply) => {
    const url = request.raw.url?.split('?')[0] ?? '';
    if (!url.includes('/_expo/static/') || !/\.(js|css)$/.test(url)) return;

    // Nunca deixa sair de public/ (ver lib/static-path.ts); URL inválida cai
    // no @fastify/static abaixo, que já recusa sozinho.
    const filePath = resolvePublicAssetPath(path.join(__dirname, '..', 'public'), url);
    if (!filePath) return;
    const acceptEncoding = request.headers['accept-encoding'] ?? '';
    const contentType = url.endsWith('.css') ? 'text/css; charset=utf-8' : 'application/javascript; charset=utf-8';

    for (const [encoding, ext] of [
      ['br', '.br'],
      ['gzip', '.gz'],
    ] as const) {
      if (!acceptEncoding.includes(encoding)) continue;
      const compressedPath = `${filePath}${ext}`;
      if (!fsSync.existsSync(compressedPath)) continue;
      reply
        .header('Content-Encoding', encoding)
        .header('Vary', 'Accept-Encoding')
        .header('Cache-Control', 'public, max-age=31536000, immutable')
        .type(contentType)
        .send(fsSync.createReadStream(compressedPath));
      return reply;
    }
  });

  await app.register(staticFiles, {
    root: path.join(__dirname, '..', 'public'),
    cacheControl: true,
    setHeaders: (res, filePath) => {
      // Expo web build hashes filenames under _expo/static AND assets/ (ex:
      // lucrei-logo.046186b7334eb35455b559dff23c8ae7.png) - ambos são
      // seguros pra cache eterno. Só "assets" sozinho pegava "no-cache"
      // antes, fazendo o navegador revalidar ícones que nunca mudam
      // (o nome muda, não o conteúdo do arquivo).
      if (filePath.includes(`${path.sep}_expo${path.sep}static${path.sep}`) || filePath.includes(`${path.sep}assets${path.sep}`)) {
        res.header('Cache-Control', 'public, max-age=31536000, immutable');
      } else {
        res.header('Cache-Control', 'no-cache');
      }
    },
  });

  for (const route of ['pedidos', 'produtos', 'relatorios', 'etiquetas', 'configuracoes', 'shopee-connected', 'mercadolivre-connected', 'tiktokshop-connected', 'planos', 'precificador', 'admin']) {
    app.get(`/${route}`, (_req, reply) => reply.sendFile(`${route}.html`));
  }

  await app.register(authRoutes);
  await app.register(shopRoutes);
  await app.register(mercadolivreRoutes);
  await app.register(ifoodRoutes);
  await app.register(tiktokshopRoutes);
  await app.register(food99Routes);
  await app.register(marketplacesRoutes);
  await app.register(syncRoutes);
  await app.register(productRoutes);
  await app.register(productImageProxyRoutes);
  await app.register(summaryRoutes);
  await app.register(orderRoutes);
  await app.register(orderForecastRoutes);
  await app.register(labelRoutes);
  await app.register(plansRoutes);
  await app.register(legalRoutes);
  await app.register(passwordResetRoutes);
  await app.register(emailVerificationRoutes);
  await app.register(billingRoutes);
  await app.register(appleIapRoutes);
  await app.register(rewardsRoutes);
  await app.register(adminRoutes);
  await app.register(announcementsRoutes);

  const port = Number(process.env.PORT ?? 3000);
  await app.listen({ port, host: '0.0.0.0' });

  // Destrava sozinho qualquer sincronização/backfill que ficou presa em
  // "rodando" - acontece quando um deploy reinicia o processo no meio de
  // uma sincronização (já vimos uma loja real travada 7 dias por isso, sem
  // ninguém notar). Ver sync-watchdog.ts.
  startSyncWatchdog(app.log);

  // Rede de segurança contra o push da Shopee/Mercado Livre falhar sem
  // ninguém perceber (achado ao vivo: 3 dias sem pedido novo pra uma loja
  // real) - sincroniza sozinho qualquer loja ativa parada há tempo demais,
  // sem depender do push nem de a pessoa abrir o app. Ver shop-sync-watchdog.ts.
  startShopSyncWatchdog(app.log);

  // A iFood não tem push/webhook de pedido - sem isso, nenhuma loja iFood
  // jamais saberia de pedido novo. Ver ifood-poll-watchdog.ts.
  startIfoodPollWatchdog(app.log);

  // A 99Food empurra pedido por webhook (diferente de iFood), mas não manda
  // a comissão/repasse real junto - só por uma consulta financeira separada,
  // por período. Esse watchdog busca e aplica essa comissão nos pedidos já
  // recebidos pelo webhook. Ver food99-financial-watchdog.ts.
  startFood99FinancialWatchdog(app.log);

  // Expira sozinho link de pagamento da HyperCash pendente havia mais de
  // 24h - evita um link abandonado continuar valendo pra sempre com o
  // preço de quando foi gerado. Ver hypercash-expiry-watchdog.ts.
  startHypercashExpiryWatchdog(app.log);

  // Marca sozinho como 'past_due' quem o teste grátis já acabou e nunca
  // chegou a assinar de verdade - sem isso o acesso ficava liberado pra
  // sempre, já que nada mais troca subscriptionStatus fora de
  // /plans/select. Ver trial-expiry-watchdog.ts.
  startTrialExpiryWatchdog(app.log);

  // Marca sozinho como 'past_due' quem cancelou a assinatura E já passou do
  // fim do período que tinha pago - sem isso, 'canceled' nunca bloqueava
  // acesso (getSubscriptionAccessStatus só reage a 'past_due'), liberado pra
  // sempre depois de cancelar. Ver canceled-subscription-expiry-watchdog.ts.
  startCanceledSubscriptionExpiryWatchdog(app.log);

  // Marca sozinho como 'past_due' quem tem assinatura 'active' mas o mês
  // pago já acabou (+2 dias de folga) sem renovação confirmada - antes o
  // acesso só caía se a HyperCash avisasse, e uma conta que pagou só a 1ª
  // mensalidade continuou liberada semanas depois. Ver paid-period-expiry.ts.
  startPaidPeriodExpiryWatchdog(app);
}

main().catch((err) => {
  app.log.error(err);
  process.exit(1);
});
