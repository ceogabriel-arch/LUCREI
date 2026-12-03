import type { Marketplace } from './marketplace';

export const API_URL = process.env.EXPO_PUBLIC_API_URL;

export type Period = 'today' | '7d' | '30d' | '90d' | 'all';

export type SubscriptionStatus = 'trialing' | 'active' | 'past_due' | 'canceled';
export type UserPlan = {
  key: string;
  name: string;
  salesLimit: number | null;
  billingPeriod: BillingPeriod;
  // null = sem limite de lojas por marketplace. Contado por marketplace, não
  // no total (ver checagem em shops/routes.ts, mercadolivre/routes.ts etc).
  integrationsLimit: number | null;
};
export type AuthUser = {
  id: string;
  name: string;
  email: string;
  // WhatsApp só dígitos com DDI ("5511968575255") - null em conta antiga,
  // login Google/Apple ou criada no iOS (ver PHONE_REQUIRED em lib/phone.ts).
  phone: string | null;
  hasPassword: boolean;
  // false = cadastro por senha que ainda não clicou no link de "Confirme
  // seu e-mail" (aviso com "Reenviar" na Início). Opcional: backend antigo
  // não manda - ausente conta como confirmado (sem aviso).
  emailVerified?: boolean;
  createdAt: string;
  subscriptionStatus: SubscriptionStatus;
  trialEndsAt: string | null;
  // Espelha SalesUsage.blocked/graceDaysLeft, mas pro pagamento em atraso -
  // subscriptionBlocked só vira true depois da carência de 7 dias (ver
  // getSubscriptionAccessStatus no backend); até lá, graceDaysLeft conta
  // quanto falta.
  subscriptionBlocked: boolean;
  subscriptionGraceDaysLeft: number | null;
  // Mês pago venceu sem renovação: prazo (ISO) pra pagar antes de a conta
  // entrar em atraso. null fora desse aviso. Opcional porque o backend só
  // começou a mandar em 01/12/2026.
  paymentDueAt?: string | null;
  // % de desconto já preso na assinatura atual (cupom aplicado antes),
  // esperando a 1ª cobrança via Pix - null quando não tem nenhum pendente.
  pendingCouponPercentOff: number | null;
  plan: UserPlan | null;
  // null enquanto a pessoa nunca configurou uma meta diária em Configurações.
  dailyProfitGoal: number | null;
  // Só vem preenchido na resposta de /auth/me (não em login/signup/planos).
  salesUsedThisMonth?: number | null;
};
export type AuthResponse = { token: string; user: AuthUser };

export class ApiError extends Error {
  // undefined = nem chegou a ter resposta HTTP (falha de rede/CORS/servidor
  // fora do ar) - diferente de um 401/500 de verdade. auth.tsx usa isso pra
  // só derrubar a sessão em erro 401 de verdade, nunca num problema
  // passageiro de conexão (ver restore de sessão).
  status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.status = status;
  }
}

// Sem resposta nenhuma em 20s, desiste - antes um servidor travado (ou uma
// rede de celular "pendurada") deixava spinner girando pra sempre, sem erro
// nem "Tentar de novo".
const REQUEST_TIMEOUT_MS = 20_000;

// Registrado pelo AuthProvider (auth.tsx) - chamado com o token usado quando
// uma requisição autenticada volta 401. Quem decide se derruba a sessão é o
// próprio AuthProvider (confere com /auth/me antes): várias rotas devolvem
// 401 por motivo de negócio (senha atual errada, compra Apple inválida),
// não só por token inválido.
let unauthorizedHandler: ((token: string) => void) | null = null;

export function setUnauthorizedHandler(handler: ((token: string) => void) | null) {
  unauthorizedHandler = handler;
}

function bearerTokenOf(headers: HeadersInit | undefined): string | null {
  if (!headers || Array.isArray(headers) || headers instanceof Headers) return null;
  const value = (headers as Record<string, string>).Authorization;
  return value?.startsWith('Bearer ') ? value.slice('Bearer '.length) : null;
}

