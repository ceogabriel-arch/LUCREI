import * as Linking from 'expo-linking';

import { ApiError, finalizeShopConnection } from '@/lib/api';

// Fluxo novo de conexão Shopee / Mercado Livre / TikTok Shop ("flow=finalize"
// no authorize-url, ver lib/marketplace-connection.ts no backend): o callback
// do marketplace NÃO vincula mais a loja - volta pro app com
// "?status=pending&code=<código de uso único>", e a loja só é vinculada
// quando o app chama POST /shops/connections/finalize logado. Isso impede que
// um link de conexão gerado pela conta de outra pessoa faça a loja de quem
// autorizou cair na conta dela.

export type ConnectStoreResult = { status: 'success' | 'error' | 'cancelled'; reason?: string };

// Motivos novos (só do finalize) - os antigos (shop_taken, invalid_state,
// exchange_failed, ...) continuam vindo do callback como antes.
export const CONNECTION_ERROR_MESSAGES: Record<string, { title: string; message: string }> = {
  connection_expired: {
    title: 'O link de conexão expirou',
    message: 'Esse link de conexão expirou, tente conectar de novo.',
  },
  wrong_account: {
    title: 'Conexão de outra conta',
    message: 'Essa conexão foi iniciada por outra conta.',
  },
};

// Marcado enquanto openAuthSessionAsync está aberto (lib/shopee.ts etc.). No
// Android o deep link de volta também abre a rota "*-connected" - com isso a
// rota sabe que quem chamou vai finalizar e mostrar o resultado, e não
// mostra um segundo alerta.
let authSessionsInFlight = 0;

export async function withAuthSession<T>(run: () => Promise<T>): Promise<T> {
  authSessionsInFlight++;
  try {
    return await run();
  } finally {
    authSessionsInFlight--;
  }
}

export function isAuthSessionInFlight() {
  return authSessionsInFlight > 0;
}

// O mesmo código pode chegar por dois caminhos ao mesmo tempo (resultado do
// openAuthSessionAsync E a rota "*-connected" aberta pelo deep link) - os dois
// compartilham a MESMA chamada, senão a segunda daria "link expirou" (código
// de uso único) por cima de uma conexão que deu certo.
const finalizeCalls = new Map<string, Promise<ConnectStoreResult>>();

export function finalizeMarketplaceConnection(token: string, code: string): Promise<ConnectStoreResult> {
  const existing = finalizeCalls.get(code);
  if (existing) return existing;

  const call = finalizeShopConnection(token, code)
    .then((): ConnectStoreResult => ({ status: 'success' }))
    .catch((err): ConnectStoreResult => {
      if (err instanceof ApiError) {
        if (err.status === 403) return { status: 'error', reason: 'wrong_account' };
        if (err.status === 410) return { status: 'error', reason: 'connection_expired' };
        if (err.status === 409) return { status: 'error', reason: 'shop_taken' };
      }
      // Falha de rede/servidor: libera pra uma nova tentativa com o mesmo
      // código (ele só é gasto quando o servidor responde).
      finalizeCalls.delete(code);
      return { status: 'error', reason: 'finalize_failed' };
    });
  finalizeCalls.set(code, call);
  return call;
}

// Lê a URL de volta do marketplace: "pending" (fluxo novo) finaliza aqui;
// "success"/"error" mantêm o formato de antes.
export async function resolveConnectionReturnUrl(token: string, url: string): Promise<ConnectStoreResult> {
  const { queryParams } = Linking.parse(url);
  if (queryParams?.status === 'pending' && typeof queryParams.code === 'string' && queryParams.code) {
    return finalizeMarketplaceConnection(token, queryParams.code);
  }
  if (queryParams?.status === 'success') return { status: 'success' };
  return { status: 'error', reason: typeof queryParams?.reason === 'string' ? queryParams.reason : undefined };
}
