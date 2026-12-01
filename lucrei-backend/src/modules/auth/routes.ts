import bcrypt from 'bcryptjs';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { OAuth2Client } from 'google-auth-library';
import type { JWTVerifyGetKey } from 'jose' with { 'resolution-mode': 'import' };

import {
  linkProviderToExistingUser,
  shouldMarkVerifiedOnProviderLogin,
  unusablePasswordHash,
} from '../../lib/account-linking';
import { sendEmailVerificationEmail } from '../../lib/email';
import { normalizeBrazilianPhone, PHONE_INVALID_MESSAGE } from '../../lib/phone';
import { prisma } from '../../lib/prisma';
import { sendPushNotification } from '../../lib/push-notifications';
import { getOrdersThisMonth } from '../../lib/sales-usage';
import { shouldRefreshSessionToken, signSessionToken } from '../../lib/session-token';
import { reconcileHypercashSubscription, reconcileMercadoPagoSubscription } from '../../lib/subscription-sync';
import { warnIfTrialEndingSoon } from '../../lib/trial-warning';
import * as mercadopago from '../../mercadopago-client';
import { buildVerifyEmailLink, newEmailVerificationToken } from '../email-verification/verification';
import { serializeUser, userWithPlan } from '../plans/serialize-user';
import { computeShopSummary } from '../summary/routes';

const deleteAccountSchema = {
  type: 'object',
  properties: {
    // Ausente pra contas Google sem senha de verdade (ver User.hasPassword).
    password: { type: 'string', minLength: 1 },
  },
} as const;

type DeleteAccountBody = { password?: string };

const googleAuthSchema = {
  type: 'object',
  required: ['idToken'],
  properties: {
    idToken: { type: 'string', minLength: 1 },
  },
} as const;

type GoogleAuthBody = { idToken: string };

const googleClient = new OAuth2Client();
const GOOGLE_AUDIENCES = [
  process.env.GOOGLE_ANDROID_CLIENT_ID,
  process.env.GOOGLE_IOS_CLIENT_ID,
  process.env.GOOGLE_WEB_CLIENT_ID,
].filter((id): id is string => Boolean(id));

const appleAuthSchema = {
  type: 'object',
  required: ['identityToken'],
  properties: {
    identityToken: { type: 'string', minLength: 1 },
    // A Apple só devolve o nome na resposta do app, na primeira autorização
    // de cada conta - não vem de novo no token em logins seguintes (ao
    // contrário do e-mail, que o token sempre traz). Por isso o cliente
    // manda separado, só quando tiver.
    fullName: { type: 'string' },
  },
} as const;

type AppleAuthBody = { identityToken: string; fullName?: string };

// "jose" é ESM-only (não dá pra importar estático num projeto CommonJS como
// esse, ver package.json "type") - import() dinâmico carregado uma vez só e
// reaproveitado, mesmo princípio do googleClient acima. createRemoteJWKSet já
// cuida de buscar e cachear as chaves públicas da Apple sozinho.
// com.lucreiapp.mobile é o app nativo iOS; com.lucreiapp.web é o Services ID
// usado pelo "Sign in with Apple JS" no login web (ver apple-signin-button-web.tsx).
const APPLE_AUDIENCES = ['com.lucreiapp.mobile', 'com.lucreiapp.web'];
let appleJwksPromise: Promise<JWTVerifyGetKey> | null = null;
function getAppleJWKS(): Promise<JWTVerifyGetKey> {
  appleJwksPromise ??= import('jose').then(({ createRemoteJWKSet }) =>
    createRemoteJWKSet(new URL('https://appleid.apple.com/auth/keys'))
  );
  return appleJwksPromise;
}

const credentialsSchema = {
  type: 'object',
  required: ['email', 'password'],
  properties: {
    email: { type: 'string', format: 'email' },
    password: { type: 'string', minLength: 6 },
  },
} as const;