// GETs idênticos (mesma rota, mesmo token) em voo ao mesmo tempo viram uma
// requisição só. Visto nos logs de produção: abrir a Início disparava a mesma
// lista de produtos/resumo várias vezes em paralelo (efeito de montagem +
// foco + recarga da lista de lojas), cada uma pagando a ida e volta até o
// servidor. Só junta chamadas SIMULTÂNEAS - assim que a resposta chega, a
// próxima chamada busca de novo (nada de cache velho). Quem recebe a resposta
// compartilhada não pode alterá-la no lugar (nenhuma tela faz isso hoje).
const inFlightGets = new Map<string, Promise<unknown>>();

function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const method = (options.method ?? 'GET').toUpperCase();
  if (method !== 'GET' || options.body != null) return doRequest<T>(path, options);
  const key = `${bearerTokenOf(options.headers) ?? ''} ${path}`;
  const existing = inFlightGets.get(key);
  if (existing) return existing as Promise<T>;
  const promise = doRequest<T>(path, options).finally(() => {
    if (inFlightGets.get(key) === promise) inFlightGets.delete(key);
  });
  inFlightGets.set(key, promise);
  return promise;
}

async function doRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  if (!API_URL) {
    throw new ApiError('Servidor não configurado (EXPO_PUBLIC_API_URL ausente).');
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  let response: Response;
  let body: any;
  try {
    try {
      response = await fetch(`${API_URL}${path}`, {
        ...options,
        // Content-Type só quando tem corpo de verdade - o Fastify devolve 400
        // ("Body cannot be empty when content-type is set to
        // 'application/json'") pra DELETE/GET sem corpo com esse header (ex:
        // excluir aviso no painel admin).
        headers: options.body != null ? { 'Content-Type': 'application/json', ...options.headers } : options.headers,
        signal: controller.signal,
      });
    } catch {
      // Timeout cai aqui também (abort) - sem status, igual falha de rede,
      // pra auth.tsx nunca tratar isso como sessão inválida.
      throw new ApiError(
        controller.signal.aborted
          ? 'O servidor demorou demais pra responder. Tente de novo.'
          : 'Não foi possível conectar ao servidor.'
      );
    }
    body = await response.json().catch(() => null);
  } finally {
    clearTimeout(timeout);
  }

  if (!response.ok) {
    if (response.status === 401) {
      const usedToken = bearerTokenOf(options.headers);
      if (usedToken) unauthorizedHandler?.(usedToken);
    }
    throw new ApiError(body?.message ?? 'Algo deu errado. Tente novamente.', response.status);
  }
  return body as T;
}

export function signup(name: string, email: string, password: string, phone?: string) {
  return request<AuthResponse>('/auth/signup', {
    method: 'POST',
    body: JSON.stringify(phone ? { name, email, password, phone } : { name, email, password }),
  });
}

export function requestPasswordReset(email: string) {
  return request<{ ok: true }>('/auth/forgot-password', {
    method: 'POST',
    body: JSON.stringify({ email }),
  });
}

export function login(email: string, password: string) {
  return request<AuthResponse>('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
}

export function googleAuth(idToken: string) {
  return request<AuthResponse>('/auth/google', {
    method: 'POST',
    body: JSON.stringify({ idToken }),
  });
}

// fullName só vem preenchido na 1ª autorização de cada conta (a Apple não
// manda de novo em logins seguintes) - ver /auth/apple no backend.
export function appleAuth(identityToken: string, fullName?: string) {
  return request<AuthResponse>('/auth/apple', {
    method: 'POST',
    body: JSON.stringify({ identityToken, fullName }),
  });
}

// "token" só vem quando o backend renova a sessão (token com mais de 7 dias
// ou antigo sem validade - ver lib/session-token.ts no backend): o
// AuthProvider troca o token salvo por esse. Ausente = continua o mesmo.
export function me(token: string) {
  return request<AuthUser & { token?: string }>('/auth/me', {
    headers: { Authorization: `Bearer ${token}` },
  });
}

// Botão "Reenviar" do aviso de "Confirme seu e-mail". alreadyVerified: a
// pessoa já tinha confirmado (ex: em outro aparelho) - nada foi enviado.
export function resendEmailVerification(token: string) {
  return request<{ ok: true; alreadyVerified?: boolean }>('/auth/verify-email/resend', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });
}

