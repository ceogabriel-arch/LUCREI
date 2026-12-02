import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { router, useFocusEffect } from 'expo-router';
import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Platform,
  Pressable,
  RefreshControl,
  View,
  type TextStyle,
} from 'react-native';

import { Text, TextInput } from '@/components/text';
import { BlurredValue } from '@/components/blurred-value';
import { Button } from '@/components/button';
import { CostField, type CostFieldStatus } from '@/components/cost-field';
import { GlassCard } from '@/components/glass-card';
import { OrphanProductsCard, orphanKey, type ShopOrphanProduct } from '@/components/orphan-products-card';
import { PageHeader } from '@/components/page-header';
import { PastDueBanner } from '@/components/past-due-banner';
import { Reveal } from '@/components/reveal';
import { Screen } from '@/components/screen';
import { ShopPicker } from '@/components/shop-picker';
import { StoreSettingsCard } from '@/components/store-settings-card';
import {
  ApiError,
  getOrphanProducts,
  getSalesUsage,
  getShopeeProducts,
  saveProductCosts,
  type ProductCostInput,
  type SalesUsage,
  type Shop,
  type ShopeeProduct,
} from '@/lib/api';
import { showAlert } from '@/lib/alert';
import { useAuth } from '@/lib/auth';
import { formatCostInput, parseCostInput } from '@/lib/cost-input';
import { useDataRefresh } from '@/lib/data-refresh';
import { formatBRL } from '@/lib/format';
import { PERIOD_TO_API, type PeriodLabel } from '@/lib/period';
import { webCapWidth } from '@/lib/responsive';
import { useSelectedShop } from '@/lib/selected-shop';
import { useSubscriptionAccess } from '@/lib/subscription-access';
import { useColors } from '@/lib/theme';

type LoadState = 'loading' | 'no-shop' | 'ready' | 'error';
type Filter = 'missing' | 'all';

const PROFIT_LABEL: Record<PeriodLabel, string> = {
  Hoje: 'hoje',
  '7 dias': '7d',
  '30 dias': '30d',
};

const NO_SALES_LABEL: Record<PeriodLabel, string> = {
  Hoje: 'Sem vendas hoje',
  '7 dias': 'Sem vendas nos últimos 7 dias',
  '30 dias': 'Sem vendas nos últimos 30 dias',
};

// Vale sugerir o atalho "marcar todos os sem custo" na seleção em massa só
// quando tem gente o suficiente sem custo pra editar um por um ser
// realmente tedioso.
const MISSING_COST_NUDGE_THRESHOLD = 3;

// Sem o contorno de foco padrão do navegador - o campo de busca já tem a
// própria borda de vidro em volta, e o contorno retangular por dentro dela
// ficava torto.
const webNoOutline: TextStyle | undefined =
  Platform.OS === 'web' ? ({ outlineStyle: 'none' } as unknown as TextStyle) : undefined;

// Chave de um produto na tela: loja + item. Edições, seleção e "salvo
// agora" são chaveados por isso (não só pelo shopeeItemId) - no modo "Todas
// as lojas" duas lojas podem ter o mesmo ID de item, e chavear pela loja
// também deixa um custo digitado e não salvo sobreviver a trocar de loja e
// voltar (ver load()).
function productKey(product: ShopeeProduct) {
  return `${product.shopId ?? ''}:${product.shopeeItemId}`;
}

// Estado de uma linha a partir do que está salvo + o que foi digitado.
// "dirty"/"invalid" = conta como alteração pendente (vai pro "Salvar").
function rowStatus(product: ShopeeProduct, edit: string | undefined, justSaved: boolean): CostFieldStatus {
  if (edit === undefined) {
    if (justSaved) return 'saved';
    return product.costPrice == null ? 'missing' : 'idle';
  }
  // Apagar o custo de um produto que já tinha custo não tem como salvar
  // (a API não remove custo) - fica marcado como inválido até corrigir.
  if (edit.trim() === '') return product.costPrice == null ? 'missing' : 'invalid';
  const parsed = parseCostInput(edit);
  if (parsed === null) return 'invalid';
  if (parsed === product.costPrice) return justSaved ? 'saved' : 'idle';
  return 'dirty';
}

