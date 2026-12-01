import Ionicons from '@expo/vector-icons/Ionicons';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  Dimensions,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  View,
  type TextStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Text, TextInput } from '@/components/text';
import { BlurredValue } from '@/components/blurred-value';
import { Button } from '@/components/button';
import { MarketplaceBadge } from '@/components/marketplace-badge';
import { PageHeader } from '@/components/page-header';
import { PastDueBanner } from '@/components/past-due-banner';
import { Reveal } from '@/components/reveal';
import { Screen } from '@/components/screen';
import { ShopPicker } from '@/components/shop-picker';
import { ToastBanner, useToast } from '@/components/toast';
import { UsageBar } from '@/components/usage-bar';
import {
  ApiError,
  getOrders,
  getSalesUsage,
  getSyncStatus,
  startSync,
  type Order,
  type OrderLineItem,
  type SalesUsage,
} from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useDataRefresh } from '@/lib/data-refresh';
import { formatBRL } from '@/lib/format';
import { MARKETPLACE_FEE_LABELS, type Marketplace } from '@/lib/marketplace';
import { ORDER_STATUS_LABELS as STATUS_LABELS } from '@/lib/order-status-labels';
import { PERIOD_TO_API, PERIODS, usePeriod } from '@/lib/period';
import { useModalPresentation, webCapWidth } from '@/lib/responsive';
import { useSelectedShop } from '@/lib/selected-shop';
import { useSubscriptionAccess } from '@/lib/subscription-access';
import { useColors } from '@/lib/theme';

type LoadState = 'loading' | 'no-shop' | 'ready' | 'error';

const dateFormatter = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

// Sem o contorno de foco padrão do navegador - o campo de busca já tem a
// própria borda de vidro em volta, e o contorno retangular por dentro dela
// ficava torto.
const webNoOutline: TextStyle | undefined =
  Platform.OS === 'web' ? ({ outlineStyle: 'none' } as unknown as TextStyle) : undefined;

type Ink = 'success' | 'danger' | 'textMuted';

// Só a cor do selo de status: verde pra concluído, vermelho pra
// cancelado/devolução, neutro pro resto (em andamento).
function statusInk(status: string): Ink {
  if (/CANCEL|RETURN/i.test(status)) return 'danger';
  if (/COMPLETED|CONCLUDED|DELIVERED/i.test(status)) return 'success';
  return 'textMuted';
}

function BreakdownRow({ label, value, isTotal }: { label: string; value: string; isTotal?: boolean }) {
  const Colors = useColors();
  return (
    <View className="flex-row items-center justify-between gap-3 py-1.5">
      <Text className={isTotal ? 'text-sm font-semibold text-lucrei-text' : 'text-sm text-lucrei-textMuted'}>
        {label}
      </Text>
      <Text
        className={isTotal ? 'font-display text-lg font-bold' : 'text-sm font-semibold text-lucrei-text'}
        style={isTotal ? { color: Colors.gold } : undefined}>
        {value}
      </Text>
    </View>
  );
}

function ItemBreakdown({ item, provider }: { item: OrderLineItem; provider?: Marketplace }) {
  const Colors = useColors();
  const feeLabel = MARKETPLACE_FEE_LABELS[provider ?? 'shopee'];
  const divider = { borderTopWidth: 1, borderTopColor: `${Colors.text}14` };
  return (
    <View
      className="rounded-2xl border p-4"
      style={{ borderColor: `${Colors.text}1F`, backgroundColor: `${Colors.surfaceAlt}99` }}>
      <Text className="text-sm font-semibold leading-5 text-lucrei-text">
        {item.productName} {item.quantity > 1 ? `× ${item.quantity}` : ''}
      </Text>
      <View className="mt-3 pt-2" style={divider}>
        <BreakdownRow label="Venda" value={formatBRL(item.salePrice)} />
        <BreakdownRow label="− Frete alocado" value={formatBRL(item.shippingFeeAllocated)} />
        <BreakdownRow label={feeLabel} value={formatBRL(item.shopeeFeeAllocated)} />
        {item.taxAllocated > 0 && <BreakdownRow label="− Imposto" value={formatBRL(item.taxAllocated)} />}
        <BreakdownRow
          label="− Custo do produto"
          value={item.productCostSnapshot != null ? formatBRL(item.productCostSnapshot) : 'não informado'}
        />
        <View className="mt-1 pt-2" style={divider}>
          <BreakdownRow
            label="Lucro do item"
            value={item.profit != null ? formatBRL(item.profit) : 'não calculado'}
            isTotal
          />
        </View>
      </View>
    </View>
  );
}