export function updateName(token: string, name: string) {
  return request<AuthUser>('/auth/me', {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ name }),
  });
}

// null apaga o número (só usado no iOS, onde o WhatsApp é opcional).
export function updatePhone(token: string, phone: string | null) {
  return request<AuthUser>('/auth/me', {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ phone }),
  });
}

// Sugestão pra pré-preencher o campo em Configurações - média do lucro
// diário dos últimos 30 dias.
export function getDailyGoalSuggestion(token: string) {
  return request<{ suggestion: number }>('/auth/daily-goal-suggestion', {
    headers: { Authorization: `Bearer ${token}` },
  });
}

// null limpa a meta (desliga a notificação de "Meta batida").
export function updateDailyGoal(token: string, dailyProfitGoal: number | null) {
  return request<AuthUser>('/auth/daily-goal', {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ dailyProfitGoal }),
  });
}

export function changePassword(token: string, currentPassword: string | undefined, newPassword: string) {
  return request<{ ok: true; token: string }>('/auth/change-password', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ currentPassword, newPassword }),
  });
}

export function deleteAccount(token: string, password: string | undefined) {
  return request<{ ok: true }>('/auth/me', {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ password }),
  });
}

export function savePushToken(token: string, pushToken: string) {
  return request<{ ok: true }>('/auth/push-token', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ token: pushToken }),
  });
}

// Chamado no logout - manda o token DESTE aparelho pra só desvincular ele
// (sair da conta pela web não pode cortar o push do celular da pessoa).
export function clearPushToken(token: string, pushToken: string) {
  return request<{ ok: true }>('/auth/push-token', {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ token: pushToken }),
  });
}

export type Shop = {
  id: string;
  shopName: string;
  status: string;
  connectedAt: string;
  disconnectedAt: string | null;
  provider: Marketplace;
  // null = nunca rodou. Usado pra saber se ainda vale a pena empurrar a
  // pessoa pra sincronizar o histórico completo (ver history-backfill-card).
  historyBackfillStatus: 'running' | 'done' | 'error' | null;
  // null = nenhuma sincronização do dia a dia rodou ainda (loja recém-
  // conectada) - usado pra não mostrar "R$ 0,00" cru antes da primeira
  // sincronização terminar (ver Início).
  syncStatus: 'running' | 'done' | 'error' | null;
  // null enquanto a loja não tem alíquota de imposto configurada - hoje só o
  // cálculo de lucro da Shopee usa isso de verdade.
  taxRatePercent: number | null;
  // Define a tabela de taxas da Shopee usada no Precificador (CPF paga taxa
  // fixa maior por item).
  taxpayerType: 'cnpj' | 'cpf';
  // null até o lojista configurar - a iFood não manda a comissão dela no
  // pedido, então só o cálculo de lucro de loja iFood usa isso.
  ifoodCommissionPercent: number | null;
  // false (padrão) = Plano Entrega (iFood entrega, sem custo ao lojista).
  // true = Plano Básico (o próprio lojista entrega, desconta o deliveryFee
  // do pedido do lucro). Só loja iFood usa.
  ifoodDeliveryBySeller: boolean;
};

export function getShops(token: string) {
  return request<{ shops: Shop[] }>('/shopee/shops', {
    headers: { Authorization: `Bearer ${token}` },
  });
}

// Quais marketplaces o servidor consegue conectar agora (credenciais
// configuradas) - o que vier false aparece cinza "Em breve" no menu.
export type MarketplaceAvailability = Record<'shopee' | 'mercado_livre' | 'ifood' | 'tiktok_shop' | 'food99', boolean>;

export function getMarketplaceAvailability(token: string) {
  return request<MarketplaceAvailability>('/marketplaces/availability', {
    headers: { Authorization: `Bearer ${token}` },
  });
}