const signupSchema = {
  type: 'object',
  required: ['name', 'email', 'password'],
  properties: {
    name: { type: 'string', minLength: 1 },
    email: { type: 'string', format: 'email' },
    password: { type: 'string', minLength: 6 },
    // Opcional de propósito: o app iOS (Apple não aceita exigir telefone pra
    // criar conta, guideline 5.1.1) e builds antigos do Android não mandam.
    // Quando vem, precisa ser válido (ver normalizeBrazilianPhone).
    phone: { type: 'string' },
  },
} as const;

// Nome e/ou WhatsApp - pelo menos um dos dois. Builds antigos só mandam
// { name } e continuam funcionando igual. phone: null apaga o número.
const updateMeSchema = {
  type: 'object',
  anyOf: [{ required: ['name'] }, { required: ['phone'] }],
  properties: {
    name: { type: 'string', minLength: 1 },
    phone: { type: ['string', 'null'] },
  },
} as const;

// null limpa a meta (desativa a notificação de "Meta batida") - por isso o
// campo aceita number OU null, não dá pra só validar como number.
const updateDailyGoalSchema = {
  type: 'object',
  required: ['dailyProfitGoal'],
  properties: {
    dailyProfitGoal: { type: ['number', 'null'], minimum: 0 },
  },
} as const;

type UpdateDailyGoalBody = { dailyProfitGoal: number | null };

const changePasswordSchema = {
  type: 'object',
  required: ['newPassword'],
  properties: {
    // Ausente pra contas Google que nunca tiveram senha de verdade (ver
    // User.hasPassword) - não tem "senha atual" pra confirmar nesse caso.
    currentPassword: { type: 'string', minLength: 1 },
    newPassword: { type: 'string', minLength: 6 },
  },
} as const;

const pushTokenSchema = {
  type: 'object',
  required: ['token'],
  properties: {
    token: { type: 'string', minLength: 1 },
  },
} as const;

// Por IP + e-mail, não só IP: evita bloquear todo mundo de uma rede
// compartilhada (NAT de empresa/escola) por causa de uma conta só sendo
// atacada, e ainda impede alguém martelar senha numa conta específica.
function loginRateLimitKey(request: FastifyRequest) {
  const email = (request.body as Partial<Credentials> | undefined)?.email?.trim().toLowerCase() ?? '';
  return `${request.ip}:${email}`;
}

// Trocar senha / excluir conta conferem a senha atual - sem limite próprio,
// quem pegasse um token de sessão (aparelho destravado, token vazado)
// conseguia chutar a senha atual ~300x/min (só o limite geral) pra depois
// trocá-la e tomar a conta de vez. Por conta, não só IP.
const sensitiveAccountActionRateLimit = {
  max: 10,
  timeWindow: '15 minutes',
  hook: 'preHandler' as const,
  keyGenerator: (request: FastifyRequest) => `account-action:${request.user?.sub ?? request.ip}`,
};

type Credentials = { email: string; password: string };
type SignupBody = { name: string; email: string; password: string; phone?: string };
type UpdateMeBody = { name?: string; phone?: string | null };
type ChangePasswordBody = { currentPassword?: string; newPassword: string };
type PushTokenBody = { token: string };

