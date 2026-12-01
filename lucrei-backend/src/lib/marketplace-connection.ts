import crypto from 'node:crypto';

import type { Prisma } from '@prisma/client';
import type { FastifyInstance } from 'fastify';

import { safeOAuthReturnUrl } from './oauth-return-url';
import { prisma } from './prisma';

// Conexão de loja por OAuth (Shopee, Mercado Livre, TikTok Shop).
//
// Incidente que motivou isto: o "state" que vai pro marketplace era só um JWT
// com o userId de quem pediu o link, e o callback vinculava a loja a esse
// userId sem mais nada. Qualquer pessoa podia gerar um link de conexão com a
// PRÓPRIA conta e mandar pra um lojista - se ele autorizasse, a loja dele
// (pedidos, lucro) caía na conta de quem mandou o link. "shop_taken" só
// protege loja que já estava conectada.
//
// Duas camadas:
// 1. Todo state agora vence em 15 minutos e só pode voltar no callback UMA
//    vez (jti guardado em OAuthStateUse). Vale pra todo mundo, inclusive
//    versões antigas do app, e encolhe a janela de ataque.
// 2. Cliente novo pede "?flow=finalize" no authorize-url. Pra esses states o
//    callback NÃO vincula: guarda uma PendingShopConnection e volta pro app só
//    com um código de uso único. O app então chama
//    POST /shops/connections/finalize autenticado - e só dá certo se quem
//    está logado ali é a MESMA conta que iniciou a conexão.

export type OAuthMarketplace = 'shopee' | 'mercado_livre' | 'tiktok_shop';

// 30 minutos. Já foi 15 e deu "invalid_state" ao vivo na Shopee pra quem
// demorava no login/SMS/2FA (ver comentário em shops/routes.ts) - por isso
// não baixar. A proteção contra reaproveitar o link vem do uso único (jti),
// não de um prazo curto.
export const OAUTH_STATE_TTL_SECONDS = 30 * 60;

// Quanto tempo o código de finalize vale depois do callback - o app chama
// finalize logo em seguida, isso só cobre rede lenta/app reabrindo.
export const PENDING_CONNECTION_TTL_MS = 10 * 60 * 1000;

// TODO(remover fluxo antigo): states SEM "flow=finalize" ainda vinculam a
// loja direto no callback, como antes - só pra não quebrar o build iOS em
// revisão da Apple e os builds Android antigos, que não sabem chamar
// finalize. Quando todas as versões do app em uso pedirem flow=finalize,
// trocar pra false (o callback passa a recusar state antigo com
// invalid_state) e apagar o caminho legado das três rotas de callback.
export const LEGACY_DIRECT_LINK_ENABLED = true;

type JwtSignerVerifier = Pick<FastifyInstance['jwt'], 'sign' | 'verify'>;

export function signOAuthState(
  jwt: JwtSignerVerifier,
  params: { userId: string; returnUrl: string; marketplace: OAuthMarketplace; finalize: boolean }
): string {
  return jwt.sign(
    {
      sub: params.userId,
      returnUrl: params.returnUrl,
      // "kind" impede que um token de login (ou o linkToken da iFood),
      // assinado com a mesma chave, seja aceito como state.
      kind: 'oauth_state',
      mp: params.marketplace,
      ...(params.finalize ? { flow: 'finalize' as const } : {}),
      jti: crypto.randomUUID(),
    },
    // String com unidade: número puro no fast-jwt é milissegundo.
    { expiresIn: `${OAUTH_STATE_TTL_SECONDS}s` }
  );
}

export type ConsumedOAuthState = { userId: string; returnUrl: string; finalize: boolean };

type OAuthStatePayload = {
  sub?: unknown;
  returnUrl?: unknown;
  kind?: unknown;
  mp?: unknown;
  flow?: unknown;
  jti?: unknown;
  exp?: unknown;
};