function OrderDetailModal({ order, onClose }: { order: Order | null; onClose: () => void }) {
  const Colors = useColors();
  const modal = useModalPresentation();
  return (
    <Modal visible={order != null} animationType="slide" transparent onRequestClose={onClose}>
      <View className={`flex-1 ${modal.overlayClassName} ${modal.overlayBgClassName}`}>
        <SafeAreaView
          edges={['bottom']}
          style={{ maxHeight: Dimensions.get('window').height * 0.85, ...modal.panelWidthStyle }}
          className={`${modal.panelClassName} bg-lucrei-bg`}>
          <View
            className="flex-row items-center justify-between gap-3 border-b px-5 py-4"
            style={{ borderColor: `${Colors.text}14` }}>
            <View className="flex-1">
              <Text className="font-display text-lg font-bold text-lucrei-text" numberOfLines={1}>
                {order?.shopeeOrderSn}
              </Text>
              <Text className="mt-0.5 text-xs text-lucrei-textMuted">Como calculamos o lucro desse pedido</Text>
            </View>
            <Pressable
              onPress={onClose}
              hitSlop={8}
              className="h-9 w-9 items-center justify-center rounded-full border"
              style={{ borderColor: `${Colors.text}1F`, backgroundColor: `${Colors.surfaceAlt}99` }}>
              <Ionicons name="close" size={18} color={Colors.text} />
            </Pressable>
          </View>

          <ScrollView style={{ flexShrink: 1 }} contentContainerClassName="gap-3 p-5">
            {order?.lineItems.map((item) => (
              <ItemBreakdown key={item.id} item={item} provider={order.provider} />
            ))}
          </ScrollView>
        </SafeAreaView>
      </View>
    </Modal>
  );
}

