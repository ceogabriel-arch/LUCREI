import type { FastifyInstance } from 'fastify';

// Token de sessão (o JWT que o app manda em "Authorization: Bearer"). Antes
// era assinado sem expiração nenhuma: um token vazado (backup do aparelho,
// log, extensão de navegador) valia pra sempre, até a pessoa trocar a senha.
// Agora vence em 60 dias, mas é "deslizante": GET /auth/me (chamado ao abrir
// o app e ao voltar pra Início) devolve um token novo quando o atual já tem
// mais de 7 dias - quem usa o app pelo menos uma vez a cada ~2 meses nunca
// é deslogado.
export const SESSION_TOKEN_EXPIRES_IN = '60d';
export const SESSION_TOKEN_REFRESH_AFTER_MS = 7 * 24 * 60 * 60 * 1000;

// Tokens antigos, emitidos sem "exp" (todas as sessões abertas antes dessa
// mudança, e os que builds antigos do app continuam guardando): seguem
// aceitos até essa data, depois são recusados igual a um token vencido. Até
// lá, a web troca o token na próxima chamada de /auth/me e o app troca assim
// que a pessoa atualizar pra uma versão que entende o campo "token" de
// /auth/me - builds antigos ignoram o campo e continuam com o token sem
// "exp" até o corte. Prazo longo de propósito: dá tempo do build iOS em
// revisão e dos builds Android antigos serem atualizados. Depois do corte,
// quem ainda estiver num build antigo só precisa entrar de novo.
export const LEGACY_TOKEN_CUTOFF = new Date('2027-03-01T00:00:00Z');

export type SessionClaims = { sub?: string; tv?: unknown; iat?: number; exp?: number };

export function signSessionToken(app: FastifyInstance, user: { id: string; tokenVersion: number }) {
  return app.jwt.sign({ sub: user.id, tv: user.tokenVersion }, { expiresIn: SESSION_TOKEN_EXPIRES_IN });
}

// Assinatura e "exp" já foram conferidos pelo jwtVerify antes disso. Aqui
// fica o resto: "tv" precisa existir e bater com o tokenVersion atual (trocar
// a senha derruba tokens antigos dos dois tipos) - o que também recusa os
// outros JWTs assinados com o mesmo segredo que NÃO são sessão (state do
// OAuth de Shopee/Mercado Livre/TikTok Shop, linkToken do iFood): nenhum tem
// "tv". E token sem "exp" só passa até LEGACY_TOKEN_CUTOFF.
export function isSessionTokenAccepted(
  claims: SessionClaims,
  currentTokenVersion: number | null,
  now: Date = new Date()
): boolean {
  if (currentTokenVersion == null) return false;
  if (typeof claims.tv !== 'number' || claims.tv !== currentTokenVersion) return false;
  if (claims.exp == null && now.getTime() >= LEGACY_TOKEN_CUTOFF.getTime()) return false;
  return true;
}

// Se GET /auth/me deve devolver um token novo junto: sempre pra token antigo
// sem "exp" (migra a sessão pro formato que vence) e pra token com mais de 7
// dias. Sem "iat" (não deveria acontecer - o @fastify/jwt sempre põe) trata
// como antigo.
export function shouldRefreshSessionToken(claims: SessionClaims, now: Date = new Date()): boolean {
  if (claims.exp == null) return true;
  if (typeof claims.iat !== 'number') return true;
  return now.getTime() - claims.iat * 1000 >= SESSION_TOKEN_REFRESH_AFTER_MS;
}