// null = state inválido, vencido, de outro marketplace ou já usado - o
// callback responde "invalid_state" em todos os casos (o app mostra "o link
// de conexão expirou, tente de novo").
export async function consumeOAuthState(
  jwt: JwtSignerVerifier,
  rawState: string,
  marketplace: OAuthMarketplace,
  defaultReturnUrl: string
): Promise<ConsumedOAuthState | null> {
  let payload: OAuthStatePayload;
  try {
    payload = jwt.verify<OAuthStatePayload>(rawState);
  } catch {
    return null;
  }

  if (
    payload.kind !== 'oauth_state' ||
    payload.mp !== marketplace ||
    typeof payload.sub !== 'string' ||
    typeof payload.jti !== 'string' ||
    typeof payload.exp !== 'number'
  ) {
    return null;
  }

  const finalize = payload.flow === 'finalize';
  if (!finalize && !LEGACY_DIRECT_LINK_ENABLED) return null;

  // createMany + skipDuplicates em vez de create: jti repetido volta count 0
  // em vez de exceção - é o "já usado".
  const { count } = await prisma.oAuthStateUse.createMany({
    data: [{ jti: payload.jti, expiresAt: new Date(payload.exp * 1000) }],
    skipDuplicates: true,
  });

  // Faxina das linhas vencidas - não precisa esperar nem pode derrubar o
  // callback.
  prisma.oAuthStateUse.deleteMany({ where: { expiresAt: { lt: new Date() } } }).catch(() => {});

  if (count !== 1) return null;

  return {
    userId: payload.sub,
    // Conferido de novo aqui: cobre states emitidos antes dessa validação.
    returnUrl: safeOAuthReturnUrl(typeof payload.returnUrl === 'string' ? payload.returnUrl : null, defaultReturnUrl),
    finalize,
  };
}

// Junta "?code=..." na URL de volta sem quebrar se ela já tiver query.
export function withQuery(url: string, params: Record<string, string>): string {
  const query = new URLSearchParams(params).toString();
  return `${url}${url.includes('?') ? '&' : '?'}${query}`;
}

function hashCode(code: string): string {
  return crypto.createHash('sha256').update(code).digest('hex');
}

// Guarda a conexão autorizada (payload = tudo que a função de vínculo do
// marketplace precisa, tokens já cifrados) e devolve o código de uso único
// que vai na URL de volta. Nenhum token vai na URL.
export async function createPendingConnection(
  userId: string,
  marketplace: OAuthMarketplace,
  payload: Prisma.InputJsonValue
): Promise<string> {
  const code = crypto.randomBytes(32).toString('base64url');
  await prisma.pendingShopConnection.create({
    data: {
      codeHash: hashCode(code),
      userId,
      marketplace,
      payload,
      expiresAt: new Date(Date.now() + PENDING_CONNECTION_TTL_MS),
    },
  });

  // Faxina: guarda as vencidas por 1 dia (ajuda a investigar), depois apaga.
  prisma.pendingShopConnection
    .deleteMany({ where: { expiresAt: { lt: new Date(Date.now() - 24 * 60 * 60 * 1000) } } })
    .catch(() => {});

  return code;
}

export type ClaimPendingConnectionResult =
  | { ok: true; marketplace: OAuthMarketplace; payload: Prisma.JsonValue }
  | { ok: false; reason: 'invalid' | 'expired' | 'used' | 'wrong_account' };

export async function claimPendingConnection(code: unknown, userId: string): Promise<ClaimPendingConnectionResult> {
  if (typeof code !== 'string' || code.length === 0 || code.length > 200) return { ok: false, reason: 'invalid' };

  const row = await prisma.pendingShopConnection.findUnique({ where: { codeHash: hashCode(code) } });
  if (!row) return { ok: false, reason: 'invalid' };
  if (row.usedAt) return { ok: false, reason: 'used' };

  const now = new Date();
  if (row.expiresAt <= now) return { ok: false, reason: 'expired' };

  if (row.userId !== userId) {
    // Queima o código: uma conexão iniciada por outra conta nunca mais pode
    // ser finalizada por ninguém.
    await prisma.pendingShopConnection.updateMany({ where: { id: row.id, usedAt: null }, data: { usedAt: now } });
    return { ok: false, reason: 'wrong_account' };
  }

  // Condicional (usedAt null + ainda válido) pra duas chamadas simultâneas
  // com o mesmo código não vincularem duas vezes.
  const { count } = await prisma.pendingShopConnection.updateMany({
    where: { id: row.id, userId, usedAt: null, expiresAt: { gt: now } },
    data: { usedAt: now },
  });
  if (count !== 1) return { ok: false, reason: 'used' };

  if (row.marketplace !== 'shopee' && row.marketplace !== 'mercado_livre' && row.marketplace !== 'tiktok_shop') {
    return { ok: false, reason: 'invalid' };
  }
  return { ok: true, marketplace: row.marketplace, payload: row.payload };
}

// Resultado das funções de vínculo de cada marketplace (shops/shopee-link.ts,
// mercadolivre/link.ts, tiktokshop/link.ts), usadas tanto pelo callback
// antigo quanto pelo finalize.
export type LinkShopResult = { status: 'linked'; shopId: string } | { status: 'shop_taken' };