// Placeholder no lugar do valor real quando a conta está sobre o limite (na
// carência) - cria a mesma sensação de "borrado" sem depender de blur/filtro
// de CSS, que não é suportado de forma consistente no nativo.
function OrderRow({ order, onPress, locked }: { order: Order; onPress: () => void; locked: boolean }) {
  const Colors = useColors();
  const hasProfit = order.profit !== null;
  const ink = Colors[statusInk(order.orderStatus)];

  return (
    // Superfície translúcida com borda de vidro, sem BlurView - a lista pode
    // ter centenas de pedidos e um blur de verdade por linha pesa na rolagem.
    <Pressable
      onPress={onPress}
      className="rounded-[20px] border p-4"
      style={{ borderColor: `${Colors.text}1F`, backgroundColor: `${Colors.surface}B3` }}>
      <View className="flex-row items-center gap-3">
        <View
          className="h-11 w-11 items-center justify-center rounded-[14px] border"
          style={{ borderColor: `${Colors.text}14`, backgroundColor: `${Colors.surfaceAlt}CC` }}>
          {order.provider ? (
            <MarketplaceBadge provider={order.provider} size={22} />
          ) : (
            <Ionicons name="receipt-outline" size={18} color={Colors.textMuted} />
          )}
        </View>

        <View className="flex-1">
          <Text className="text-sm font-semibold text-lucrei-text" numberOfLines={1}>
            {order.shopeeOrderSn}
          </Text>
          <Text className="mt-0.5 text-xs text-lucrei-textMuted">{dateFormatter.format(new Date(order.orderDate))}</Text>
        </View>

        <View className="items-end gap-1">
          {locked ? (
            <View className="flex-row items-center gap-1.5">
              <Ionicons name="lock-closed" size={13} color={Colors.textMuted} />
              <BlurredValue width={100} />
            </View>
          ) : hasProfit ? (
            <Text
              className="text-base font-bold"
              style={{ color: order.profit! >= 0 ? Colors.success : Colors.danger }}>
              {`Lucro: ${formatBRL(order.profit!)}`}
            </Text>
          ) : null}
          {locked ? <BlurredValue width={80} /> : (
            <Text className="text-xs text-lucrei-textMuted">Venda: {formatBRL(order.revenue)}</Text>
          )}
        </View>
      </View>

      <View className="mt-3 flex-row items-center gap-1.5 pt-3" style={{ borderTopWidth: 1, borderTopColor: `${Colors.text}14` }}>
        <View className="flex-1 flex-row flex-wrap items-center gap-1.5">
          {!locked && !hasProfit && (
            // Custo faltando é um "falta fazer", não um resultado - selo
            // dourado de aviso em vez de texto apagado.
            <View
              className="flex-row items-center gap-1 rounded-full border px-2.5 py-1"
              style={{ borderColor: `${Colors.gold}40`, backgroundColor: `${Colors.gold}1F` }}>
              <Ionicons name="alert-circle" size={12} color={Colors.gold} />
              <Text className="text-[11px] font-semibold" style={{ color: Colors.gold }}>
                Custo não informado
              </Text>
            </View>
          )}
          <View className="flex-row items-center gap-1.5 rounded-full px-2.5 py-1" style={{ backgroundColor: `${ink}1F` }}>
            <View className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: ink }} />
            <Text className="text-[11px] font-semibold" style={{ color: ink }}>
              {STATUS_LABELS[order.orderStatus] ?? order.orderStatus}
            </Text>
          </View>
          {order.shopName && (
            <View className="rounded-full px-2.5 py-1" style={{ backgroundColor: `${Colors.text}0F` }}>
              <Text className="text-[11px] font-medium text-lucrei-textMuted" numberOfLines={1}>
                {order.shopName}
              </Text>
            </View>
          )}
          {!locked && order.itemsMissingCost > 0 && hasProfit && (
            <View className="flex-row items-center gap-1 rounded-full px-2.5 py-1" style={{ backgroundColor: `${Colors.gold}1F` }}>
              <Ionicons name="alert-circle" size={11} color={Colors.gold} />
              <Text className="text-[11px] font-semibold" style={{ color: Colors.gold }}>
                {order.itemsMissingCost} item(ns) sem custo
              </Text>
            </View>
          )}
        </View>
        <Ionicons name="chevron-forward" size={15} color={Colors.textMuted} />
      </View>
    </Pressable>
  );
}

// Estado vazio/erro da tela: ícone num círculo dourado, a frase e (quando
// tem o que fazer) um botão.
function EmptyState({
  icon,
  message,
  children,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  message: string;
  children?: ReactNode;
}) {
  const Colors = useColors();
  return (
    <View className="mt-10 items-center gap-4 px-4">
      <View className="h-20 w-20 items-center justify-center rounded-full" style={{ backgroundColor: `${Colors.gold}1F` }}>
        <Ionicons name={icon} size={34} color={Colors.gold} />
      </View>
      <Text className="max-w-[320px] text-center text-sm leading-5 text-lucrei-textMuted">{message}</Text>
      {children}
    </View>
  );
}