const ProductRow = memo(function ProductRow({
  product,
  rowKey,
  value,
  status,
  selectMode,
  selected,
  disabled,
  onChangeCost,
  onToggleSelect,
  period,
  overLimit,
}: {
  product: ShopeeProduct;
  rowKey: string;
  value: string;
  status: CostFieldStatus;
  selectMode: boolean;
  selected: boolean;
  disabled: boolean;
  onChangeCost: (key: string, text: string) => void;
  onToggleSelect: (key: string) => void;
  period: PeriodLabel;
  // Vem já calculado do pai (ProdutosScreen), que busca getSalesUsage() uma
  // vez só pra tela inteira - evita repetir a chamada em cada linha da lista.
  overLimit: boolean;
}) {
  const Colors = useColors();
  const subscriptionAccess = useSubscriptionAccess();
  const blurProfit = subscriptionAccess.isPastDue || overLimit;
  // Só visual: produto ainda sem custo (nem salvo, nem digitado agora) ganha
  // o campo e o aviso em dourado, pra saltar aos olhos no meio da lista.
  const missingCost = status === 'missing';

  const info = (
    <>
      {selectMode && (
        <Ionicons
          name={selected ? 'checkbox' : 'square-outline'}
          size={22}
          color={selected ? Colors.gold : Colors.textMuted}
        />
      )}

      {product.image ? (
        <Image
          source={{ uri: product.image }}
          style={{ width: 48, height: 48, borderRadius: 14 }}
          cachePolicy="memory-disk"
          contentFit="cover"
          transition={150}
          recyclingKey={product.shopeeItemId}
        />
      ) : (
        <View
          className="h-12 w-12 items-center justify-center rounded-[14px] border"
          style={{ borderColor: `${Colors.text}14`, backgroundColor: `${Colors.surfaceAlt}CC` }}>
          <Ionicons name="cube-outline" size={20} color={Colors.textMuted} />
        </View>
      )}

      <View className="flex-1">
        <Text className="text-sm font-semibold leading-5 text-lucrei-text" numberOfLines={2}>
          {product.name}
        </Text>
        <Text className="mt-0.5 text-xs text-lucrei-textMuted" numberOfLines={1}>
          {product.price != null ? `Vende por ${formatBRL(product.price)}` : 'Sem preço informado'}
          {product.shopName ? ` · ${product.shopName}` : ''}
        </Text>
        {blurProfit && product.profit != null ? (
          <View className="mt-1">
            <BlurredValue width={90} />
          </View>
        ) : product.profit == null && product.orders > 0 && product.costPrice != null ? (
          // Custo acabou de ser salvo: o servidor já recalculou as vendas,
          // só a lista ainda não recarregou o lucro.
          <Text className="mt-0.5 text-xs text-lucrei-textMuted" numberOfLines={1}>
            Lucro aparece ao atualizar
          </Text>
        ) : product.profit == null && product.orders > 0 ? (
          <View className="mt-1 flex-row items-center gap-1">
            <Ionicons name="alert-circle" size={12} color={Colors.gold} />
            <Text className="flex-1 text-xs font-semibold" style={{ color: Colors.gold }}>
              Já vendeu · falta o custo
            </Text>
          </View>
        ) : (
          <Text
            className={product.profit != null ? 'mt-0.5 text-xs font-bold' : 'mt-0.5 text-xs'}
            numberOfLines={1}
            style={{
              color:
                product.profit == null
                  ? Colors.textMuted
                  : product.profit >= 0
                    ? Colors.success
                    : Colors.danger,
            }}>
            {product.profit != null
              ? `${product.profit >= 0 ? 'Lucro' : 'Prejuízo'} (${PROFIT_LABEL[period]}): ${formatBRL(product.profit)}`
              : NO_SALES_LABEL[period]}
          </Text>
        )}
      </View>
    </>
  );

  return (
    // Superfície translúcida com borda de vidro, sem BlurView - são até 200
    // linhas e um blur de verdade em cada uma pesa na rolagem.
    <View
      className="flex-row items-center gap-3 rounded-[20px] border p-3"
      style={{
        borderColor: status === 'dirty' ? Colors.gold : selected ? `${Colors.gold}80` : `${Colors.text}1F`,
        backgroundColor: selected ? `${Colors.gold}14` : `${Colors.surface}B3`,
        opacity: disabled ? 0.5 : 1,
      }}>
      {/* Caixinha de seleção só no modo "mesmo custo pra vários" - fora
          dele a linha é só produto + custo, sem controle extra. */}
      {selectMode ? (
        <Pressable
          onPress={() => onToggleSelect(rowKey)}
          disabled={disabled}
          accessibilityRole="checkbox"
          accessibilityState={{ checked: selected }}
          className="flex-1 flex-row items-center gap-3">
          {info}
        </Pressable>
      ) : (
        <View className="flex-1 flex-row items-center gap-3">{info}</View>
      )}

      <View className="items-end gap-1">
        <View className="flex-row items-center gap-1">
          {missingCost && <Ionicons name="alert-circle" size={11} color={Colors.gold} />}
          <Text
            className="text-[10px] font-bold uppercase tracking-wider"
            style={{ color: missingCost ? Colors.gold : Colors.textMuted }}>
            {missingCost ? 'Falta o custo' : 'Seu custo'}
          </Text>
        </View>
        <CostField
          value={value}
          onChangeText={(text) => onChangeCost(rowKey, text)}
          status={status === 'saved' ? 'idle' : status}
          editable={!disabled}
          width={108}
          accessibilityLabel={`Custo de ${product.name}`}
        />
        {status === 'dirty' && (
          <Text className="text-[11px] font-semibold" style={{ color: Colors.gold }}>
            Não salvo
          </Text>
        )}
        {status === 'invalid' && <Text className="text-[11px] font-semibold text-lucrei-danger">Ex: 12,50</Text>}
        {status === 'saved' && (
          <View className="flex-row items-center gap-1">
            <Ionicons name="checkmark-circle" size={12} color={Colors.success} />
            <Text className="text-[11px] font-semibold text-lucrei-success">Salvo</Text>
          </View>
        )}
      </View>
    </View>
  );
});

// Estado vazio/erro: ícone num círculo, a frase e (quando tem o que fazer)
// um botão.
function EmptyState({
  icon,
  title,
  message,
  tone = 'gold',
  children,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  title?: string;
  message: string;
  tone?: 'gold' | 'success';
  children?: ReactNode;
}) {
  const Colors = useColors();
  const tint = tone === 'success' ? Colors.success : Colors.gold;
  return (
    <View className="mt-8 items-center gap-3 px-4">
      <View className="h-20 w-20 items-center justify-center rounded-full" style={{ backgroundColor: `${tint}1F` }}>
        <Ionicons name={icon} size={34} color={tint} />
      </View>
      {title ? <Text className="text-center font-display text-lg font-bold text-lucrei-text">{title}</Text> : null}
      <Text className="max-w-[320px] text-center text-sm leading-5 text-lucrei-textMuted">{message}</Text>
      {children}
    </View>
  );
}