export function disconnectShop(token: string, shopId: string) {
  return request<{ id: string; status: string; disconnectedAt: string }>(`/shops/${shopId}/disconnect`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: '{}',
  });
}

// Segunda metade da conexão Shopee / Mercado Livre / TikTok Shop (fluxo
// "flow=finalize", ver lib/marketplace-connection.ts): o callback do
// marketplace só devolve um código de uso único, e a loja só é vinculada aqui,
// se a conta logada for a mesma que iniciou a conexão. Erros: 403 = iniciada
// por outra conta, 410 = código vencido/já usado, 409 = loja em outra conta.
export function finalizeShopConnection(token: string, code: string) {
  return request<{ status: 'success'; marketplace: Marketplace; shopId: string }>('/shops/connections/finalize', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ code }),
  });
}

export function updateShopTaxpayerType(token: string, shopId: string, taxpayerType: 'cnpj' | 'cpf') {
  return request<{ id: string; taxpayerType: 'cnpj' | 'cpf' }>(`/shops/${shopId}/taxpayer-type`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ taxpayerType }),
  });
}

export function updateShopTaxRate(token: string, shopId: string, taxRatePercent: number | null) {
  return request<{ id: string; taxRatePercent: number | null }>(`/shops/${shopId}/tax-rate`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ taxRatePercent }),
  });
}

export function updateShopIfoodCommission(token: string, shopId: string, ifoodCommissionPercent: number | null) {
  return request<{ id: string; ifoodCommissionPercent: number | null }>(`/shops/${shopId}/ifood-commission`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ ifoodCommissionPercent }),
  });
}

export function updateShopIfoodDeliveryBySeller(token: string, shopId: string, ifoodDeliveryBySeller: boolean) {
  return request<{ id: string; ifoodDeliveryBySeller: boolean }>(`/shops/${shopId}/ifood-delivery-by-seller`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ ifoodDeliveryBySeller }),
  });
}

// 99Food não tem OAuth por redirecionamento (diferente de Shopee/ML/TikTok) -
// são 3 passos: pega o link de autorização (genérico, vale 7 dias), o
// lojista autoriza no site da 99Food e volta pro app sozinho (não há
// deep-link de retorno), aí busca as lojas autorizadas ainda não vinculadas
// (discover) pra ele escolher a dele pelo nome, e só então conecta de fato.
export function getFood99AuthorizeUrl(token: string) {
  return request<{ url: string }>('/food99/authorize-url', {
    headers: { Authorization: `Bearer ${token}` },
  });
}

export function discoverFood99Shops(token: string) {
  return request<{ shops: { shopId: string; shopName: string; phoneHint: string | null }[] }>('/food99/discover', {
    headers: { Authorization: `Bearer ${token}` },
  });
}

// phone precisa bater com o telefone cadastrado dessa loja na 99Food - trava
// contra vincular a loja errada (ver comentário em food99/routes.ts).
export function connectFood99Shop(token: string, food99ShopId: string, shopName: string, phone: string) {
  return request<{ status: string; shopId: string; shopName: string }>('/food99/connect', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ food99ShopId, shopName, phone }),
  });
}

export type Summary = {
  revenue: number;
  cost: number;
  shippingCost: number;
  shopeeFees: number;
  productCost: number;
  taxCost: number;
  profit: number;
  ordersCount: number;
  avgTicket: number;
  profitMargin: number;
  itemsMissingCost: number;
  trend: { date: string; profit: number; ordersCount: number }[];
};

