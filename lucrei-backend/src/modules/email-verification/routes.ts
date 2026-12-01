import type { FastifyInstance, FastifyRequest } from 'fastify';

import { sendEmailVerificationEmail } from '../../lib/email';
import { prisma } from '../../lib/prisma';
import { buildResetLinkBase } from '../password-reset/reset-link';
import { buildVerifyEmailLink, consumeEmailVerificationToken, newEmailVerificationToken } from './verification';

// Confirmação de e-mail do cadastro por senha. Não bloqueia login nem nada
// no app (não pode atrapalhar quem acabou de se cadastrar) - serve pra
// provar que a conta é da dona do e-mail, o que decide se um login
// Google/Apple depois precisa invalidar a senha (ver lib/account-linking.ts).

type VerifyEmailQuery = { token?: string };

const verifyEmailQuerySchema = {
  type: 'object',
  properties: {
    token: { type: 'string', maxLength: 200 },
  },
} as const;

// Por conta (a rota é autenticada), não por IP: evita usar o botão
// "Reenviar" pra encher a caixa de entrada de alguém.
const resendRateLimit = {
  max: 3,
  timeWindow: '15 minutes',
  hook: 'preHandler' as const,
  keyGenerator: (request: FastifyRequest) => `verify-email-resend:${request.user?.sub ?? request.ip}`,
};

function resultPage(appUrl: string, ok: boolean): string {
  const title = ok ? 'E-mail confirmado' : 'Link expirado';
  const message = ok
    ? 'Pronto! Seu e-mail foi confirmado e sua conta Lucrei está protegida. Pode voltar para o app.'
    : 'Este link expirou ou já foi usado. Se você já confirmou seu e-mail, está tudo certo. Senão, abra o Lucrei e toque em "Reenviar" no aviso de confirmação.';
  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="robots" content="noindex" />
<title>${title} — Lucrei</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    min-height: 100vh;
    display: flex;
    align-items: center;
    justify-content: center;
    background: #0A0A0B;
    color: #FFFFFF;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  }
  .card { width: 100%; max-width: 380px; padding: 32px 28px; margin: 24px; text-align: center; }
  .icon { font-size: 40px; margin-bottom: 12px; color: ${ok ? '#3DD68C' : '#F5C518'}; }
  h1 { font-size: 22px; font-weight: 700; margin: 0 0 8px; }
  p { color: #9B9BA1; font-size: 14px; line-height: 1.5; margin: 0 0 24px; }
  a.button {
    display: block;
    background: #F5C518;
    color: #0A0A0B;
    border-radius: 12px;
    font-size: 15px;
    font-weight: 600;
    padding: 13px;
    text-decoration: none;
  }
</style>
</head>
<body>
  <div class="card">
    <div class="icon">${ok ? '&#10003;' : '&#9888;'}</div>
    <h1>${title}</h1>
    <p>${message}</p>
    <a class="button" href="${appUrl}/">Abrir o Lucrei</a>
  </div>
</body>
</html>`;
}

export async function emailVerificationRoutes(app: FastifyInstance) {
  // Link do e-mail "Confirme seu e-mail". GET de propósito (é um link
  // clicado no e-mail) - o token de 32 bytes aleatórios não dá pra chutar, e
  // o uso único fica garantido em consumeEmailVerificationToken.
  app.get<{ Querystring: VerifyEmailQuery }>(
    '/auth/verify-email',
    { schema: { querystring: verifyEmailQuerySchema }, config: { rateLimit: { max: 20, timeWindow: '10 minutes' } } },
    async (request, reply) => {
      const ok = await consumeEmailVerificationToken(request.query.token ?? '');
      reply
        .header('Cache-Control', 'no-store')
        .type('text/html; charset=utf-8')
        .send(resultPage(buildResetLinkBase(request.headers.host), ok));
    }
  );

  // Botão "Reenviar" do aviso na Início/Configurações. Gera um token novo
  // (o anterior deixa de valer).
  app.post(
    '/auth/verify-email/resend',
    { onRequest: [app.authenticate], config: { rateLimit: resendRateLimit } },
    async (request, reply) => {
      const user = await prisma.user.findUnique({
        where: { id: request.user.sub },
        select: { id: true, email: true, emailVerifiedAt: true },
      });
      if (!user) {
        return reply.status(404).send({ message: 'Usuário não encontrado.' });
      }
      if (user.emailVerifiedAt) {
        return reply.send({ ok: true, alreadyVerified: true });
      }

      const { rawToken, data } = newEmailVerificationToken();
      await prisma.user.update({ where: { id: user.id }, data });
      try {
        await sendEmailVerificationEmail(app, user.email, buildVerifyEmailLink(request.headers.host, rawToken));
      } catch (err) {
        app.log.error(err);
        return reply.status(502).send({ message: 'Não foi possível enviar o e-mail agora. Tente de novo em instantes.' });
      }
      return reply.send({ ok: true });
    }
  );
}