export async function authRoutes(app: FastifyInstance) {
  app.post<{ Body: SignupBody }>(
    '/auth/signup',
    { schema: { body: signupSchema }, config: { rateLimit: { max: 5, timeWindow: '1 hour' } } },
    async (request, reply) => {
      const { name, password } = request.body;
      const email = request.body.email.trim().toLowerCase();

      let phone: string | null = null;
      if (request.body.phone != null && request.body.phone.trim() !== '') {
        phone = normalizeBrazilianPhone(request.body.phone);
        if (!phone) {
          return reply.status(400).send({ message: PHONE_INVALID_MESSAGE });
        }
      }

      const existing = await prisma.user.findUnique({ where: { email } });
      if (existing) {
        return reply.status(409).send({ message: 'E-mail já cadastrado.' });
      }

      const passwordHash = await bcrypt.hash(password, 10);
      // Cadastro por senha não prova que a pessoa é dona do e-mail - nasce
      // com emailVerifiedAt null e recebe o "Confirme seu e-mail". Login não
      // depende disso (ver modules/email-verification).
      const verification = newEmailVerificationToken();
      const user = await prisma.user.create({
        data: { name, email, passwordHash, phone, ...verification.data },
        include: userWithPlan,
      });

      // Sem await: o cadastro não pode ficar esperando o envio do e-mail
      // (nem falhar por causa dele) - dá pra reenviar pelo app.
      sendEmailVerificationEmail(app, user.email, buildVerifyEmailLink(request.headers.host, verification.rawToken)).catch(
        (err) => app.log.error(err)
      );

      const token = signSessionToken(app, user);
      return reply.status(201).send({ token, user: await serializeUser(user) });
    }
  );

  app.post<{ Body: Credentials }>(
    '/auth/login',
    {
      schema: { body: credentialsSchema },
      // hook: 'preHandler' porque o padrão (onRequest) roda antes do corpo
      // da requisição ser parseado - o keyGenerator precisa ler o e-mail.
      config: { rateLimit: { max: 8, timeWindow: '10 minutes', hook: 'preHandler', keyGenerator: loginRateLimitKey } },
    },
    async (request, reply) => {
      const { password } = request.body;
      const email = request.body.email.trim().toLowerCase();

      const user = await prisma.user.findUnique({ where: { email }, include: userWithPlan });
      if (!user) {
        return reply.status(401).send({ message: 'E-mail ou senha inválidos.' });
      }

      const valid = await bcrypt.compare(password, user.passwordHash);
      if (!valid) {
        return reply.status(401).send({ message: 'E-mail ou senha inválidos.' });
      }

      const token = signSessionToken(app, user);
      return reply.send({ token, user: await serializeUser(user) });
    }
  );

  app.post<{ Body: GoogleAuthBody }>(
    '/auth/google',
    { schema: { body: googleAuthSchema }, config: { rateLimit: { max: 20, timeWindow: '10 minutes' } } },
    async (request, reply) => {
      let payload;
      try {
        const ticket = await googleClient.verifyIdToken({
          idToken: request.body.idToken,
          audience: GOOGLE_AUDIENCES,
        });
        payload = ticket.getPayload();
      } catch (err) {
        app.log.error(err);
        return reply.status(401).send({ message: 'Token do Google inválido.' });
      }

      if (!payload?.sub || !payload.email) {
        return reply.status(401).send({ message: 'Token do Google inválido.' });
      }
      // Sem isso, um e-mail não verificado no lado do Google (acontece em
      // certas contas corporativas/Workspace) seria suficiente pra vincular
      // automaticamente numa conta existente criada por senha logo abaixo -
      // um jeito clássico de sequestrar a conta de outra pessoa.
      if (!payload.email_verified) {
        return reply.status(401).send({ message: 'E-mail do Google não verificado.' });
      }

      const googleId = payload.sub;
      const email = payload.email.trim().toLowerCase();

      let user = await prisma.user.findUnique({ where: { googleId }, include: userWithPlan });

      if (!user) {
        // Já existe conta com esse e-mail criada por senha - vincula em vez
        // de criar duplicada. Se essa conta nunca confirmou o e-mail, a senha
        // dela é invalidada no vínculo (ver lib/account-linking.ts).
        const existing = await prisma.user.findUnique({ where: { email }, include: userWithPlan });
        if (existing) {
          user = await linkProviderToExistingUser(existing, { googleId });
        } else {
          user = await prisma.user.create({
            data: {
              email,
              name: payload.name || email,
              passwordHash: await unusablePasswordHash(),
              googleId,
              hasPassword: false,
              emailVerifiedAt: new Date(),
            },
            include: userWithPlan,
          });
        }
      } else if (shouldMarkVerifiedOnProviderLogin(user, email)) {
        user = await prisma.user.update({
          where: { id: user.id },
          data: { emailVerifiedAt: new Date() },
          include: userWithPlan,
        });
      }

      const token = signSessionToken(app, user);
      return reply.send({ token, user: await serializeUser(user) });
    }
  );

  app.post<{ Body: AppleAuthBody }>(
    '/auth/apple',
    { schema: { body: appleAuthSchema }, config: { rateLimit: { max: 20, timeWindow: '10 minutes' } } },
    async (request, reply) => {
      let payload;
      try {
        const { jwtVerify } = await import('jose');
        const jwks = await getAppleJWKS();
        const { payload: verified } = await jwtVerify(request.body.identityToken, jwks, {
          issuer: 'https://appleid.apple.com',
          audience: APPLE_AUDIENCES,
        });
        payload = verified;
      } catch (err) {
        app.log.error(err);
        return reply.status(401).send({ message: 'Token da Apple inválido.' });
      }

      if (!payload.sub) {
        return reply.status(401).send({ message: 'Token da Apple inválido.' });
      }
      // Mesmo requisito do Google: e-mail precisa vir no token (a Apple
      // sempre inclui, mesmo com "Esconder meu e-mail" ativado - nesse caso
      // é um endereço de repasse deles, mas ainda assim verificado).
      const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : null;
      if (!email) {
        return reply.status(401).send({ message: 'Token da Apple sem e-mail.' });
      }
      // Mesmo cuidado do Google: e-mail não verificado não pode ser usado
      // pra vincular numa conta existente. A Apple manda "true"/"false" como
      // string (ou boolean) - só recusa quando vier explicitamente falso,
      // pra não barrar token que não traga o campo.
      if (payload.email_verified === false || payload.email_verified === 'false') {
        return reply.status(401).send({ message: 'E-mail da Apple não verificado.' });
      }

      const appleId = payload.sub;

      let user = await prisma.user.findUnique({ where: { appleId }, include: userWithPlan });

      // Daqui pra baixo o e-mail da Apple conta como verificado: a Apple só
      // emite token com e-mail verificado (inclusive o de repasse do
      // "Esconder meu e-mail"), e o caso explícito "false" já foi recusado
      // acima.
      if (!user) {
        // Já existe conta com esse e-mail criada por senha ou Google - vincula
        // em vez de criar duplicada (mesmo princípio do /auth/google acima,
        // inclusive invalidar a senha de conta que nunca confirmou o e-mail).
        const existing = await prisma.user.findUnique({ where: { email }, include: userWithPlan });
        if (existing) {
          user = await linkProviderToExistingUser(existing, { appleId });
        } else {
          user = await prisma.user.create({
            data: {
              email,
              name: request.body.fullName?.trim() || email,
              passwordHash: await unusablePasswordHash(),
              appleId,
              hasPassword: false,
              emailVerifiedAt: new Date(),
            },
            include: userWithPlan,
          });
        }
      } else if (shouldMarkVerifiedOnProviderLogin(user, email)) {
        user = await prisma.user.update({
          where: { id: user.id },
          data: { emailVerifiedAt: new Date() },
          include: userWithPlan,
        });
      }

      const token = signSessionToken(app, user);
      return reply.send({ token, user: await serializeUser(user) });
    }
  );

  app.get('/auth/me', { onRequest: [app.authenticate] }, async (request, reply) => {
    // Mercado Pago aposentada pra assinatura nova (ver conversa), mas
    // reconciliar ainda importa pra quem tiver ficado com uma assinatura
    // antiga não migrada.
    await reconcileMercadoPagoSubscription(request.user.sub, request.log);
    await reconcileHypercashSubscription(request.user.sub, request.log);
    const user = await prisma.user.findUnique({ where: { id: request.user.sub }, include: userWithPlan });
    if (!user) {
      return reply.status(404).send({ message: 'Usuário não encontrado.' });
    }
    const salesUsedThisMonth =
      (user.salesLimitOverride ?? user.plan?.salesLimit) != null ? await getOrdersThisMonth(user.id) : null;
    await warnIfTrialEndingSoon(app, user);
    // Sessão deslizante (ver lib/session-token.ts): token com mais de 7 dias
    // ou antigo sem "exp" ganha um novo aqui, em "token" - campo opcional,
    // builds antigos do app simplesmente ignoram e seguem com o token que
    // já tinham (que continua valendo).
    const token = shouldRefreshSessionToken(request.user) ? signSessionToken(app, user) : undefined;
    return reply.send({ ...await serializeUser(user), salesUsedThisMonth, ...(token ? { token } : {}) });
  });

  app.patch<{ Body: UpdateMeBody }>(
    '/auth/me',
    { onRequest: [app.authenticate], schema: { body: updateMeSchema } },
    async (request, reply) => {
      const data: { name?: string; phone?: string | null } = {};
      if (request.body.name !== undefined) data.name = request.body.name;
      if (request.body.phone !== undefined) {
        if (request.body.phone === null || request.body.phone.trim() === '') {
          data.phone = null;
        } else {
          const phone = normalizeBrazilianPhone(request.body.phone);
          if (!phone) {
            return reply.status(400).send({ message: PHONE_INVALID_MESSAGE });
          }
          data.phone = phone;
        }
      }
      const user = await prisma.user.update({
        where: { id: request.user.sub },
        data,
        include: userWithPlan,
      });
      return reply.send(await serializeUser(user));
    }
  );

  // Sugestão pra pré-preencher o campo de meta diária em Configurações -
  // média do lucro diário dos últimos 30 dias (soma de todas as lojas
  // ativas). 0 pra conta nova/sem venda ainda - o campo fica editável do
  // mesmo jeito, só não teria um palpite melhor que esse pra sugerir.
  app.get('/auth/daily-goal-suggestion', { onRequest: [app.authenticate] }, async (request, reply) => {
    const shops = await prisma.shop.findMany({ where: { userId: request.user.sub, status: 'active' } });
    if (shops.length === 0) return reply.send({ suggestion: 0 });

    const summaries = await Promise.all(shops.map((shop) => computeShopSummary(shop, { period: '30d' })));
    const totalProfit30d = summaries.reduce((sum, s) => sum + s.profit, 0);
    return reply.send({ suggestion: Math.max(0, Math.round((totalProfit30d / 30) * 100) / 100) });
  });

  app.patch<{ Body: UpdateDailyGoalBody }>(
    '/auth/daily-goal',
    { onRequest: [app.authenticate], schema: { body: updateDailyGoalSchema } },
    async (request, reply) => {
      const user = await prisma.user.update({
        where: { id: request.user.sub },
        data: { dailyProfitGoal: request.body.dailyProfitGoal },
        include: userWithPlan,
      });
      return reply.send(await serializeUser(user));
    }
  );

  app.post<{ Body: PushTokenBody }>(
    '/auth/push-token',
    { onRequest: [app.authenticate], schema: { body: pushTokenSchema } },
    async (request, reply) => {
      // pushToken não é único no banco por conta nenhuma regra impedir -
      // trocar de conta no MESMO aparelho (login/logout, várias contas de
      // teste) deixava a conta antiga com o token "preso", e as duas
      // recebiam notificação no mesmo celular. Registrar aqui rouba o token
      // de qualquer outra conta que o tivesse antes, garantindo que só a
      // conta logada agora nesse aparelho recebe push por ele.
      await prisma.user.updateMany({
        where: { pushToken: request.body.token, id: { not: request.user.sub } },
        data: { pushToken: null },
      });
      await prisma.user.update({
        where: { id: request.user.sub },
        data: { pushToken: request.body.token },
      });
      return reply.send({ ok: true });
    }
  );

  // Logout no app: sem isso o aparelho continuava recebendo as vendas da
  // conta anterior depois de "Sair da conta" (o pushToken ficava gravado na
  // conta antiga até OUTRA conta logar no mesmo aparelho). Só limpa se o
  // token salvo ainda for o deste aparelho - a conta tem um pushToken só,
  // e sair da conta num aparelho não pode cortar o push de outro que
  // registrou depois.
  app.delete<{ Body: PushTokenBody }>(
    '/auth/push-token',
    { onRequest: [app.authenticate], schema: { body: pushTokenSchema } },
    async (request, reply) => {
      await prisma.user.updateMany({
        where: { id: request.user.sub, pushToken: request.body.token },
        data: { pushToken: null },
      });
      return reply.send({ ok: true });
    }
  );

  // Manda uma notificação de teste pro token já registrado da própria
  // conta - só pra confirmar que o dispositivo está recebendo push de
  // verdade, sem mexer em pedido/dado nenhum.
  app.post('/auth/push-token/test', { onRequest: [app.authenticate] }, async (request, reply) => {
    const user = await prisma.user.findUnique({ where: { id: request.user.sub } });
    if (!user?.pushToken) {
      return reply.status(400).send({ message: 'Nenhum token de push registrado pra essa conta.' });
    }

    try {
      await sendPushNotification(
        user.pushToken,
        'Teste de notificação 🔔',
        'Se você está vendo isso, as notificações push estão funcionando!'
      );
      return reply.send({ ok: true });
    } catch (err) {
      return reply.status(502).send({ message: err instanceof Error ? err.message : 'Falha ao enviar.' });
    }
  });

  app.post<{ Body: ChangePasswordBody }>(
    '/auth/change-password',
    {
      onRequest: [app.authenticate],
      schema: { body: changePasswordSchema },
      config: { rateLimit: sensitiveAccountActionRateLimit },
    },
    async (request, reply) => {
      const user = await prisma.user.findUnique({ where: { id: request.user.sub } });
      if (!user) {
        return reply.status(404).send({ message: 'Usuário não encontrado.' });
      }

      if (user.hasPassword) {
        if (!request.body.currentPassword) {
          return reply.status(400).send({ message: 'Informe a senha atual.' });
        }
        const valid = await bcrypt.compare(request.body.currentPassword, user.passwordHash);
        if (!valid) {
          return reply.status(401).send({ message: 'Senha atual incorreta.' });
        }
      }

      const passwordHash = await bcrypt.hash(request.body.newPassword, 10);
      const updated = await prisma.user.update({
        where: { id: user.id },
        data: { passwordHash, hasPassword: true, tokenVersion: { increment: 1 } },
      });

      // Derruba qualquer outro token emitido antes da troca (ex: um token
      // vazado); reemite um novo token válido pra não deslogar quem trocou.
      const token = signSessionToken(app, updated);
      return reply.send({ ok: true, token });
    }
  );

  app.delete<{ Body: DeleteAccountBody }>(
    '/auth/me',
    {
      onRequest: [app.authenticate],
      schema: { body: deleteAccountSchema },
      config: { rateLimit: sensitiveAccountActionRateLimit },
    },
    async (request, reply) => {
      const user = await prisma.user.findUnique({ where: { id: request.user.sub } });
      if (!user) {
        return reply.status(404).send({ message: 'Usuário não encontrado.' });
      }

      if (user.hasPassword) {
        if (!request.body.password) {
          return reply.status(400).send({ message: 'Informe sua senha.' });
        }
        const valid = await bcrypt.compare(request.body.password, user.passwordHash);
        if (!valid) {
          return reply.status(401).send({ message: 'Senha incorreta.' });
        }
      }

      const subscription = await prisma.subscription.findFirst({
        where: { userId: user.id, provider: 'mercado_pago', status: { not: 'canceled' } },
        orderBy: { createdAt: 'desc' },
      });
      if (subscription?.providerSubscriptionId) {
        try {
          await mercadopago.cancelPreapproval(subscription.providerSubscriptionId);
        } catch (err) {
          app.log.error(err);
        }
      }

      // Cascata no schema apaga lojas, tokens, pedidos, produtos e
      // assinaturas junto - não precisa apagar cada tabela na mão.
      await prisma.user.delete({ where: { id: user.id } });

      return reply.send({ ok: true });
    }
  );
}