export function getSummary(token: string, shopId: string, period: Period) {
  return request<Summary>(`/shops/${shopId}/summary?period=${period}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
}

// Soma o resumo de todas as lojas ativas da conta (qualquer marketplace) -
// usado pra "Todas as lojas" no Início e pro lucro vitalício das conquistas
// (que sempre precisa ser cross-loja, não só da loja selecionada no momento).
export function getCombinedSummary(token: string, period: Period) {
  return request<Summary>(`/summary?period=${period}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
}

// Previsão de lucro (Início) - pedidos comprados na Shopee que ainda não
// completaram, multiplicado pelo lucro médio dos pedidos concluídos
// recentemente. Estimativa, não é o lucro real que "Você lucrou" mostra.
export type OrderForecast = { pendingCount: number; projectedProfit: number; projectedRevenue: number; readyToShipCount: number };

export function getOrderForecast(token: string, shopId: string) {
  return request<OrderForecast>(`/shops/${shopId}/order-forecast`, {
    headers: { Authorization: `Bearer ${token}` },
  });
}

export function getCombinedOrderForecast(token: string) {
  return request<OrderForecast>('/order-forecast', {
    headers: { Authorization: `Bearer ${token}` },
  });
}

// Detalhe dos pedidos por trás da previsão acima - abre ao tocar no card.
// shopName só vem preenchido na versão combinada (uma loja só não precisa
// dizer o nome dela de novo).
export type PendingOrder = {
  orderSn: string;
  status: string;
  orderDate: string;
  shopName?: string;
  provider: Marketplace;
  product: string | null;
  estimatedProfit: number;
};

export function getPendingOrders(token: string, shopId: string) {
  return request<PendingOrder[]>(`/shops/${shopId}/order-forecast/pending`, {
    headers: { Authorization: `Bearer ${token}` },
  });
}

export function getCombinedPendingOrders(token: string) {
  return request<PendingOrder[]>('/order-forecast/pending', {
    headers: { Authorization: `Bearer ${token}` },
  });
}

// from/to (ISO) pro relatório de ano/mês específico em Relatórios - period
// só cobre os presets fixos (hoje/7d/30d/all), não um intervalo arbitrário.
export function getSummaryRange(token: string, shopId: string, from: Date, to: Date) {
  const query = `from=${from.toISOString()}&to=${to.toISOString()}`;
  return request<Summary>(`/shops/${shopId}/summary?${query}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
}

// Mesma ideia de getSummaryRange, somado pra todas as lojas ativas - o
// backend (/summary) já aceita from/to além de period, então não precisa de
// rota nova.
export function getCombinedSummaryRange(token: string, from: Date, to: Date) {
  const query = `from=${from.toISOString()}&to=${to.toISOString()}`;
  return request<Summary>(`/summary?${query}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
}

export type ShopeeProduct = {
  shopeeItemId: string;
  name: string;
  image: string | null;
  price: number | null;
  costPrice: number | null;
  profit: number | null;
  revenue: number | null;
  orders: number;
  quantitySold: number;
  // Preenchidos só no cliente no modo "Todas as lojas" (ver produtos.tsx),
  // igual Order.shopName - a API nunca manda isso, cada chamada já é de
  // uma loja só. shopId é o que permite editar custo mesmo no combinado -
  // salvar agrupa por ele antes de chamar saveProductCosts.
  shopName?: string;
  shopId?: string;
};

export function getShopeeProducts(token: string, shopId: string, period: Period, force = false) {
  const query = `period=${period}${force ? '&force=true' : ''}`;
  return request<{ products: ShopeeProduct[] }>(`/shops/${shopId}/shopee-products?${query}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
}

// Totais do "Relatório por produto" (Relatórios) pro period escolhido ali
// dentro - independente do period fixo do resto da tela. pendingOrders nunca
// é filtrado por period, igual o card de previsão: é sempre o que está em
// aberto agora pra esse produto.
export type ProductReportPendingOrder = {
  orderSn: string;
  status: string;
  orderDate: string;
  quantity: number;
  provider: Marketplace;
};

export type ProductReport = {
  revenue: number;
  profit: number | null;
  quantitySold: number;
  ordersCount: number;
  itemsMissingCost: number;
  pendingOrders: ProductReportPendingOrder[];
};

export function getProductReport(token: string, shopId: string, itemId: string, period: Period, name?: string) {
  const query = `period=${period}${name ? `&name=${encodeURIComponent(name)}` : ''}`;
  return request<ProductReport>(`/shops/${shopId}/products/${encodeURIComponent(itemId)}/report?${query}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
}

export function saveProductCost(token: string, shopId: string, shopeeItemId: string, name: string, costPrice: number) {
  return request(`/shops/${shopId}/products`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ shopeeItemId, name, costPrice }),
  });
}