export default function PedidosScreen() {
  const { state, refreshUser } = useAuth();
  // Token em vez do objeto "state" inteiro: refreshUser() troca "state" por
  // um objeto novo a cada chamada (mesmo com os mesmos dados). Como "load"
  // aqui embaixo roda direto num useEffect(() => load(), [load]), qualquer
  // refresh de usuário em outro lugar do app (ex: polling da tela de Pix)
  // recarregava os pedidos de novo sem necessidade.
  const token = state.status === 'authenticated' ? state.token : null;
  const Colors = useColors();
  const { shops, selectedShop, viewingAll, loaded: shopsLoaded } = useSelectedShop();
  // useMemo (não só shops.filter direto) é essencial aqui - .filter() sempre
  // devolve um array NOVO, e activeShops é dependência do useCallback "load"
  // abaixo. Sem memoizar, cada render recriava load, o que recriava o
  // useFocusEffect, que chamava load() de novo, causando um loop infinito de
  // requisições (visto ao vivo: centenas de chamadas em segundos, travando
  // no rate limit com erro 429).
  const activeShops = useMemo(() => shops.filter((s) => s.status === 'active'), [shops]);
  const { period, setPeriod } = usePeriod();
  const { refreshSignal } = useDataRefresh();
  const [loadState, setLoadState] = useState<LoadState>('loading');
  const [orders, setOrders] = useState<Order[]>([]);
  const [usage, setUsage] = useState<SalesUsage | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [search, setSearch] = useState('');
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);
  const { toast, opacity: toastOpacity, show: showToast } = useToast();
  const subscriptionAccess = useSubscriptionAccess();
  const isOverLimit = (usage?.overLimit ?? false) || subscriptionAccess.isPastDue;
  // Trocar de período com a tela já pronta mantém loadState em 'ready' (de
  // propósito, pra não piscar a tela inteira de loading) - sem isso, nada
  // avisa que a lista está recalculando enquanto o pedido não volta. Mas
  // trocar de LOJA precisa continuar mostrando loading - senão o pedido da
  // loja anterior fica na tela com cara de travado (reportado ao vivo).
  const [reloading, setReloading] = useState(false);
  const prevShopKeyRef = useRef<string | null>(null);

  const filteredOrders = orders.filter((o) =>
    o.shopeeOrderSn.toLowerCase().includes(search.trim().toLowerCase())
  );

  const load = useCallback(async () => {
    if (!token || !shopsLoaded) return;
    if (viewingAll ? activeShops.length === 0 : !selectedShop) {
      setLoadState('no-shop');
      return;
    }
    const shopKey = viewingAll ? 'all' : (selectedShop?.id ?? null);
    const shopChanged = prevShopKeyRef.current !== shopKey;
    prevShopKeyRef.current = shopKey;

    setLoadState((prev) => (prev === 'ready' && !shopChanged ? prev : 'loading'));
    if (shopChanged) setOrders([]);
    setReloading(true);
    try {
      // Combinado: busca cada loja em paralelo, marca cada pedido com o nome
      // da loja de origem (pra distinguir na lista) e junta tudo ordenado
      // por data - igual o backend já devolve pra uma loja só.
      const ordersPromise = viewingAll
        ? Promise.all(activeShops.map((shop) => getOrders(token, shop.id, PERIOD_TO_API[period]))).then((results) =>
            results
              .flatMap((r, i) => r.orders.map((o) => ({ ...o, shopName: activeShops[i].shopName, provider: activeShops[i].provider })))
              .sort((a, b) => (a.orderDate < b.orderDate ? 1 : -1))
          )
        : getOrders(token, selectedShop!.id, PERIOD_TO_API[period]).then((r) =>
            r.orders.map((o) => ({ ...o, provider: selectedShop!.provider }))
          );
      const [orders, salesUsage] = await Promise.all([ordersPromise, getSalesUsage(token)]);
      setOrders(orders);
      setUsage(salesUsage);
      setLoadState('ready');
    } catch {
      setLoadState('error');
    } finally {
      setReloading(false);
    }
  }, [token, shopsLoaded, selectedShop, period, viewingAll, activeShops]);

  // Só useFocusEffect (dispara no mount e a cada vez que a tela ganha foco) -
  // um useEffect(load, [load]) junto disparava a MESMA busca duas vezes em
  // paralelo (getOrders + getSalesUsage repetidos) toda vez que a tela abria
  // ou o período mudava, dobrando a espera à toa.
  useFocusEffect(
    useCallback(() => {
      load();
      // Status de pagamento (subscriptionBlocked/subscriptionGraceDaysLeft)
      // só atualiza quando o objeto "user" é recarregado - sem isso, essa
      // tela continuava mostrando um aviso de carência desatualizado até o
      // usuário passar pela tela Início (a única que já chamava isso).
      refreshUser();
    }, [load, refreshUser])
  );

  // Pedido concluído chegando via push (ver DataRefreshProvider em
  // _layout.tsx) - recarrega sozinho, sem esperar o usuário puxar pra
  // atualizar. refreshSignal > 0 evita recarregar de novo no mount (o
  // useFocusEffect acima já cobre isso).
  useEffect(() => {
    if (refreshSignal > 0) load();
  }, [refreshSignal, load]);

  async function handleRefresh() {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }

  // Sync roda solto no servidor (não trava a requisição até terminar - ver
  // routes.ts), então o app acompanha por polling. Tolera falha passageira
  // de conexão (~1min de tentativas) em vez de desistir na primeira, já que
  // o trabalho continua rodando do outro lado independente do navegador.
  const pollSyncUntilDone = useCallback(async () => {
    setSyncing(true);
    const MAX_CONSECUTIVE_FAILURES = 15;
    let consecutiveFailures = 0;
    try {
      // eslint-disable-next-line no-constant-condition
      while (true) {
        await new Promise((r) => setTimeout(r, 3000));
        if (!token || !selectedShop) break;
        let status;
        try {
          status = await getSyncStatus(token, selectedShop.id);
        } catch (err) {
          consecutiveFailures++;
          if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
            showToast({
              title: 'Não deu certo dessa vez',
              message: err instanceof ApiError ? err.message : 'Verifique sua internet e tente de novo.',
              tone: 'error',
            });
            break;
          }
          continue;
        }
        consecutiveFailures = 0;
        if (status.status === 'done') {
          const title = status.ordersSynced > 0 ? 'Novidades por aqui!' : 'Tudo em dia';
          const message =
            status.ordersSynced === 0
              ? 'Nenhum pedido novo encontrado nesse período.'
              : status.ordersSynced === 1
                ? '1 pedido foi sincronizado e já está com o lucro calculado.'
                : `${status.ordersSynced} pedidos foram sincronizados e já estão com o lucro calculado.`;
          showToast({ title, message, tone: 'success' });
          await load();
          break;
        }
        if (status.status === 'error') {
          showToast({
            title: 'Não deu certo dessa vez',
            message: status.error ?? 'Tenta de novo em instantes.',
            tone: 'error',
          });
          break;
        }
      }
    } finally {
      setSyncing(false);
    }
  }, [token, selectedShop, load, showToast]);

  // Se a tela recarregar no meio de um sync que já estava rodando, volta a
  // acompanhar em vez de deixar o botão parado sem refletir o servidor.
  useEffect(() => {
    if (!token || !selectedShop) return;
    getSyncStatus(token, selectedShop.id)
      .then((status) => {
        if (status.status === 'running') pollSyncUntilDone();
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedShop?.id]);

  async function handleSync() {
    if (!token || !selectedShop) return;
    // Trava o botão JÁ AQUI, antes do await - senão sobra uma janela (a
    // duração da própria chamada de rede) em que o clique ainda não voltou
    // e o botão continua parecendo destravado, dando pra clicar de novo,
    // trocar de aba e voltar etc.
    setSyncing(true);
    try {
      await startSync(token, selectedShop.id);
    } catch (err) {
      setSyncing(false);
      showToast({
        title: 'Não deu certo dessa vez',
        message: err instanceof ApiError ? err.message : 'Tenta de novo em instantes.',
        tone: 'error',
      });
      return;
    }
    pollSyncUntilDone();
  }

  return (
    <Screen>
      <ToastBanner toast={toast} opacity={toastOpacity} />

      <Reveal>
        <PageHeader
          title="Pedidos"
          subtitle="Lucro de cada pedido sincronizado."
          right={
            /* Sincronizar é uma ação por loja - sem uma loja específica
               selecionada (modo "Todas as lojas"), não tem o que o botão faria. */
            loadState === 'ready' && !viewingAll ? (
              <Pressable
                onPress={handleSync}
                disabled={syncing}
                className="h-11 w-11 items-center justify-center rounded-full border"
                style={{
                  borderColor: `${Colors.gold}59`,
                  backgroundColor: `${Colors.gold}14`,
                  opacity: syncing ? 0.5 : 1,
                }}>
                {syncing ? (
                  <ActivityIndicator size="small" color={Colors.gold} />
                ) : (
                  <Ionicons name="sync" size={18} color={Colors.gold} />
                )}
              </Pressable>
            ) : null
          }
        />
      </Reveal>
      {activeShops.length > 1 && <ShopPicker />}

      {usage && <UsageBar usage={usage} />}
      <PastDueBanner />

      <View className="mt-5 flex-row items-center gap-3">
        <View
          className="flex-row self-start rounded-2xl border p-1"
          style={{ borderColor: `${Colors.text}1F`, backgroundColor: `${Colors.surfaceAlt}99` }}>
          {PERIODS.map((p) => {
            const active = p === period;
            return (
              <Pressable
                key={p}
                onPress={() => setPeriod(p)}
                className="rounded-xl px-4 py-2"
                style={{ backgroundColor: active ? Colors.gold : 'transparent' }}>
                <Text
                  className={active ? 'text-xs font-bold' : 'text-xs font-medium'}
                  style={{ color: active ? Colors.onGold : Colors.textMuted }}>
                  {p}
                </Text>
              </Pressable>
            );
          })}
        </View>
        {loadState === 'ready' && reloading && <ActivityIndicator size="small" color={Colors.gold} />}
      </View>

      {loadState === 'ready' && (
        <Text className="mt-4 text-xs font-bold uppercase tracking-widest text-lucrei-textMuted">
          {orders.length} {orders.length === 1 ? 'pedido' : 'pedidos'} nesse período
        </Text>
      )}

      {loadState === 'loading' && (
        <View className="mt-10 items-center">
          <ActivityIndicator color={Colors.gold} />
        </View>
      )}

      {loadState === 'no-shop' && (
        <EmptyState
          icon="storefront-outline"
          message="Conecte uma loja Shopee, Mercado Livre, iFood, TikTok Shop ou 99Food na tela Início pra ver seus pedidos aqui."
        />
      )}

      {loadState === 'error' && (
        <EmptyState icon="cloud-offline-outline" message="Não foi possível carregar seus pedidos.">
          <Button label="Tentar de novo" variant="outline" size="sm" fullWidth={false} style={{ alignSelf: 'center' }} onPress={load} />
        </EmptyState>
      )}

      {loadState === 'ready' && (
        <>
          <View
            className="mt-3 flex-row items-center gap-2.5 rounded-2xl border px-4"
            style={{ borderColor: `${Colors.text}1F`, backgroundColor: `${Colors.surfaceAlt}99` }}>
            <Ionicons name="search" size={16} color={Colors.textMuted} />
            <TextInput
              value={search}
              onChangeText={setSearch}
              placeholder="Buscar pelo ID do pedido..."
              placeholderTextColor={Colors.textMuted}
              className="flex-1 py-3 text-sm text-lucrei-text"
              style={webNoOutline}
            />
          </View>
          <ScrollView
            showsVerticalScrollIndicator={false}
            contentContainerClassName="mt-4 gap-3 pb-8"
            contentContainerStyle={webCapWidth()}
            refreshControl={
              <RefreshControl refreshing={refreshing} onRefresh={handleRefresh} tintColor={Colors.gold} />
            }>
            {orders.length === 0 ? (
              <EmptyState icon="receipt-outline" message="Nenhum pedido sincronizado nesse período.">
                {!viewingAll && (
                  <Button
                    label="Sincronizar agora"
                    icon="sync"
                    size="sm"
                    fullWidth={false}
                    style={{ alignSelf: 'center' }}
                    onPress={handleSync}
                    disabled={syncing}
                  />
                )}
              </EmptyState>
            ) : filteredOrders.length === 0 ? (
              <EmptyState icon="search-outline" message={`Nenhum pedido encontrado pra "${search}".`} />
            ) : (
              filteredOrders.map((order) => (
                <OrderRow
                  key={order.id}
                  order={order}
                  locked={isOverLimit}
                  onPress={() => {
                    if (subscriptionAccess.isPastDue) {
                      showToast({
                        title: 'Valores ocultos',
                        message: 'Regularize seu pagamento pra ver o detalhe de lucro desse pedido.',
                        tone: 'error',
                      });
                      return;
                    }
                    if (isOverLimit) {
                      showToast({
                        title: 'Valores ocultos',
                        message: 'Faça upgrade do seu plano pra ver o detalhe de lucro desse pedido.',
                        tone: 'error',
                      });
                      return;
                    }
                    setSelectedOrder(order);
                  }}
                />
              ))
            )}
          </ScrollView>
        </>
      )}

      <OrderDetailModal order={selectedOrder} onClose={() => setSelectedOrder(null)} />
    </Screen>
  );
}
