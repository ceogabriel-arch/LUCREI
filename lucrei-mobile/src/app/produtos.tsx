import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { useFocusEffect } from 'expo-router';
import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  View,
  type TextStyle,
} from 'react-native';

import { Text, TextInput } from '@/components/text';
import { BlurredValue } from '@/components/blurred-value';
import { Button } from '@/components/button';
import { GlassCard } from '@/components/glass-card';
import { PageHeader } from '@/components/page-header';
import { PastDueBanner } from '@/components/past-due-banner';
import { Reveal } from '@/components/reveal';
import { Screen } from '@/components/screen';
import { ShopPicker } from '@/components/shop-picker';
import { ShopIfoodCommissionField } from '@/components/shop-ifood-commission-field';
import { ShopTaxRateField } from '@/components/shop-tax-rate-field';
import { UsageBar } from '@/components/usage-bar';
import {
  ApiError,
  getOrphanProducts,
  getSalesUsage,
  getShopeeProducts,
  saveProductCost,
  saveProductCosts,
  type OrphanProduct,
  type ProductCostInput,
  type SalesUsage,
  type ShopeeProduct,
} from '@/lib/api';
import { showAlert } from '@/lib/alert';
import { useAuth } from '@/lib/auth';
import { useDataRefresh } from '@/lib/data-refresh';
import { formatBRL } from '@/lib/format';
import { PERIOD_TO_API, type PeriodLabel } from '@/lib/period';
import { webCapWidth } from '@/lib/responsive';
import { useSelectedShop } from '@/lib/selected-shop';
import { useSubscriptionAccess } from '@/lib/subscription-access';
import { useColors } from '@/lib/theme';

type LoadState = 'loading' | 'no-shop' | 'ready' | 'error';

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

// Vale sugerir o atalho de seleção em massa só quando tem gente o
// suficiente sem custo pra editar um por um ser realmente tedioso.
const MISSING_COST_NUDGE_THRESHOLD = 3;

// Sem o contorno de foco padrão do navegador - o campo de busca já tem a
// própria borda de vidro em volta, e o contorno retangular por dentro dela
// ficava torto.
const webNoOutline: TextStyle | undefined =
  Platform.OS === 'web' ? ({ outlineStyle: 'none' } as unknown as TextStyle) : undefined;

function originalCostText(product: ShopeeProduct) {
  return product.costPrice != null ? String(product.costPrice) : '';
}