// O resumo que abre a tela: quantos produtos já têm custo e o que fazer
// agora. Antes a tela começava com seletor de loja, campo de imposto, abas,
// busca e "Selecionar todos" - o vendedor não sabia por onde começar.
function ProgressCard({
  total,
  withCost,
  soldMissing,
  reloading,
}: {
  total: number;
  withCost: number;
  soldMissing: number;
  reloading: boolean;
}) {
  const Colors = useColors();
  const missing = total - withCost;
  const fraction = total > 0 ? withCost / total : 0;

  return (
    <GlassCard className="mt-5 p-4" borderRadius={16}>
      <View className="flex-row items-center justify-between">
        <Text className="text-[11px] font-bold uppercase tracking-widest text-lucrei-textMuted">
          Custos preenchidos
        </Text>
        {reloading && <ActivityIndicator size="small" color={Colors.gold} />}
      </View>
      {missing === 0 ? (
        <View className="mt-2 flex-row items-center gap-3">
          <Ionicons name="checkmark-circle" size={30} color={Colors.success} />
          <View className="flex-1">
            <Text className="font-display text-lg font-bold text-lucrei-text">Tudo pronto!</Text>
            <Text className="mt-0.5 text-xs leading-4 text-lucrei-textMuted">
              {total === 1 ? 'Seu produto tem custo' : `Todos os ${total} produtos têm custo`} — seu lucro está sendo
              calculado certinho. Se um custo mudar, é só editar e salvar.
            </Text>
          </View>
        </View>
      ) : (
        <>
          <Text className="mt-1.5 text-sm text-lucrei-textMuted">
            <Text className="font-display text-2xl font-bold text-lucrei-text">{withCost}</Text> de {total}{' '}
            {total === 1 ? 'produto' : 'produtos'} com custo
          </Text>
          <View className="mt-2.5 h-2 overflow-hidden rounded-full" style={{ backgroundColor: `${Colors.text}14` }}>
            <View
              style={{ width: `${fraction * 100}%`, height: '100%', borderRadius: 999, backgroundColor: Colors.gold }}
            />
          </View>
          <Text className="mt-2.5 text-xs leading-4 text-lucrei-text">
            {soldMissing > 0
              ? `${soldMissing === 1 ? '1 produto já vendeu' : `${soldMissing} produtos já venderam`} sem custo — comece por ${soldMissing === 1 ? 'ele, que está' : 'eles, que estão'} no topo da lista.`
              : `Faltam ${missing}. Digite quanto você paga em cada um e toque em Salvar.`}
          </Text>
        </>
      )}
    </GlassCard>
  );
}

