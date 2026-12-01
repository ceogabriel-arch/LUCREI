import { createHash, randomBytes } from 'node:crypto';

import { prisma } from '../../lib/prisma';
import { buildResetLinkBase } from '../password-reset/reset-link';

// Mesmo padrão do token de "Esqueci minha senha" (password-reset/routes.ts):
// 32 bytes aleatórios, só o sha256 vai pro banco, uso único. Prazo maior
// (48h) porque, diferente da redefinição, ninguém está esperando o e-mail
// chegar com a tela aberta.
export const EMAIL_VERIFICATION_TTL_MS = 48 * 60 * 60 * 1000;

export function hashEmailVerificationToken(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

// rawToken vai só no link do e-mail; "data" é o que se grava no User.
export function newEmailVerificationToken(now: Date = new Date()) {
  const rawToken = randomBytes(32).toString('hex');
  return {
    rawToken,
    data: {
      emailVerificationTokenHash: hashEmailVerificationToken(rawToken),
      emailVerificationTokenExpiresAt: new Date(now.getTime() + EMAIL_VERIFICATION_TTL_MS),
    },
  };
}

// Mesmo cuidado do link de redefinição (ver reset-link.ts): o domínio nunca
// vem direto do cabeçalho Host - só um domínio conhecido, senão o endereço
// público configurado. Senão um Host falso no cadastro mandava o e-mail
// oficial com link pro site de outra pessoa.
export function buildVerifyEmailLink(requestHost: string | undefined, rawToken: string): string {
  return `${buildResetLinkBase(requestHost)}/auth/verify-email?token=${encodeURIComponent(rawToken)}`;
}

// Confirma o e-mail de quem tem esse token válido (não vencido). Um
// updateMany só, condicionado ao hash: dois cliques ao mesmo tempo não
// conseguem usar o mesmo token duas vezes, e o token some na hora.
export async function consumeEmailVerificationToken(rawToken: string, now: Date = new Date()): Promise<boolean> {
  if (!rawToken) return false;
  const result = await prisma.user.updateMany({
    where: {
      emailVerificationTokenHash: hashEmailVerificationToken(rawToken),
      emailVerificationTokenExpiresAt: { gt: now },
    },
    data: {
      emailVerifiedAt: now,
      emailVerificationTokenHash: null,
      emailVerificationTokenExpiresAt: null,
    },
  });
  return result.count > 0;
}