// Itens vendidos que não batem com nenhum produto do catálogo atual da
// Shopee (normalmente porque foram excluídos de lá) - a tela normal de
// Produtos não mostra eles, então ficam pra sempre "sem custo" sem essa lista.
export type OrphanProduct = { shopeeItemId: string; name: string | null; ordersAffected: number };

export function getOrphanProducts(token: string, shopId: string) {
  return request<{ orphans: OrphanProduct[] }>(`/shops/${shopId}/orphan-products`, {
    headers: { Authorization: `Bearer ${token}` },
  });
}

export type ProductCostInput = { shopeeItemId: string; name: string; costPrice: number };

export function saveProductCosts(token: string, shopId: string, items: ProductCostInput[]) {
  return request(`/shops/${shopId}/products/batch`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ items }),
  });
}

export type OrderLineItem = {
  id: string;
  productName: string;
  quantity: number;
  salePrice: number;
  shippingFeeAllocated: number;
  shopeeFeeAllocated: number;
  taxAllocated: number;
  productCostSnapshot: number | null;
  profit: number | null;
};

export type Order = {
  id: string;
  shopeeOrderSn: string;
  orderStatus: string;
  orderDate: string;
  revenue: number;
  profit: number | null;
  itemsMissingCost: number;
  lineItems: OrderLineItem[];
  // Preenchido só no cliente ao combinar pedidos de várias lojas (ver
  // pedidos.tsx, modo "Todas as lojas") - a resposta da API em si nunca
  // manda isso, já que cada chamada já é por uma loja só.
  shopName?: string;
  // Idem - preenchido no cliente (os dois modos, combinado ou loja única) a
  // partir da loja já conhecida, pra "Taxa Shopee"/"Taxa Mercado Livre" no
  // detalhe do pedido não ficar fixo errado pra loja ML.
  provider?: Marketplace;
};

