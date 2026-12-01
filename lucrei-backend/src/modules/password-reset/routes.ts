import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';

import bcrypt from 'bcryptjs';
import type { FastifyInstance, FastifyRequest } from 'fastify';

import { sendPasswordResetEmail } from '../../lib/email';
import { prisma } from '../../lib/prisma';
import { buildResetLink } from './reset-link';

const RESET_PAGE_HTML = readFileSync(path.join(__dirname, '..', '..', '..', 'pages', 'redefinir-senha.html'), 'utf-8');

const RESET_TOKEN_TTL_MS = 60 * 60 * 1000;

const forgotPasswordSchema = {
  type: 'object',
  required: ['email'],
  properties: {
    email: { type: 'string', format: 'email' },
  },
} as const;

const resetPasswordSchema = {
  type: 'object',
  required: ['token', 'newPassword'],
  properties: {
    token: { type: 'string', minLength: 1 },
    newPassword: { type: 'string', minLength: 6 },
  },
} as const;

type ForgotPasswordBody = { email: string };
type ResetPasswordBody = { token: string; newPassword: string };

// Por IP + e-mail - evita usar esse endpoint pra martelar caixa de entrada de
// alguém (spam de e-mail) sem travar todo mundo de uma rede compartilhada.
function forgotPasswordRateLimitKey(request: FastifyRequest) {
  const email = (request.body as Partial<ForgotPasswordBody> | undefined)?.email?.trim().toLowerCase() ?? '';
  return `${request.ip}:${email}`;
}

function hashToken(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

export async function passwordResetRoutes(app: FastifyInstance) {
  app.get('/redefinir-senha', async (_req, reply) => {
    reply.type('text/html; charset=utf-8').send(RESET_PAGE_HTML);
  });

  app.post<{ Body: ForgotPasswordBody }>(
    '/auth/forgot-password',
    {
      schema: { body: forgotPasswordSchema },
      config: {
        rateLimit: { max: 5, timeWindow: '1 hour', hook: 'preHandler', keyGenerator: forgotPasswordRateLimitKey },
      },
    },
    async (request, reply) => {
      const email = request.body.email.trim().toLowerCase();
      const user = await prisma.user.findUnique({ where: { email } });

      if (user) {
        const rawToken = randomBytes(32).toString('hex');
        await prisma.user.update({
          where: { id: user.id },
          data: {
            passwordResetTokenHash: hashToken(rawToken),
            passwordResetTokenExpiresAt: new Date(Date.now() + RESET_TOKEN_TTL_MS),
          },
        });

        // Host da requisição só entra se for um domínio conhecido (ver
        // reset-link.ts) - antes um Host falso desviava o link pro atacante.
        const resetLink = buildResetLink(request.headers.host, rawToken);
        // Sem await: esperar o envio só quando a conta existe deixava a
        // resposta mais lenta nesse caso - dava pra descobrir quais e-mails
        // têm conta medindo o tempo de resposta.
        sendPasswordResetEmail(app, user.email, resetLink).catch((err) => app.log.error(err));
      }

      return reply.send({ ok: true });
    }
  );

  app.post<{ Body: ResetPasswordBody }>(
    '/auth/reset-password',
    { schema: { body: resetPasswordSchema }, config: { rateLimit: { max: 10, timeWindow: '1 hour' } } },
    async (request, reply) => {
      const tokenHash = hashToken(request.body.token);
      const user = await prisma.user.findFirst({
        where: { passwordResetTokenHash: tokenHash, passwordResetTokenExpiresAt: { gt: new Date() } },
      });

      if (!user) {
        return reply.status(400).send({ message: 'Link inválido ou expirado. Solicite uma nova redefinição.' });
      }

      const passwordHash = await bcrypt.hash(request.body.newPassword, 10);
      await prisma.user.update({
        where: { id: user.id },
        data: {
          passwordHash,
          // Agora a conta tem uma senha que a pessoa conhece de verdade -
          // inclusive conta Google/Apple, ou cuja senha foi invalidada no
          // vínculo com Google/Apple (ver lib/account-linking.ts). Sem isso,
          // Configurações seguia tratando a conta como "sem senha".
          hasPassword: true,
          // Abrir o link que chegou no e-mail prova que a conta é dona dele.
          emailVerifiedAt: user.emailVerifiedAt ?? new Date(),
          passwordResetTokenHash: null,
          passwordResetTokenExpiresAt: null,
          tokenVersion: { increment: 1 },
        },
      });

      return reply.send({ ok: true });
    }
  );
}