// Seletor segmentado (padrão do DESIGN.md) - substitui as abas "Catálogo" /
// "Sem cadastro", que ninguém entendia.
function FilterTabs({
  value,
  onChange,
  missingCount,
  totalCount,
}: {
  value: Filter;
  onChange: (f: Filter) => void;
  missingCount: number;
  totalCount: number;
}) {
  const Colors = useColors();
  const tabs: { key: Filter; label: string }[] = [
    { key: 'missing', label: `Faltando custo (${missingCount})` },
    { key: 'all', label: `Todos (${totalCount})` },
  ];
  return (
    <View
      className="flex-row self-start rounded-2xl border p-1"
      style={{ borderColor: `${Colors.text}1F`, backgroundColor: `${Colors.surfaceAlt}99` }}>
      {tabs.map((tab) => {
        const active = value === tab.key;
        return (
          <Pressable
            key={tab.key}
            onPress={() => onChange(tab.key)}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            className="min-h-[36px] justify-center rounded-xl px-3.5"
            style={{ backgroundColor: active ? Colors.gold : 'transparent' }}>
            <Text
              className={active ? 'text-xs font-bold' : 'text-xs font-medium'}
              style={{ color: active ? Colors.onGold : Colors.textMuted }}>
              {tab.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export default function ProdutosScreen() {
  const { state, refreshUser } = useAuth();
  // Token em vez do objeto "state" inteiro: refreshUser() troca "state" por
  // um objeto novo a cada chamada (mesmo com os mesmos dados), o que fazia
  // "load" ser recriado e a lista recarregar de novo sem necessidade.
  const token = state.status === 'authenticated' ? state.token : null;
  const Colors = useColors();
  const { shops, selectedShop, viewingAll, loaded: shopsLoaded } = useSelectedShop();
  // useMemo é essencial (não computar shops.filter direto) - ver o bug de
  // loop infinito corrigido em pedidos.tsx pelo mesmo motivo.
  const activeShops = useMemo(() => shops.filter((s) => s.status === 'active'), [shops]);
  // Fixo em 30 dias - "Hoje"/"7 dias" não faziam sentido pra decidir custo de
  // produto (o cadastro de custo não muda de um dia pro outro).
  const period: PeriodLabel = '30 dias';
  const { refreshSignal } = useDataRefresh();
  const subscriptionAccess = useSubscriptionAccess();
  const [loadState, setLoadState] = useState<LoadState>('loading');
  const [products, setProducts] = useState<ShopeeProduct[]>([]);
  const [usage, setUsage] = useState<SalesUsage | null>(null);
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [search, setSearch] = useState('');
  // null = automático: abre em "Faltando custo" quando falta algum, senão
  // em "Todos". Vira escolha fixa assim que o vendedor toca numa aba.
  const [filter, setFilter] = useState<Filter | null>(null);
  // Salvos nesta visita - continuam visíveis em "Faltando custo" com o
  // selo "Salvo" (em vez de sumirem da lista na hora, o que pareceria que o
  // valor tinha se perdido).
  const [recentlySaved, setRecentlySaved] = useState<Set<string>>(new Set());
  // "id" muda a cada salvamento pra reiniciar o timer mesmo se a contagem
  // repetir.
  const [savedNotice, setSavedNotice] = useState<{ count: number; id: number } | null>(null);
  const [selectMode, setSelectMode] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkCost, setBulkCost] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  // Lojas cujo catálogo falhou nesta carga. As outras continuam aparecendo -
  // antes um Promise.all derrubava a tela inteira de "Todas as lojas"
  // quando UMA loja respondia erro (ex: Mercado Livre devolvendo 502).
  const [failedShops, setFailedShops] = useState<Shop[]>([]);
  const [orphans, setOrphans] = useState<ShopOrphanProduct[]>([]);
  // Trocar de período com a tela já pronta mantém loadState em 'ready' (de
  // propósito, pra não piscar a tela inteira de loading) - sem isso, nada
  // avisa que a lista está recalculando enquanto o pedido não volta. Mas
  // trocar de LOJA precisa continuar mostrando loading - senão o produto da
  // loja anterior fica na tela com cara de que nada mudou, enquanto na real
  // já está buscando a lista certa (reportado ao vivo, parecia "travado").
  const [reloading, setReloading] = useState(false);
  const prevShopKeyRef = useRef<string | null>(null);
  // Descarta resposta atrasada de uma carga antiga (ex: trocou de loja
  // enquanto a anterior ainda buscava) - senão a lista da loja errada podia
  // sobrescrever a certa.
  const loadIdRef = useRef(0);
  const orphansLoadIdRef = useRef(0);
  // Espelho de "products" pro load() conseguir manter na tela os produtos de
  // uma loja que falhou ao recarregar, sem depender de "products" (o que
  // recriaria load() a cada mudança e recarregaria em loop via foco).
  const productsRef = useRef<ShopeeProduct[]>([]);
  useEffect(() => {
    productsRef.current = products;
  }, [products]);

  const missingCount = useMemo(() => products.filter((p) => p.costPrice == null).length, [products]);
  const soldMissingCount = useMemo(
    () => products.filter((p) => p.costPrice == null && p.orders > 0).length,
    [products]
  );
  const effectiveFilter: Filter = filter ?? (missingCount > 0 || recentlySaved.size > 0 ? 'missing' : 'all');

  const visibleProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = products.filter(
      (p) =>
        (!q || p.name.toLowerCase().includes(q)) &&
        (effectiveFilter === 'all' || p.costPrice == null || recentlySaved.has(productKey(p)))
    );
    // "Faltando custo": quem já vendeu primeiro (é o que está deixando o
    // lucro errado agora), depois por nome. A ordem não depende do que foi
    // digitado, então a linha não pula de lugar enquanto o vendedor digita.
    return effectiveFilter === 'missing'
      ? list.sort((a, b) => b.orders - a.orders || a.name.localeCompare(b.name))
      : list.sort((a, b) => a.name.localeCompare(b.name));
  }, [products, search, effectiveFilter, recentlySaved]);

  const allVisibleSelected =
    visibleProducts.length > 0 && visibleProducts.every((p) => selected.has(productKey(p)));

  const pendingChanges = useMemo(() => {
    const list: { product: ShopeeProduct; key: string; parsed: number | null }[] = [];
    for (const product of products) {
      const key = productKey(product);
      const text = edits[key];
      if (text === undefined) continue;
      const status = rowStatus(product, text, false);
      if (status === 'dirty') list.push({ product, key, parsed: parseCostInput(text) });
      else if (status === 'invalid') list.push({ product, key, parsed: null });
    }
    return list;
  }, [products, edits]);
  const invalidCount = pendingChanges.filter((c) => c.parsed === null).length;

  const loadOrphans = useCallback(
    async (shopsToLoad: Shop[], tagShopName: boolean) => {
      if (!token) return;
      const requestId = ++orphansLoadIdRef.current;
      const results = await Promise.allSettled(
        shopsToLoad.map((shop) =>
          getOrphanProducts(token, shop.id).then((r) =>
            r.orphans.map((o) => ({ ...o, shopId: shop.id, shopName: tagShopName ? shop.shopName : undefined }))
          )
        )
      );
      if (requestId !== orphansLoadIdRef.current) return;
      // Loja que falhou mantém o que já estava na tela em vez de sumir.
      setOrphans((prev) =>
        results.flatMap((r, i) =>
          r.status === 'fulfilled' ? r.value : prev.filter((o) => o.shopId === shopsToLoad[i].id)
        )
      );
    },
    [token]
  );

  const load = useCallback(
    async (force = false) => {
      if (!token || !shopsLoaded) return;
      const shopsToLoad = viewingAll ? activeShops : selectedShop ? [selectedShop] : [];
      if (shopsToLoad.length === 0) {
        setLoadState('no-shop');
        return;
      }
      const shopKey = viewingAll ? 'all' : (selectedShop?.id ?? null);
      const shopChanged = prevShopKeyRef.current !== shopKey;
      prevShopKeyRef.current = shopKey;
      const requestId = ++loadIdRef.current;

      setLoadState((prev) => (prev === 'ready' && !shopChanged ? prev : 'loading'));
      // Custo digitado e ainda não salvo NUNCA é descartado aqui - load()
      // roda a cada foco da aba, push de pedido novo e no triggerRefresh da
      // Início: quem digitava vários custos e trocava de aba (ou recebia uma
      // venda) perdia tudo sem aviso. As edições são chaveadas por
      // loja+item (productKey), então ficam por cima da lista nova, e até
      // trocar de loja e voltar mantém o que foi digitado - pendingChanges
      // só conta as da lista atual e já ignora a edição que ficou igual ao
      // valor salvo.
      if (shopChanged) {
        productsRef.current = [];
        setProducts([]);
        setSelected(new Set());
        setSelectMode(false);
        setFilter(null);
        setRecentlySaved(new Set());
        setFailedShops([]);
        setOrphans([]);
      }
      setReloading(true);
      // "Vendidos que não estão mais anunciados" (antiga aba "Sem
      // cadastro") carrega em paralelo, sem segurar a lista principal - só
      // ao abrir/trocar de loja e no "puxar pra atualizar"/"Tentar de
      // novo", não a cada foco da aba (a rota faz uma consulta por item, e
      // antes só rodava pra quem abria aquela aba).
      if (shopChanged || force) loadOrphans(shopsToLoad, viewingAll);
      try {
        // Busca o catálogo de cada loja em paralelo (no combinado, cada
        // loja ativa; senão só a selecionada) e marca cada produto com a
        // loja de origem (mesmo padrão de pedidos.tsx) - a mesma rota já
        // funciona pra Shopee e Mercado Livre (Fase 2, permissão
        // "Publicação e sincronização" confirmada ao vivo), não precisa
        // filtrar por marketplace aqui. allSettled (não Promise.all): uma
        // loja com erro não derruba as outras. O uso do plano também não
        // derruba mais a tela se falhar - só some a barra de uso.
        const [results, salesUsage] = await Promise.all([
          Promise.allSettled(
            shopsToLoad.map((shop) =>
              getShopeeProducts(token, shop.id, PERIOD_TO_API[period], force).then((r) =>
                r.products.map((p) => ({
                  ...p,
                  shopId: shop.id,
                  shopName: viewingAll ? shop.shopName : undefined,
                }))
              )
            )
          ),
          getSalesUsage(token).catch(() => null),
        ]);
        if (requestId !== loadIdRef.current) return;

        const failed: Shop[] = [];
        const next: ShopeeProduct[] = [];
        results.forEach((r, i) => {
          if (r.status === 'fulfilled') {
            next.push(...r.value);
          } else {
            failed.push(shopsToLoad[i]);
            // Recarga da mesma loja que falhou: mantém a lista que já estava
            // na tela em vez de esvaziar (o aviso acima da lista explica).
            if (!shopChanged) next.push(...productsRef.current.filter((p) => p.shopId === shopsToLoad[i].id));
          }
        });

        setFailedShops(failed);
        if (salesUsage) setUsage(salesUsage);
        if (failed.length === shopsToLoad.length && next.length === 0) {
          setLoadState('error');
          return;
        }
        productsRef.current = next;
        setProducts(next);
        setLoadState('ready');
      } catch {
        if (requestId === loadIdRef.current) setLoadState('error');
      } finally {
        if (requestId === loadIdRef.current) setReloading(false);
      }
    },
    [token, shopsLoaded, selectedShop, viewingAll, activeShops, loadOrphans]
  );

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

  // "N custos salvos" some sozinho depois de alguns segundos.
  useEffect(() => {
    if (savedNotice == null) return;
    const timer = setTimeout(() => setSavedNotice(null), 4000);
    return () => clearTimeout(timer);
  }, [savedNotice]);

  // No site, fechar/recarregar a aba com custo digitado e não salvo pede
  // confirmação do navegador em vez de perder tudo calado.
  const hasPending = pendingChanges.length > 0;
  useEffect(() => {
    if (Platform.OS !== 'web' || !hasPending || typeof window === 'undefined') return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [hasPending]);

  async function handleRefresh() {
    setRefreshing(true);
    // force: true - "puxar pra atualizar" deve trazer dado fresco da Shopee,
    // ignorando o cache de catálogo (que existe só pra evitar refazer a
    // cadeia de chamadas à Shopee toda vez que a tela ganha foco de novo).
    await load(true);
    setRefreshing(false);
  }

  function handleChangeFilter(next: Filter) {
    setFilter(next);
    setRecentlySaved(new Set());
  }

  // Precisa ser estável (useCallback) - senão o React.memo do ProductRow não
  // adianta nada, já que a prop onChangeCost/onToggleSelect mudaria de
  // referência a cada tecla digitada em QUALQUER linha, forçando a lista
  // inteira a re-renderizar de novo mesmo assim.
  const handleChangeCost = useCallback((key: string, text: string) => {
    setEdits((prev) => ({ ...prev, [key]: text }));
  }, []);

  const handleToggleSelect = useCallback((key: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const handleOrphanSaved = useCallback((key: string) => {
    setOrphans((prev) => prev.filter((o) => orphanKey(o) !== key));
  }, []);

  function exitSelectMode() {
    setSelectMode(false);
    setSelected(new Set());
    setBulkCost('');
  }

  function handleToggleSelectAll() {
    if (allVisibleSelected) {
      setSelected((prev) => {
        const next = new Set(prev);
        for (const p of visibleProducts) next.delete(productKey(p));
        return next;
      });
    } else {
      setSelected((prev) => new Set([...prev, ...visibleProducts.map(productKey)]));
    }
  }

  function handleSelectMissingCost() {
    setSelected(new Set(products.filter((p) => p.costPrice == null).map(productKey)));
  }

  function applyBulkCostToSelected(text: string) {
    const keys = [...selected];
    setEdits((prev) => {
      const next = { ...prev };
      for (const key of keys) next[key] = text;
      return next;
    });
    exitSelectMode();
  }

  function handleApplyBulkCost() {
    if (selected.size === 0) return;
    const parsed = parseCostInput(bulkCost);
    if (parsed === null) {
      showAlert('Custo inválido', 'Digite um valor numérico válido pra aplicar aos produtos selecionados.');
      return;
    }
    const text = formatCostInput(parsed);

    const selectedProducts = products.filter((p) => selected.has(productKey(p)));
    const aboveSalePrice = selectedProducts.filter((p) => p.price != null && parsed > p.price);

    if (aboveSalePrice.length > 0) {
      showAlert(
        'Custo maior que o preço de venda',
        aboveSalePrice.length === 1
          ? `${formatBRL(parsed)} é maior que o preço de venda de "${aboveSalePrice[0].name}" (${formatBRL(aboveSalePrice[0].price!)}). Isso dá prejuízo nesse item. Aplicar assim mesmo?`
          : `${formatBRL(parsed)} é maior que o preço de venda de ${aboveSalePrice.length} produtos selecionados. Isso dá prejuízo nesses itens. Aplicar assim mesmo?`,
        [
          { text: 'Cancelar', style: 'cancel' },
          { text: 'Aplicar assim mesmo', style: 'destructive', onPress: () => applyBulkCostToSelected(text) },
        ]
      );
      return;
    }

    applyBulkCostToSelected(text);
  }

  async function handleSaveAll() {
    if (pendingChanges.length === 0 || state.status !== 'authenticated') return;

    // Cada produto carrega a loja de origem (product.shopId, marcado no
    // load()) - saveProductCosts só aceita uma loja por chamada, então agrupa
    // aqui e dispara uma chamada por loja. O fallback pra loja selecionada é
    // só por segurança (a API em si nunca manda shopId no produto).
    const itemsByShop = new Map<string, { key: string; item: ProductCostInput }[]>();
    const invalidNames: string[] = [];
    for (const { product, key, parsed } of pendingChanges) {
      if (parsed === null) {
        invalidNames.push(product.name);
        continue;
      }
      const shopId = product.shopId ?? selectedShop?.id;
      if (!shopId) continue;
      const list = itemsByShop.get(shopId) ?? [];
      list.push({ key, item: { shopeeItemId: product.shopeeItemId, name: product.name, costPrice: parsed } });
      itemsByShop.set(shopId, list);
    }

    if (invalidNames.length > 0) {
      showAlert(
        'Custo inválido',
        `Corrija o custo de: ${invalidNames.slice(0, 3).join(', ')}${invalidNames.length > 3 ? '...' : ''}`
      );
      return;
    }

    setSaving(true);
    try {
      // allSettled: se a chamada de uma loja falhar, o que foi salvo nas
      // outras já fica marcado como salvo, e só o resto continua pendente
      // (com o valor digitado) pra tentar de novo.
      const entries = [...itemsByShop.entries()];
      const results = await Promise.allSettled(
        entries.map(([shopId, list]) =>
          saveProductCosts(
            state.token,
            shopId,
            list.map((l) => l.item)
          )
        )
      );
      const savedCost = new Map<string, number>();
      let firstError: unknown = undefined;
      for (let i = 0; i < results.length; i++) {
        const r = results[i];
        if (r.status === 'fulfilled') {
          for (const { key, item } of entries[i][1]) savedCost.set(key, item.costPrice);
        } else if (firstError === undefined) {
          firstError = r.reason;
        }
      }

      if (savedCost.size > 0) {
        setProducts((prev) =>
          prev.map((p) => {
            const cost = savedCost.get(productKey(p));
            return cost !== undefined ? { ...p, costPrice: cost } : p;
          })
        );
        setEdits((prev) => {
          const next = { ...prev };
          for (const key of savedCost.keys()) delete next[key];
          return next;
        });
        setRecentlySaved((prev) => new Set([...prev, ...savedCost.keys()]));
        setSavedNotice({ count: savedCost.size, id: Date.now() });
      }
      if (firstError !== undefined) {
        showAlert(
          'Erro',
          firstError instanceof ApiError
            ? firstError.message
            : savedCost.size > 0
              ? 'Parte dos custos foi salva. Toque em Salvar de novo pra tentar o resto.'
              : 'Não foi possível salvar os custos.'
        );
      }
    } finally {
      setSaving(false);
    }
  }

  // Mesmo tratamento de "ocultar lucro" do atraso de pagamento vale pra quem
  // passou do limite de vendas do plano.
  const isOverLimit = (usage?.overLimit ?? false) || subscriptionAccess.isPastDue;
  const ready = loadState === 'ready';

  const header = (
    <View>
      <Reveal>
        <PageHeader
          title="Produtos"
          subtitle="Coloque quanto você paga em cada produto. Com isso a gente calcula seu lucro de verdade."
        />
      </Reveal>
      {activeShops.length > 1 && <ShopPicker />}
      <PastDueBanner />
      {/* Sem a barra "Vendas do mês" aqui (pedido do Filipe, 01/12/2026) -
          ela continua na Início/Pedidos/Relatórios. `usage` segue sendo buscado: é ele
          que esconde os valores quando o limite do plano estoura
          (isOverLimit). */}

      {ready && (
        <>
          {products.length > 0 && (
            <ProgressCard
              total={products.length}
              withCost={products.length - missingCount}
              soldMissing={soldMissingCount}
              reloading={reloading}
            />
          )}

          {failedShops.length > 0 && (
            <View
              className="mt-3 flex-row flex-wrap items-center gap-3 rounded-2xl border p-3"
              style={{ borderColor: `${Colors.danger}59`, backgroundColor: `${Colors.danger}14` }}>
              <View className="flex-row items-center gap-2.5" style={{ flexGrow: 1, flexBasis: 200 }}>
                <Ionicons name="cloud-offline-outline" size={18} color={Colors.danger} />
                <Text className="flex-1 text-xs leading-4 text-lucrei-text">
                  Não conseguimos carregar os produtos de {failedShops.map((s) => s.shopName).join(', ')} agora.
                  {products.length > 0 ? ' Os outros estão abaixo.' : ''}
                </Text>
              </View>
              <Button
                label="Tentar de novo"
                variant="outline"
                size="sm"
                fullWidth={false}
                style={{ alignSelf: 'center' }}
                onPress={() => load(true)}
              />
            </View>
          )}

          {!viewingAll && selectedShop && <StoreSettingsCard key={selectedShop.id} shop={selectedShop} />}

          {token && <OrphanProductsCard token={token} orphans={orphans} onSaved={handleOrphanSaved} />}

          {products.length > 0 && (
            <>
              <View className="mt-5 flex-row flex-wrap items-center gap-2.5">
                <FilterTabs
                  value={effectiveFilter}
                  onChange={handleChangeFilter}
                  missingCount={missingCount}
                  totalCount={products.length}
                />
                <View
                  className="flex-row items-center gap-2.5 rounded-2xl border px-4"
                  style={{
                    flexGrow: 1,
                    flexBasis: 220,
                    borderColor: `${Colors.text}1F`,
                    backgroundColor: `${Colors.surfaceAlt}99`,
                  }}>
                  <Ionicons name="search" size={16} color={Colors.textMuted} />
                  <TextInput
                    value={search}
                    onChangeText={setSearch}
                    placeholder="Buscar produto pelo nome..."
                    placeholderTextColor={Colors.textMuted}
                    className="flex-1 py-3 text-sm text-lucrei-text"
                    style={webNoOutline}
                  />
                </View>
              </View>

              {selectMode ? (
                <View
                  className="mt-3 gap-2.5 rounded-2xl border p-3"
                  style={{ borderColor: `${Colors.gold}80`, backgroundColor: `${Colors.gold}14` }}>
                  <View className="flex-row items-center gap-2">
                    <Text className="flex-1 text-sm font-bold text-lucrei-text">
                      {selected.size === 0
                        ? 'Toque nos produtos que custam o mesmo'
                        : selected.size === 1
                          ? '1 selecionado'
                          : `${selected.size} selecionados`}
                    </Text>
                    <Pressable onPress={exitSelectMode} hitSlop={8} className="min-h-[36px] justify-center px-1">
                      <Text className="text-xs font-bold text-lucrei-gold">Cancelar</Text>
                    </Pressable>
                  </View>
                  <View className="flex-row flex-wrap gap-2">
                    <Pressable
                      onPress={handleToggleSelectAll}
                      disabled={saving || visibleProducts.length === 0}
                      className="min-h-[36px] flex-row items-center gap-1.5 rounded-xl border px-3"
                      style={{ borderColor: `${Colors.text}1F`, backgroundColor: `${Colors.surface}CC` }}>
                      <Ionicons
                        name={allVisibleSelected ? 'checkbox' : 'square-outline'}
                        size={16}
                        color={allVisibleSelected ? Colors.gold : Colors.textMuted}
                      />
                      <Text className="text-xs font-semibold text-lucrei-text">
                        {allVisibleSelected ? 'Desmarcar todos' : `Marcar todos da lista (${visibleProducts.length})`}
                      </Text>
                    </Pressable>
                    {effectiveFilter === 'all' && missingCount >= MISSING_COST_NUDGE_THRESHOLD && (
                      <Pressable
                        onPress={handleSelectMissingCost}
                        disabled={saving}
                        className="min-h-[36px] flex-row items-center gap-1.5 rounded-xl border px-3"
                        style={{ borderColor: `${Colors.text}1F`, backgroundColor: `${Colors.surface}CC` }}>
                        <Ionicons name="alert-circle-outline" size={16} color={Colors.gold} />
                        <Text className="text-xs font-semibold text-lucrei-text">
                          Marcar os {missingCount} sem custo
                        </Text>
                      </Pressable>
                    )}
                  </View>
                  {selected.size > 0 && (
                    <View className="flex-row items-center gap-2">
                      <CostField
                        value={bulkCost}
                        onChangeText={setBulkCost}
                        status={bulkCost.trim() !== '' && parseCostInput(bulkCost) === null ? 'invalid' : 'idle'}
                        editable={!saving}
                        width={140}
                        accessibilityLabel="Custo pra todos os selecionados"
                      />
                      <Button
                        label="Aplicar"
                        variant="outline"
                        size="sm"
                        fullWidth={false}
                        style={{ alignSelf: 'center' }}
                        onPress={handleApplyBulkCost}
                        disabled={saving}
                      />
                    </View>
                  )}
                  <Text className="text-[11px] leading-4 text-lucrei-textMuted">
                    Aplicar só preenche o campo de cada produto — depois toque em “Salvar” pra confirmar.
                  </Text>
                </View>
              ) : (
                visibleProducts.length > 1 && (
                  <Pressable
                    onPress={() => setSelectMode(true)}
                    disabled={saving}
                    hitSlop={6}
                    className="mt-3 min-h-[36px] flex-row items-center gap-1.5 self-start">
                    <Ionicons name="copy-outline" size={15} color={Colors.gold} />
                    <Text className="text-xs font-bold text-lucrei-gold">Mesmo custo pra vários produtos</Text>
                  </Pressable>
                )
              )}
            </>
          )}
        </>
      )}
    </View>
  );

  let emptyComponent: ReactElement | null = null;
  if (loadState === 'loading') {
    emptyComponent = (
      <View className="mt-10 items-center">
        <ActivityIndicator color={Colors.gold} />
      </View>
    );
  } else if (loadState === 'no-shop') {
    emptyComponent = (
      <EmptyState
        icon="storefront-outline"
        title="Nenhuma loja conectada"
        message="Conecte sua loja na tela Início pra ver seus produtos aqui.">
        <Button
          label="Ir para o Início"
          variant="outline"
          size="sm"
          fullWidth={false}
          style={{ alignSelf: 'center' }}
          onPress={() => router.navigate('/')}
        />
      </EmptyState>
    );
  } else if (loadState === 'error') {
    emptyComponent = (
      <EmptyState
        icon="cloud-offline-outline"
        title="Não carregou"
        message={
          failedShops.length > 0
            ? `Não foi possível carregar os produtos de ${failedShops.map((s) => s.shopName).join(', ')}.`
            : 'Não foi possível carregar seus produtos.'
        }>
        <Button
          label="Tentar de novo"
          variant="outline"
          size="sm"
          fullWidth={false}
          style={{ alignSelf: 'center' }}
          onPress={() => load(true)}
        />
      </EmptyState>
    );
  } else if (products.length === 0) {
    // Com loja que falhou, o aviso no cabeçalho já explica a lista vazia.
    emptyComponent =
      failedShops.length > 0 ? null : (
        <EmptyState icon="cube-outline" message="Nenhum produto ativo encontrado na sua loja." />
      );
  } else if (search.trim()) {
    emptyComponent = <EmptyState icon="search-outline" message={`Nenhum produto encontrado pra "${search}".`} />;
  } else if (effectiveFilter === 'missing') {
    emptyComponent = (
      <EmptyState
        icon="checkmark-circle-outline"
        tone="success"
        title="Nenhum produto faltando custo"
        message="Todos os seus produtos já têm custo cadastrado.">
        <Button
          label="Ver todos os produtos"
          variant="outline"
          size="sm"
          fullWidth={false}
          style={{ alignSelf: 'center' }}
          onPress={() => handleChangeFilter('all')}
        />
      </EmptyState>
    );
  }

  const showSaveBar = ready && (pendingChanges.length > 0 || savedNotice != null);

  return (
    <Screen>
      {/* Uma lista só rola a tela inteira (cabeçalho, resumo, filtros e
          produtos) - antes o cabeçalho ficava fixo em cima da FlatList e,
          no celular, sobrava pouco espaço pra lista de verdade. O teto de
          largura continua no contentContainerStyle (webCapWidth), então a
          área que rola segue com a largura inteira (ver Screen). */}
      <FlatList
        data={ready ? visibleProducts : []}
        keyExtractor={productKey}
        // Antes era ScrollView + .map() - montava e disparava o download
        // da imagem de TODOS os produtos do catálogo (até 200, ver
        // maxItems no backend) de uma vez só na hora de abrir a tela.
        // FlatList só monta/baixa imagem das linhas perto da área
        // visível, bem mais rápido pra abrir a tela com catálogo grande.
        windowSize={7}
        initialNumToRender={12}
        maxToRenderPerBatch={12}
        ListHeaderComponent={header}
        ListEmptyComponent={emptyComponent}
        renderItem={({ item: product }) => {
          const key = productKey(product);
          const edit = edits[key];
          return (
            <ProductRow
              product={product}
              rowKey={key}
              value={edit ?? formatCostInput(product.costPrice)}
              status={rowStatus(product, edit, recentlySaved.has(key))}
              selectMode={selectMode}
              selected={selected.has(key)}
              disabled={saving}
              onChangeCost={handleChangeCost}
              onToggleSelect={handleToggleSelect}
              period={period}
              overLimit={isOverLimit}
            />
          );
        }}
        showsVerticalScrollIndicator={false}
        // Tocar em abas/botões com o teclado aberto funciona no primeiro
        // toque (sem isso o 1º toque só fecha o teclado); arrastar a lista
        // fecha o teclado numérico, que no iOS não tem botão "OK".
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        automaticallyAdjustKeyboardInsets
        contentContainerStyle={webCapWidth()}
        contentContainerClassName="gap-3 pb-6"
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={handleRefresh} tintColor={Colors.gold} />
        }
      />

      {/* Barra fixa embaixo, fora da lista: sempre visível enquanto tiver
          custo digitado e não salvo, com a contagem - antes o "Salvar tudo"
          ficava depois do fim da lista e passava despercebido. */}
      {showSaveBar && (
        <View className="pb-3 pt-2" style={webCapWidth()}>
          {pendingChanges.length > 0 ? (
            <GlassCard tone="gold" className="flex-row items-center gap-3 p-3" borderRadius={20}>
              <View className="flex-1">
                <Text className="text-sm font-semibold text-lucrei-text">
                  {saving
                    ? `Salvando ${pendingChanges.length === 1 ? '1 custo' : `${pendingChanges.length} custos`}...`
                    : pendingChanges.length === 1
                      ? '1 custo não salvo'
                      : `${pendingChanges.length} custos não salvos`}
                </Text>
                {invalidCount > 0 && !saving && (
                  <Text className="mt-0.5 text-xs text-lucrei-danger">
                    Corrija {invalidCount === 1 ? 'o valor marcado' : `os ${invalidCount} valores marcados`} em
                    vermelho
                  </Text>
                )}
              </View>
              <Button
                label={pendingChanges.length === 1 ? 'Salvar' : `Salvar ${pendingChanges.length}`}
                icon="checkmark"
                fullWidth={false}
                style={{ alignSelf: 'center' }}
                onPress={handleSaveAll}
                loading={saving}
              />
            </GlassCard>
          ) : savedNotice ? (
            <GlassCard className="flex-row items-center gap-3 p-3" borderRadius={20}>
              <Ionicons name="checkmark-circle" size={22} color={Colors.success} />
              <Text className="flex-1 text-sm font-semibold text-lucrei-text">
                {savedNotice.count === 1 ? '1 custo salvo' : `${savedNotice.count} custos salvos`}. O lucro das suas
                vendas já foi atualizado.
              </Text>
            </GlassCard>
          ) : null}
        </View>
      )}
    </Screen>
  );
}