export function getOrders(token: string, shopId: string, period: Period) {
  return request<{ orders: Order[] }>(`/shops/${shopId}/orders?period=${period}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
}

// Sync roda em segundo plano no servidor, igual ao backfill de histórico -
// travar a requisição inteira até terminar é o que mais pesa quando muita
// gente sincroniza ao mesmo tempo. startSync só dispara, getSyncStatus é o
// que o app usa pra acompanhar (polling).
export type SyncStatus = { status: 'idle' | 'running' | 'done' | 'error'; ordersSynced: number; error?: string | null };

export function startSync(token: string, shopId: string) {
  return request<SyncStatus>(`/shops/${shopId}/sync`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: '{}',
  });
}

export function getSyncStatus(token: string, shopId: string) {
  return request<SyncStatus>(`/shops/${shopId}/sync`, {
    headers: { Authorization: `Bearer ${token}` },
  });
}

// Sync normal só cobre os últimos 15 dias (limite da própria API da
// Shopee) - esse backfill varre até 1 ano pra trás em blocos de 15 dias, pra
// relatórios de mês/ano específico terem dado de verdade. Roda em segundo
// plano no servidor (pode levar minutos numa loja com muito histórico, tempo
// demais pra segurar numa requisição só) - startSyncHistory só dispara,
// getSyncHistoryStatus é o que o app usa pra acompanhar (polling).
// Endpoint é "/backfill", não ".../sync/history" - bloqueadores de anúncio
// costumam ter regra pra barrar qualquer URL com "/sync/" no caminho (usado
// por ad-tech pra sincronizar cookies), e como isso aqui é consultado a cada
// poucos segundos por minutos, esse endpoint concentra muito mais chamadas
// que qualquer outro da página - exatamente o que aconteceu em produção.
export type SyncHistoryStatus = {
  status: 'idle' | 'running' | 'done' | 'error';
  ordersSynced: number;
  windowsDone: number;
  windowsTotal: number;
  error?: string | null;
};

export function startSyncHistory(token: string, shopId: string) {
  return request<SyncHistoryStatus>(`/shops/${shopId}/backfill`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: '{}',
  });
}

export function getSyncHistoryStatus(token: string, shopId: string) {
  return request<SyncHistoryStatus>(`/shops/${shopId}/backfill`, {
    headers: { Authorization: `Bearer ${token}` },
  });
}

export type SalesUsage = {
  ordersThisMonth: number;
  salesLimit: number | null;
  overLimit: boolean;
  blocked: boolean;
  graceDaysLeft: number | null;
};

export function getSalesUsage(token: string) {
  return request<SalesUsage>('/plans/usage', {
    headers: { Authorization: `Bearer ${token}` },
  });
}

export type BillingPeriod = 'monthly' | 'annual';
export type Plan = {
  key: string;
  groupKey: string;
  billingPeriod: BillingPeriod;
  trialEligible: boolean;
  name: string;
  salesLimit: number | null;
  integrationsLimit: number | null;
  priceOriginal: number | null;
  priceCurrent: number | null;
};

export function getPlans() {
  return request<{ plans: Plan[] }>('/plans');
}

// Valor proporcional (upgrade no meio do ciclo) de cada plano - mapa por
// "key" do plano, só com os que têm valor aplicável agora (ver
// computeUpgradePreview no backend). Não cria cobrança nenhuma, só calcula.
export function getUpgradePreview(token: string) {
  return request<Record<string, number>>('/plans/upgrade-preview', {
    headers: { Authorization: `Bearer ${token}` },
  });
}

export function selectPlan(token: string, key: string, couponCode?: string) {
  // checkoutUrl vem preenchido quando precisa pagar agora (abre no
  // navegador - o cliente escolhe Pix ou cartão na página da HyperCash);
  // null quando é um teste grátis recém-começado, sem nada a cobrar ainda.
  // upgradeAmount só vem preenchido no caso específico de upgrade no meio
  // do ciclo (cobrança proporcional) - é diferente do preço cheio do plano
  // já mostrado no card, por isso precisa aparecer explícito (reportado ao
  // vivo: card mostrava R$157,60, checkout abria em R$75,22 sem explicação).
  return request<AuthUser & { checkoutUrl: string | null; upgradeAmount?: number | null }>('/plans/select', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ key, couponCode }),
  });
}

export function getCheckoutUrl(token: string) {
  return request<{ checkoutUrl: string | null }>('/plans/checkout-url', {
    headers: { Authorization: `Bearer ${token}` },
  });
}

// Não usado mais em nenhuma chamada (migração Mercado Pago -> HyperCash, ver
// conversa) - mantido só porque pix-payment-modal.tsx ainda importa o tipo
// (componente deixado no repo sem uso, não apagado).
export type PixCharge = { qrCode: string; qrCodeBase64: string; expiresAt: string; amount: number };

export type CouponPreview = { code: string; percentOff: number };

export function validateCoupon(token: string, code: string) {
  return request<CouponPreview>('/coupons/validate', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ code }),
  });
}

// Chamado ANTES de iniciar a compra no StoreKit - o token devolvido aqui vai
// como appAccountToken na compra, pra toda transação/notificação dessa
// assinatura voltar sabendo de qual conta Lucrei se trata (ver
// /billing/apple/webhook no backend).
export function getAppleAppAccountToken(token: string) {
  return request<{ token: string }>('/billing/apple/app-account-token', {
    headers: { Authorization: `Bearer ${token}` },
  });
}

export function verifyApplePurchase(token: string, signedTransactionInfo: string) {
  return request<AuthUser>('/billing/apple/verify-purchase', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ signedTransactionInfo }),
  });
}

export function cancelPlan(token: string) {
  return request<AuthUser>('/plans/cancel', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: '{}',
  });
}

export function getClaimedRewardTiers(token: string) {
  return request<{ claimedTiers: number[] }>('/rewards/claims', {
    headers: { Authorization: `Bearer ${token}` },
  });
}

export type ClaimRewardInput = {
  tierThreshold: number;
  fullName: string;
  phone?: string;
  addressLine: string;
  city: string;
  state: string;
  zipCode: string;
};

export function claimReward(token: string, input: ClaimRewardInput) {
  return request<{ ok: true }>('/rewards/claim', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(input),
  });
}

// ---- Admin (só pra conta configurada em ADMIN_EMAILS no backend) ----

export type AdminUser = {
  id: string;
  email: string;
  name: string | null;
  phone: string | null;
  subscriptionStatus: SubscriptionStatus;
  planName: string | null;
  shopsCount: number;
  createdAt: string;
  trialEndsAt: string | null;
  // Fim do período pago da assinatura atual e prazo do aviso de vencimento
  // (ver paid-period-expiry.ts no backend).
  paidUntil?: string | null;
  paymentDueAt?: string | null;
  paymentProvider?: string | null;
};

export function getAdminUsers(token: string) {
  return request<AdminUser[]>('/admin/users', { headers: { Authorization: `Bearer ${token}` } });
}

export type AdminRewardClaim = {
  id: string;
  userEmail: string;
  tierThreshold: number;
  fullName: string;
  phone: string | null;
  addressLine: string;
  city: string;
  state: string;
  zipCode: string;
  createdAt: string;
  fulfilledAt: string | null;
};

export function getAdminRewardClaims(token: string) {
  return request<AdminRewardClaim[]>('/admin/reward-claims', { headers: { Authorization: `Bearer ${token}` } });
}

export function setAdminRewardClaimFulfilled(token: string, id: string, fulfilled: boolean) {
  return request<{ id: string; fulfilledAt: string | null }>(`/admin/reward-claims/${id}`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ fulfilled }),
  });
}

export type AdminSyncIssue = {
  shopId: string;
  shopName: string;
  provider: Marketplace;
  userEmail: string;
  syncStatus: string | null;
  syncError: string | null;
  syncStartedAt: string | null;
  historyBackfillStatus: string | null;
  historyBackfillError: string | null;
  historyBackfillStartedAt: string | null;
};

export function getAdminSyncIssues(token: string) {
  return request<AdminSyncIssue[]>('/admin/sync-issues', { headers: { Authorization: `Bearer ${token}` } });
}

export type AdminMetrics = {
  totalUsers: number;
  usersByStatus: { status: SubscriptionStatus; count: number }[];
  activeSubscriptions: number;
  mrrEstimate: number;
  shopsByProvider: { provider: Marketplace; count: number }[];
};

export function getAdminMetrics(token: string) {
  return request<AdminMetrics>('/admin/metrics', { headers: { Authorization: `Bearer ${token}` } });
}

export type Announcement = {
  id: string;
  title: string;
  body: string;
  imageUrl: string | null;
  linkUrl: string | null;
  active: boolean;
  position: number;
  createdAt: string;
  updatedAt: string;
};

export type AnnouncementInput = {
  title: string;
  body: string;
  imageUrl?: string | null;
  linkUrl?: string | null;
  active?: boolean;
  position?: number;
};

// Painel "Novidades" na Início - só os ativos.
export function getAnnouncements(token: string) {
  return request<Announcement[]>('/announcements', { headers: { Authorization: `Bearer ${token}` } });
}

export function getAdminAnnouncements(token: string) {
  return request<Announcement[]>('/admin/announcements', { headers: { Authorization: `Bearer ${token}` } });
}

export function createAdminAnnouncement(token: string, input: AnnouncementInput) {
  return request<Announcement>('/admin/announcements', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(input),
  });
}

export function updateAdminAnnouncement(token: string, id: string, input: Partial<AnnouncementInput>) {
  return request<Announcement>(`/admin/announcements/${id}`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(input),
  });
}

export function deleteAdminAnnouncement(token: string, id: string) {
  return request<void>(`/admin/announcements/${id}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
}
