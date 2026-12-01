import { randomBytes } from 'node:crypto';

import type { Prisma } from '@prisma/client';
import bcrypt from 'bcryptjs';

import { prisma } from './prisma';
import { userWithPlan } from '../modules/plans/serialize-user';

// Hash de uma senha aleatória que ninguém nunca vê - usado em conta sem
// senha de verdade (criada via Google/Apple, ou cuja senha foi invalidada
// abaixo). User.hasPassword = false marca esse caso.
export async function unusablePasswordHash(): Promise<string> {
  return bcrypt.hash(randomBytes(32).toString('hex'), 10);
}

type LinkableUser = { id: string; emailVerifiedAt: Date | null; hasPassword: boolean };

// "Pré-sequestro" de conta: qualquer um podia criar conta por senha com o
// e-mail de outra pessoa (o cadastro nunca provava ser dono do e-mail).
// Quando a dona de verdade depois entrava com "Continuar com Google/Apple",
// o login vinculava na conta já existente - e quem criou continuava sabendo
// a senha, com acesso à mesma conta. Agora: se a conta nunca confirmou o
// e-mail e tem senha, o Google/Apple (que garantem o e-mail) é a prova de
// posse - a senha antiga deixa de valer.
export function mustInvalidatePasswordOnLink(user: LinkableUser): boolean {
  return user.emailVerifiedAt == null && user.hasPassword;
}

// Vincula o Google/Apple numa conta existente achada pelo e-mail (o
// provedor já confirmou que o e-mail é verificado). Se a conta não tinha
// provado o e-mail: invalida a senha (hasPassword=false - a dona define uma
// nova por "Esqueci minha senha" ou Configurações, que já tratam esse caso)
// e incrementa tokenVersion, derrubando qualquer sessão aberta com aquela
// senha. Em todo caso, marca o e-mail como verificado.
export async function linkProviderToExistingUser(
  existing: LinkableUser,
  link: { googleId: string } | { appleId: string },
  now: Date = new Date()
) {
  const data: Prisma.UserUpdateInput = { ...link, emailVerifiedAt: existing.emailVerifiedAt ?? now };
  if (mustInvalidatePasswordOnLink(existing)) {
    Object.assign(data, {
      passwordHash: await unusablePasswordHash(),
      hasPassword: false,
      tokenVersion: { increment: 1 },
      // Nenhum link pendente (redefinição/confirmação) pedido antes da
      // vinculação continua valendo.
      passwordResetTokenHash: null,
      passwordResetTokenExpiresAt: null,
      emailVerificationTokenHash: null,
      emailVerificationTokenExpiresAt: null,
    } satisfies Prisma.UserUpdateInput);
  }
  return prisma.user.update({ where: { id: existing.id }, data, include: userWithPlan });
}

// Login Google/Apple numa conta já vinculada: o provedor confirmou o e-mail
// de novo, então marca a conta como verificada - mas só se o e-mail do
// provedor for o mesmo da conta (a pessoa pode ter trocado o e-mail no
// Google, ou a Apple usar um endereço de repasse diferente).
export function shouldMarkVerifiedOnProviderLogin(
  user: { email: string; emailVerifiedAt: Date | null },
  providerEmail: string
): boolean {
  return user.emailVerifiedAt == null && user.email === providerEmail;
}