const ProductRow = memo(function ProductRow({
  product,
  value,
  dirty,
  selected,
  disabled,
  onChangeCost,
  onToggleSelect,
  period,
  overLimit,
}: {
  product: ShopeeProduct;
  value: string;
  dirty: boolean;
  selected: boolean;
  disabled: boolean;
  onChangeCost: (shopeeItemId: string, text: string) => void;
  onToggleSelect: (shopeeItemId: string) => void;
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
  const missingCost = product.costPrice == null && value.trim() === '';
  return (
    // Superfície translúcida com borda de vidro, sem BlurView - são até 200
    // linhas e um blur de verdade em cada uma pesa na rolagem.
    <View
      className="flex-row items-center gap-3 rounded-[20px] border p-3"
      style={{
        borderColor: dirty ? Colors.gold : selected ? `${Colors.gold}80` : `${Colors.text}1F`,
        backgroundColor: selected ? `${Colors.gold}14` : `${Colors.surface}B3`,
        opacity: disabled ? 0.5 : 1,
      }}>
      <Pressable onPress={() => onToggleSelect(product.shopeeItemId)} disabled={disabled} hitSlop={8}>
        <Ionicons
          name={selected ? 'checkbox' : 'square-outline'}
          size={20}
          color={selected ? Colors.gold : Colors.textMuted}
        />
      </Pressable>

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
        <Text className="text-sm font-semibold text-lucrei-text" numberOfLines={1}>
          {product.name}
        </Text>
        <Text className="mt-0.5 text-xs text-lucrei-textMuted">
          {product.price != null ? `Preço: ${formatBRL(product.price)}` : 'Sem preço informado'}
          {product.shopName ? ` · ${product.shopName}` : ''}
        </Text>
        {blurProfit && product.profit != null ? (
          <View className="mt-1">
            <BlurredValue width={110} />
          </View>
        ) : product.profit == null && product.orders > 0 ? (
          <View className="mt-1 flex-row items-center gap-1">
            <Ionicons name="alert-circle" size={12} color={Colors.gold} />
            <Text className="flex-1 text-xs font-semibold" style={{ color: Colors.gold }}>
              Vendeu, mas sem custo pra calcular lucro
            </Text>
          </View>
        ) : (
          <Text
            className={product.profit != null ? 'mt-0.5 text-xs font-bold' : 'mt-0.5 text-xs'}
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

      <View className="items-end gap-1">
        <View className="flex-row items-center gap-1">
          {missingCost && <Ionicons name="alert-circle" size={11} color={Colors.gold} />}
          <Text
            className="text-[10px] font-bold uppercase tracking-wider"
            style={{ color: missingCost ? Colors.gold : Colors.textMuted }}>
            Custo (R$)
          </Text>
        </View>
        <TextInput
          value={value}
          onChangeText={(text) => onChangeCost(product.shopeeItemId, text)}
          editable={!disabled}
          placeholder="0,00"
          placeholderTextColor={Colors.textMuted}
          keyboardType="decimal-pad"
          className="w-24 rounded-xl border px-2.5 py-2 text-right text-base font-bold text-lucrei-text"
          style={{
            borderColor: dirty ? Colors.gold : missingCost ? `${Colors.gold}80` : `${Colors.text}1F`,
            backgroundColor: missingCost ? `${Colors.gold}14` : `${Colors.surfaceAlt}99`,
          }}
        />
      </View>
    </View>
  );
});

// Estado vazio/erro: ícone num círculo dourado, a frase e (quando tem o que
// fazer) um botão.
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


function OrphanProductRow({
  orphan,
  value,
  nameValue,
  onChangeCost,
  onChangeName,
  onSave,
  saving,
}: {
  orphan: OrphanProduct;
  value: string;
  nameValue: string;
  onChangeCost: (text: string) => void;
  onChangeName: (text: string) => void;
  onSave: () => void;
  saving: boolean;
}) {
  const Colors = useColors();
  const canSave = nameValue.trim().length > 0 && value.trim().length > 0;
  const fieldStyle = { borderColor: `${Colors.text}1F`, backgroundColor: `${Colors.surfaceAlt}99` };
  return (
    <View
      className="gap-3 rounded-[20px] border p-3.5"
      style={{ borderColor: `${Colors.text}1F`, backgroundColor: `${Colors.surface}B3` }}>
      <View className="flex-row items-center gap-3">
        <View
          className="h-11 w-11 items-center justify-center rounded-[14px]"
          style={{ backgroundColor: `${Colors.gold}1F` }}>
          <Ionicons name="help-circle-outline" size={20} color={Colors.gold} />
        </View>
        <View className="flex-1">
          {orphan.name ? (
            <Text className="text-sm font-semibold text-lucrei-text" numberOfLines={1}>
              {orphan.name}
            </Text>
          ) : (
            <TextInput
              value={nameValue}
              onChangeText={onChangeName}
              placeholder="Nome do produto (não veio da Shopee)"
              placeholderTextColor={Colors.textMuted}
              className="rounded-xl border px-3 py-2 text-sm text-lucrei-text"
              style={fieldStyle}
            />
          )}
          <Text className="mt-1 text-xs text-lucrei-textMuted">
            {orphan.ordersAffected} {orphan.ordersAffected === 1 ? 'pedido afetado' : 'pedidos afetados'} · ID{' '}
            {orphan.shopeeItemId}
          </Text>
        </View>
      </View>
      <View className="flex-row items-center gap-2">
        <TextInput
          value={value}
          onChangeText={onChangeCost}
          placeholder="Custo (R$)"
          placeholderTextColor={Colors.textMuted}
          keyboardType="decimal-pad"
          className="flex-1 rounded-xl border px-3 py-2.5 text-sm font-semibold text-lucrei-text"
          style={{ borderColor: `${Colors.gold}59`, backgroundColor: `${Colors.gold}0F` }}
        />
        <Button
          label="Salvar"
          size="sm"
          fullWidth={false}
          style={{ alignSelf: 'center' }}
          onPress={onSave}
          disabled={!canSave}
          loading={saving}
        />
      </View>
    </View>
  );
}

// Produtos que saíram do catálogo da Shopee depois de já terem sido
// vendidos - a busca normal de Produtos só traz o catálogo atual, então
// esses itens nunca apareciam pra cadastrar custo, ficando "sem custo" pra
// sempre nos relatórios sem nenhum jeito de corrigir.
function OrphanProductsSection({ token, shopId }: { token: string; shopId: string }) {
  const Colors = useColors();
  const [orphans, setOrphans] = useState<OrphanProduct[] | null>(null);
  const [costEdits, setCostEdits] = useState<Record<string, string>>({});
  const [nameEdits, setNameEdits] = useState<Record<string, string>>({});
  const [savingId, setSavingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const { orphans } = await getOrphanProducts(token, shopId);
      setOrphans(orphans);
    } catch {
      setOrphans([]);
    }
  }, [token, shopId]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  async function handleSave(orphan: OrphanProduct) {
    const name = (orphan.name ?? nameEdits[orphan.shopeeItemId] ?? '').trim();
    const parsed = Number((costEdits[orphan.shopeeItemId] ?? '').replace(',', '.'));
    if (!name || Number.isNaN(parsed) || parsed < 0) return;

    setSavingId(orphan.shopeeItemId);
    try {
      await saveProductCost(token, shopId, orphan.shopeeItemId, name, parsed);
      setOrphans((prev) => prev?.filter((o) => o.shopeeItemId !== orphan.shopeeItemId) ?? null);
    } catch (err) {
      showAlert('Erro', err instanceof ApiError ? err.message : 'Não foi possível salvar o custo.');
    } finally {
      setSavingId(null);
    }
  }

  if (orphans === null) {
    return (
      <View className="mt-6 items-center">
        <ActivityIndicator color={Colors.gold} />
      </View>
    );
  }

  if (orphans.length === 0) {
    return (
      <EmptyState
        icon="checkmark-circle-outline"
        message="Nenhum produto sem cadastro por aqui — todos os itens vendidos batem com algum produto do catálogo."
      />
    );
  }

  return (
    <>
      <View
        className="mt-4 flex-row gap-2.5 rounded-2xl border p-3.5"
        style={{ borderColor: `${Colors.gold}40`, backgroundColor: `${Colors.gold}14` }}>
        <Ionicons name="information-circle" size={18} color={Colors.gold} />
        <Text className="flex-1 text-sm leading-5 text-lucrei-text">
          Esses produtos foram vendidos mas não existem mais no catálogo da Shopee (provavelmente excluídos) — por
          isso não aparecem na aba Catálogo. Cadastre o custo aqui pra eles entrarem no seu lucro.
        </Text>
      </View>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerClassName="mt-3 gap-3 pb-4">
        {orphans.map((orphan) => (
          <OrphanProductRow
            key={orphan.shopeeItemId}
            orphan={orphan}
            value={costEdits[orphan.shopeeItemId] ?? ''}
            nameValue={nameEdits[orphan.shopeeItemId] ?? ''}
            onChangeCost={(text) => setCostEdits((prev) => ({ ...prev, [orphan.shopeeItemId]: text }))}
            onChangeName={(text) => setNameEdits((prev) => ({ ...prev, [orphan.shopeeItemId]: text }))}
            onSave={() => handleSave(orphan)}
            saving={savingId === orphan.shopeeItemId}
          />
        ))}
      </ScrollView>
    </>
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
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkCost, setBulkCost] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [viewMode, setViewMode] = useState<'catalog' | 'orphans'>('catalog');
  // "Sem cadastro" não existe no modo combinado (precisa de uma loja
  // específica pra salvar) - se "Todas as lojas" for escolhida (inclusive
  // já vindo assim persistido de outra tela), garante que não fica preso
  // numa aba escondida.
  useEffect(() => {
    if (viewingAll) setViewMode('catalog');
  }, [viewingAll]);
  // Trocar de período com a tela já pronta mantém loadState em 'ready' (de
  // propósito, pra não piscar a tela inteira de loading) - sem isso, nada
  // avisa que a lista está recalculando enquanto o pedido não volta. Mas
  // trocar de LOJA precisa continuar mostrando loading - senão o produto da
  // loja anterior fica na tela com cara de que nada mudou, enquanto na real
  // já está buscando a lista certa (reportado ao vivo, parecia "travado").
  const [reloading, setReloading] = useState(false);
  const prevShopKeyRef = useRef<string | null>(null);

  const filteredProducts = useMemo(
    () =>
      products
        .filter((p) => p.name.toLowerCase().includes(search.trim().toLowerCase()))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [products, search]
  );

  const allFilteredSelected =
    filteredProducts.length > 0 && filteredProducts.every((p) => selected.has(p.shopeeItemId));

  const missingCostProducts = products.filter((p) => p.costPrice == null);

  const pendingChanges = useMemo(
    () =>
      products
        .map((product) => {
          const text = edits[product.shopeeItemId];
          if (text === undefined || text === originalCostText(product)) return null;
          return { product, text };
        })
        .filter((entry): entry is { product: ShopeeProduct; text: string } => entry !== null),
    [products, edits]
  );

  const load = useCallback(
    async (force = false) => {
      if (!token || !shopsLoaded) return;
      if (viewingAll ? activeShops.length === 0 : !selectedShop) {
        setLoadState('no-shop');
        return;
      }
      const shopKey = viewingAll ? 'all' : (selectedShop?.id ?? null);
      const shopChanged = prevShopKeyRef.current !== shopKey;
      prevShopKeyRef.current = shopKey;

      setLoadState((prev) => (prev === 'ready' && !shopChanged ? prev : 'loading'));
      // Custo digitado e ainda não salvo só é descartado ao trocar de LOJA -
      // antes setEdits({}) rodava em todo load(), e load() roda a cada foco
      // da aba, push de pedido novo e no triggerRefresh da Início: quem
      // digitava vários custos e trocava de aba (ou recebia uma venda)
      // perdia tudo sem aviso. Recarregar a mesma loja mantém as edições
      // (chaveadas por shopeeItemId) por cima da lista nova - pendingChanges
      // já ignora sozinho a edição que ficou igual ao valor salvo.
      if (shopChanged) {
        setProducts([]);
        setEdits({});
        setSelected(new Set());
      }
      setReloading(true);
      try {
        // Combinado: busca o catálogo de cada loja ativa em paralelo e marca
        // cada produto com o nome da loja de origem (mesmo padrão de
        // pedidos.tsx) - a mesma rota já funciona pra Shopee e Mercado Livre
        // (Fase 2, permissão "Publicação e sincronização" confirmada ao
        // vivo), não precisa mais filtrar por marketplace aqui.
        const [products, salesUsage] = await Promise.all([
          viewingAll
            ? Promise.all(
                activeShops.map((shop) => getShopeeProducts(token, shop.id, PERIOD_TO_API[period], force))
              ).then((results) =>
                results.flatMap((r, i) =>
                  r.products.map((p) => ({ ...p, shopName: activeShops[i].shopName, shopId: activeShops[i].id }))
                )
              )
            : getShopeeProducts(token, selectedShop!.id, PERIOD_TO_API[period], force).then((r) => r.products),
          getSalesUsage(token),
        ]);
        setProducts(products);
        setUsage(salesUsage);
        setLoadState('ready');
      } catch {
        setLoadState('error');
      } finally {
        setReloading(false);
      }
    },
    [token, shopsLoaded, selectedShop, viewingAll, activeShops]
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

  async function handleRefresh() {
    setRefreshing(true);
    // force: true - "puxar pra atualizar" deve trazer dado fresco da Shopee,
    // ignorando o cache de catálogo (que existe só pra evitar refazer a
    // cadeia de chamadas à Shopee toda vez que a tela ganha foco de novo).
    await load(true);
    setRefreshing(false);
  }

  function handleSelectMissingCost() {
    setSelected(new Set(missingCostProducts.map((p) => p.shopeeItemId)));
  }

  // Precisa ser estável (useCallback) - senão o React.memo do ProductRow não
  // adianta nada, já que a prop onChangeCost/onToggleSelect mudaria de
  // referência a cada tecla digitada em QUALQUER linha, forçando a lista
  // inteira a re-renderizar de novo mesmo assim.
  const handleChangeCost = useCallback((shopeeItemId: string, text: string) => {
    setEdits((prev) => ({ ...prev, [shopeeItemId]: text }));
  }, []);

  const handleToggleSelect = useCallback((shopeeItemId: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(shopeeItemId)) next.delete(shopeeItemId);
      else next.add(shopeeItemId);
      return next;
    });
  }, []);

  function handleToggleSelectAll() {
    if (allFilteredSelected) {
      setSelected((prev) => {
        const next = new Set(prev);
        for (const p of filteredProducts) next.delete(p.shopeeItemId);
        return next;
      });
    } else {
      setSelected((prev) => new Set([...prev, ...filteredProducts.map((p) => p.shopeeItemId)]));
    }
  }

  function applyBulkCostToSelected(parsed: number) {
    setEdits((prev) => {
      const next = { ...prev };
      for (const id of selected) next[id] = String(parsed);
      return next;
    });
    setSelected(new Set());
    setBulkCost('');
  }

  function handleApplyBulkCost() {
    if (selected.size === 0) return;
    const parsed = Number(bulkCost.replace(',', '.'));
    if (!bulkCost.trim() || Number.isNaN(parsed) || parsed < 0) {
      showAlert('Custo inválido', 'Digite um valor numérico válido pra aplicar aos produtos selecionados.');
      return;
    }

    const selectedProducts = products.filter((p) => selected.has(p.shopeeItemId));
    const aboveSalePrice = selectedProducts.filter((p) => p.price != null && parsed > p.price);

    if (aboveSalePrice.length > 0) {
      showAlert(
        'Custo maior que o preço de venda',
        aboveSalePrice.length === 1
          ? `${formatBRL(parsed)} é maior que o preço de venda de "${aboveSalePrice[0].name}" (${formatBRL(aboveSalePrice[0].price!)}). Isso dá prejuízo nesse item. Aplicar assim mesmo?`
          : `${formatBRL(parsed)} é maior que o preço de venda de ${aboveSalePrice.length} produtos selecionados. Isso dá prejuízo nesses itens. Aplicar assim mesmo?`,
        [
          { text: 'Cancelar', style: 'cancel' },
          { text: 'Aplicar assim mesmo', style: 'destructive', onPress: () => applyBulkCostToSelected(parsed) },
        ]
      );
      return;
    }

    applyBulkCostToSelected(parsed);
  }

  async function handleSaveAll() {
    if (pendingChanges.length === 0 || state.status !== 'authenticated') return;

    // Combinado: cada produto carrega a loja de origem (product.shopId) -
    // saveProductCosts só aceita uma loja por chamada, então agrupa aqui e
    // dispara uma chamada por loja. Fora do combinado, product.shopId não
    // existe (a API não devolve isso numa busca de loja só) e cai na loja
    // selecionada, igual sempre funcionou.
    const itemsByShop = new Map<string, ProductCostInput[]>();
    const invalidNames: string[] = [];
    for (const { product, text } of pendingChanges) {
      const parsed = Number(text.replace(',', '.'));
      if (!text.trim() || Number.isNaN(parsed) || parsed < 0) {
        invalidNames.push(product.name);
        continue;
      }
      const shopId = product.shopId ?? selectedShop?.id;
      if (!shopId) continue;
      const list = itemsByShop.get(shopId) ?? [];
      list.push({ shopeeItemId: product.shopeeItemId, name: product.name, costPrice: parsed });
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
      await Promise.all(
        [...itemsByShop.entries()].map(([shopId, items]) => saveProductCosts(state.token, shopId, items))
      );
      const allItems = [...itemsByShop.values()].flat();
      const itemByShopeeId = new Map(allItems.map((i) => [i.shopeeItemId, i]));
      setProducts((prev) =>
        prev.map((p) => {
          const item = itemByShopeeId.get(p.shopeeItemId);
          return item ? { ...p, costPrice: item.costPrice } : p;
        })
      );
      setEdits((prev) => {
        const next = { ...prev };
        for (const item of allItems) delete next[item.shopeeItemId];
        return next;
      });
    } catch (err) {
      showAlert('Erro', err instanceof ApiError ? err.message : 'Não foi possível salvar os custos.');
    } finally {
      setSaving(false);
    }
  }

  // Mesmo tratamento de "ocultar lucro" do atraso de pagamento vale pra quem
  // passou do limite de vendas do plano.
  const isOverLimit = (usage?.overLimit ?? false) || subscriptionAccess.isPastDue;

  return (
    <Screen>
      <Reveal>
        <PageHeader
          title="Produtos"
          subtitle="Informe o custo de cada produto e salve tudo de uma vez pra calcularmos seu lucro real."
        />
      </Reveal>
      {activeShops.length > 1 && (
        <ShopPicker />
      )}

      {/* Pedido ao vivo: a % de imposto só existia em Configurações, mas
          quem está mexendo em custo de produto espera achar ela aqui do
          lado - mesmo campo, mesma loja, só a versão compacta. */}
      {!viewingAll && selectedShop && (
        <View className="mt-5 flex-row flex-wrap gap-2">
          <ShopTaxRateField shop={selectedShop} compact />
          {selectedShop.provider === 'ifood' && <ShopIfoodCommissionField shop={selectedShop} compact />}
        </View>
      )}

      <View
        className="mt-5 flex-row self-start rounded-2xl border p-1"
        style={{ borderColor: `${Colors.text}1F`, backgroundColor: `${Colors.surfaceAlt}99` }}>
        <Pressable
          onPress={() => setViewMode('catalog')}
          className="rounded-xl px-4 py-2"
          style={{ backgroundColor: viewMode === 'catalog' ? Colors.gold : 'transparent' }}>
          <Text
            className={viewMode === 'catalog' ? 'text-xs font-bold' : 'text-xs font-medium'}
            style={{ color: viewMode === 'catalog' ? Colors.onGold : Colors.textMuted }}>
            Catálogo
          </Text>
        </Pressable>
        {/* "Sem cadastro" edita o custo de um produto de UMA loja - sem
            sentido no modo combinado, onde não tem uma loja definida pra
            salvar o cadastro. */}
        {!viewingAll && (
          <Pressable
            onPress={() => setViewMode('orphans')}
            className="rounded-xl px-4 py-2"
            style={{ backgroundColor: viewMode === 'orphans' ? Colors.gold : 'transparent' }}>
            <Text
              className={viewMode === 'orphans' ? 'text-xs font-bold' : 'text-xs font-medium'}
              style={{ color: viewMode === 'orphans' ? Colors.onGold : Colors.textMuted }}>
              Sem cadastro
            </Text>
          </Pressable>
        )}
      </View>

      {viewMode === 'orphans' && token && selectedShop && (
        <OrphanProductsSection token={token} shopId={selectedShop.id} />
      )}

      {viewMode === 'catalog' && (
        <>
      {loadState === 'ready' && reloading && (
        <View className="mt-5 flex-row items-center">
          <ActivityIndicator size="small" color={Colors.gold} />
        </View>
      )}
      <PastDueBanner />

      {usage && <UsageBar usage={usage} />}

      {loadState === 'loading' && (
        <View className="mt-10 items-center">
          <ActivityIndicator color={Colors.gold} />
        </View>
      )}

      {loadState === 'no-shop' && (
        <EmptyState
          icon="storefront-outline"
          message="Conecte uma loja Shopee ou Mercado Livre na tela Início pra ver seus produtos aqui."
        />
      )}

      {loadState === 'error' && (
        <EmptyState icon="cloud-offline-outline" message="Não foi possível carregar seus produtos.">
          <Button
            label="Tentar de novo"
            variant="outline"
            size="sm"
            fullWidth={false}
            style={{ alignSelf: 'center' }}
            onPress={() => load()}
          />
        </EmptyState>
      )}

      {loadState === 'ready' && selectedShop && (
        <>
          <View
            className="mt-4 flex-row items-center gap-2.5 rounded-2xl border px-4"
            style={{ borderColor: `${Colors.text}1F`, backgroundColor: `${Colors.surfaceAlt}99` }}>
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

          {selected.size === 0 && missingCostProducts.length >= MISSING_COST_NUDGE_THRESHOLD && (
            <GlassCard className="mt-3 flex-row items-center gap-3 p-3" borderRadius={16}>
              <View
                className="h-9 w-9 items-center justify-center rounded-full"
                style={{ backgroundColor: `${Colors.gold}1F` }}>
                <Ionicons name="alert-circle" size={18} color={Colors.gold} />
              </View>
              <Text className="flex-1 text-xs leading-4 text-lucrei-text">
                {missingCostProducts.length} produtos sem custo cadastrado — selecionar todos pra aplicar um valor de
                uma vez?
              </Text>
              <Button
                label="Selecionar"
                variant="outline"
                size="sm"
                fullWidth={false}
                style={{ alignSelf: 'center' }}
                onPress={handleSelectMissingCost}
              />
            </GlassCard>
          )}

          {filteredProducts.length > 0 && (
            <Pressable
              onPress={handleToggleSelectAll}
              disabled={saving}
              className="mt-3 flex-row items-center gap-2 self-start"
              hitSlop={8}>
              <Ionicons
                name={allFilteredSelected ? 'checkbox' : 'square-outline'}
                size={18}
                color={allFilteredSelected ? Colors.gold : Colors.textMuted}
              />
              <Text className="text-xs font-semibold text-lucrei-textMuted">Selecionar todos</Text>
            </Pressable>
          )}

          {selected.size > 0 && (
            <View
              className="mt-3 gap-2 rounded-2xl border p-3"
              style={{ borderColor: `${Colors.gold}80`, backgroundColor: `${Colors.gold}14` }}>
              <View className="flex-row items-center gap-2">
                <Text className="text-xs font-bold text-lucrei-text">
                  {selected.size === 1 ? '1 selecionado' : `${selected.size} selecionados`}
                </Text>
                <TextInput
                  value={bulkCost}
                  onChangeText={setBulkCost}
                  editable={!saving}
                  placeholder="Custo (R$)"
                  placeholderTextColor={Colors.textMuted}
                  keyboardType="decimal-pad"
                  className="flex-1 rounded-xl border px-3 py-2 text-sm font-semibold text-lucrei-text"
                  style={{ borderColor: `${Colors.text}1F`, backgroundColor: `${Colors.surface}CC` }}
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
              <Text className="text-[11px] leading-4 text-lucrei-textMuted">
                Aplicar só preenche o campo de cada produto — role até o fim e toque em “Salvar tudo” pra confirmar.
              </Text>
            </View>
          )}

          <FlatList
            data={filteredProducts}
            keyExtractor={(product) => product.shopeeItemId}
            // Antes era ScrollView + .map() - montava e disparava o download
            // da imagem de TODOS os produtos do catálogo (até 200, ver
            // maxItems no backend) de uma vez só na hora de abrir a tela.
            // FlatList só monta/baixa imagem das linhas perto da área
            // visível, bem mais rápido pra abrir a tela com catálogo grande.
            windowSize={7}
            initialNumToRender={12}
            maxToRenderPerBatch={12}
            renderItem={({ item: product }) => {
              const value = edits[product.shopeeItemId] ?? originalCostText(product);
              const dirty = value !== originalCostText(product);
              return (
                <ProductRow
                  product={product}
                  value={value}
                  dirty={dirty}
                  selected={selected.has(product.shopeeItemId)}
                  disabled={saving}
                  onChangeCost={handleChangeCost}
                  onToggleSelect={handleToggleSelect}
                  period={period}
                  overLimit={isOverLimit}
                />
              );
            }}
            showsVerticalScrollIndicator={false}
            contentContainerStyle={webCapWidth()}
            contentContainerClassName="mt-4 gap-3 pb-4"
            refreshControl={
              <RefreshControl refreshing={refreshing} onRefresh={handleRefresh} tintColor={Colors.gold} />
            }
            ListEmptyComponent={
              products.length === 0 ? (
                <EmptyState icon="cube-outline" message="Nenhum produto ativo encontrado na sua loja." />
              ) : (
                <EmptyState icon="search-outline" message={`Nenhum produto encontrado pra "${search}".`} />
              )
            }
          />

          {pendingChanges.length > 0 && (
            <GlassCard tone="gold" className="flex-row items-center gap-3 p-3" borderRadius={20}>
              <Text className="flex-1 text-sm font-semibold text-lucrei-text">
                {saving
                  ? `Salvando ${pendingChanges.length === 1 ? '1 custo' : `${pendingChanges.length} custos`}...`
                  : pendingChanges.length === 1
                    ? '1 custo alterado'
                    : `${pendingChanges.length} custos alterados`}
              </Text>
              <Button
                label="Salvar tudo"
                icon="checkmark"
                fullWidth={false}
                style={{ alignSelf: 'center' }}
                onPress={handleSaveAll}
                loading={saving}
              />
            </GlassCard>
          )}
        </>
      )}
      </>
      )}
    </Screen>
  );
}
