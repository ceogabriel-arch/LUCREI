import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  type TextStyle,
  View,
} from 'react-native';

import { Text, TextInput } from '@/components/text';
import { BlurredValue } from '@/components/blurred-value';
import { Button } from '@/components/button';
import { DailyProfitChart } from '@/components/daily-profit-chart';
import { GlassCard } from '@/components/glass-card';
import { HistoryBackfillCard, supportsHistoryBackfill } from '@/components/history-backfill-card';
import { MissingCostList } from '@/components/missing-cost-list';
import { PageHeader, SectionTitle } from '@/components/page-header';
import { PastDueBanner } from '@/components/past-due-banner';
import { PendingOrdersModal } from '@/components/pending-orders-modal';
import { Reveal } from '@/components/reveal';
import { Screen } from '@/components/screen';
import { ShopPicker } from '@/components/shop-picker';
import { UsageBar } from '@/components/usage-bar';
import type { ThemeColors } from '@/constants/theme';
import {
  ApiError,
  getCombinedOrderForecast,
  getCombinedSummary,
  getCombinedSummaryRange,
  getOrderForecast,
  getProductReport,
  getSalesUsage,
  getShopeeProducts,
  getSummary,
  getSummaryRange,
  type OrderForecast,
  type Period,
  type ProductReport,
  type SalesUsage,
  type ShopeeProduct,
  type Summary,
} from '@/lib/api';
import { showAlert } from '@/lib/alert';
import { useAuth } from '@/lib/auth';
import { useDataRefresh } from '@/lib/data-refresh';
import { exportOrdersCsv, exportOrdersExcel, exportProductExcel, exportProductsExcel } from '@/lib/export-csv';
import { formatBRL } from '@/lib/format';
import { MARKETPLACE_LABELS_LOWER, type Marketplace } from '@/lib/marketplace';
import {
  IFOOD_ORDER_STATUS_LABELS,
  MERCADO_LIVRE_ORDER_STATUS_LABELS,
  ORDER_STATUS_LABELS,
  TIKTOKSHOP_ORDER_STATUS_LABELS,
} from '@/lib/order-status-labels';
import { webCapWidth } from '@/lib/responsive';
import { useSelectedShop } from '@/lib/selected-shop';
import { useSubscriptionAccess } from '@/lib/subscription-access';
import { useColors } from '@/lib/theme';

type LoadState = 'loading' | 'no-shop' | 'ready' | 'error';

const MONTH_NAMES = [
  'Janeiro',
  'Fevereiro',
  'Março',
  'Abril',
  'Maio',
  'Junho',
  'Julho',
  'Agosto',
  'Setembro',
  'Outubro',
  'Novembro',
  'Dezembro',
];

type ReportMode = 'month' | 'year' | 'lifetime';

// Seletor segmentado (padrão "Chip/seletor segmentado" do DESIGN.md): trilho
// de vidro com o item ativo em dourado. Só visual - quem chama continua dono
// do estado e do que acontece no toque.
function Segmented<T extends string>({
  options,
  value,
  onChange,
  labelFor,
  disabled = false,
}: {
  options: readonly T[];
  value: T;
  onChange: (option: T) => void;
  labelFor?: (option: T) => string;
  disabled?: boolean;
}) {
  const Colors = useColors();
  return (
    <View
      className="flex-row self-start rounded-2xl border p-1"
      style={{
        borderColor: `${Colors.text}1F`,
        backgroundColor: `${Colors.surfaceAlt}99`,
        opacity: disabled ? 0.5 : 1,
        flexShrink: 1,
      }}>
      {options.map((option) => {
        const active = option === value;
        return (
          <Pressable
            key={option}
            onPress={() => onChange(option)}
            disabled={disabled}
            className="items-center justify-center rounded-xl px-3"
            style={{ minHeight: 36, backgroundColor: active ? Colors.gold : 'transparent' }}>
            <Text
              className={`text-xs ${active ? 'font-bold' : 'font-medium'}`}
              style={{ color: active ? Colors.onGold : Colors.textMuted }}
              numberOfLines={1}>
              {labelFor ? labelFor(option) : option}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

// Barra proporcional com degradê e ponta arredondada. pct fora de 0-100
// (ex: lucro negativo) só é limitado no DESENHO - o número mostrado ao lado
// continua sendo o original.
function GradientBar({ pct, color, height = 8 }: { pct: number; color: string; height?: number }) {
  const Colors = useColors();
  const width = Math.max(0, Math.min(100, Number.isFinite(pct) ? pct : 0));
  return (
    <View style={{ height, borderRadius: 999, overflow: 'hidden', backgroundColor: `${Colors.text}14` }}>
      {width > 0 && (
        <LinearGradient
          colors={[`${color}8C`, color]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 0 }}
          style={{ width: `${width}%`, height: '100%', borderRadius: 999 }}
        />
      )}
    </View>
  );
}

// Ícone dentro de um círculo translúcido - estados vazio/erro/bloqueado.
function IconHalo({ name, color, size = 56 }: { name: keyof typeof Ionicons.glyphMap; color: string; size?: number }) {
  return (
    <View
      className="items-center justify-center rounded-full"
      style={{ width: size, height: size, backgroundColor: `${color}1F` }}>
      <Ionicons name={name} size={Math.round(size * 0.42)} color={color} />
    </View>
  );
}

function CostBar({ label, value, total, color }: { label: string; value: number; total: number; color: string }) {
  const pct = total > 0 ? (value / total) * 100 : 0;
  return (
    <View className="mb-4">
      <View className="flex-row items-center justify-between gap-3">
        <View className="flex-1 flex-row items-center gap-2">
          <View className="h-2 w-2 rounded-full" style={{ backgroundColor: color }} />
          <Text className="flex-1 text-xs text-lucrei-textMuted" numberOfLines={1}>
            {label}
          </Text>
        </View>
        <Text className="text-xs font-semibold text-lucrei-text">
          {formatBRL(value)} · {pct.toFixed(0)}%
        </Text>
      </View>
      <View className="mt-2">
        <GradientBar pct={pct} color={color} />
      </View>
    </View>
  );
}

type AbcClass = 'A' | 'B' | 'C' | 'Z';

function getAbcBackground(cls: AbcClass, colors: ThemeColors) {
  return { A: colors.gold, B: colors.goldDim, C: colors.textMuted, Z: colors.danger }[cls];
}

// A e B caem numa superfície dourada (tinta escura fixa); C e Z são cinza/vermelho
// médios nos dois temas, onde branco lê melhor que a tinta de texto normal.
function getAbcInk(cls: AbcClass, colors: ThemeColors) {
  return cls === 'A' || cls === 'B' ? colors.onGold : '#FFFFFF';
}

const ABC_DESCRIPTION: Record<AbcClass, string> = {
  A: 'Poucos produtos, maior parte do faturamento',
  B: 'Contribuição intermediária',
  C: 'Muitos produtos, pouco faturamento',
  Z: 'Sem nenhuma venda no período',
};

function classifyAbc(products: ShopeeProduct[]) {
  const sold = products.filter((p) => p.orders > 0 && (p.revenue ?? 0) > 0);
  const unsold = products.filter((p) => !(p.orders > 0 && (p.revenue ?? 0) > 0));
  const sorted = [...sold].sort((a, b) => (b.revenue ?? 0) - (a.revenue ?? 0));
  const totalRevenue = sorted.reduce((sum, p) => sum + (p.revenue ?? 0), 0);

  let cumulative = 0;
  const classified = sorted.map((product) => {
    cumulative += product.revenue ?? 0;
    const cumPct = totalRevenue > 0 ? cumulative / totalRevenue : 0;
    const cls: AbcClass = cumPct <= 0.8 ? 'A' : cumPct <= 0.95 ? 'B' : 'C';
    return { product, cls, revenue: product.revenue ?? 0 };
  });

  const zClassified = unsold.map((product) => ({ product, cls: 'Z' as AbcClass, revenue: 0 }));

  return [...classified, ...zClassified];
}

function AbcBadge({ cls }: { cls: AbcClass }) {
  const Colors = useColors();
  return (
    <View
      className="h-7 w-7 items-center justify-center rounded-lg"
      style={{ backgroundColor: getAbcBackground(cls, Colors) }}>
      <Text className="text-xs font-bold" style={{ color: getAbcInk(cls, Colors) }}>
        {cls}
      </Text>
    </View>
  );
}

function AbcRow({
  item,
  max,
  divider,
}: {
  item: { product: ShopeeProduct; cls: AbcClass; revenue: number };
  // Maior faturamento da lista - só pra desenhar a barra proporcional.
  max: number;
  divider: boolean;
}) {
  const Colors = useColors();
  return (
    <View
      className="flex-row items-center gap-3 py-3"
      style={divider ? { borderTopWidth: 1, borderTopColor: `${Colors.text}14` } : undefined}>
      <AbcBadge cls={item.cls} />
      <View className="flex-1">
        <Text className="text-sm text-lucrei-text" numberOfLines={1}>
          {item.product.name}
        </Text>
        <View className="mt-1.5">
          <GradientBar
            pct={max > 0 ? (item.revenue / max) * 100 : 0}
            color={getAbcBackground(item.cls, Colors)}
            height={4}
          />
        </View>
      </View>
      <Text className="text-sm font-semibold text-lucrei-text" style={{ minWidth: 78, textAlign: 'right' }}>
        {formatBRL(item.revenue)}
      </Text>
    </View>
  );
}

function ProductRankRow({
  product,
  rank,
  max,
  divider,
  highlight = false,
}: {
  product: ShopeeProduct;
  rank: number;
  // Maior lucro/prejuízo (em valor absoluto) da lista - só pra barra proporcional.
  max: number;
  divider: boolean;
  // 1º lugar da lista de mais lucrativos ganha o chip dourado.
  highlight?: boolean;
}) {
  const Colors = useColors();
  const positive = (product.profit ?? 0) >= 0;
  const tint = positive ? Colors.success : Colors.danger;
  return (
    <View
      className="flex-row items-center gap-3 py-3"
      style={divider ? { borderTopWidth: 1, borderTopColor: `${Colors.text}14` } : undefined}>
      <View
        className="h-6 w-6 items-center justify-center rounded-lg"
        style={{ backgroundColor: highlight ? Colors.gold : `${Colors.text}14` }}>
        <Text className="text-[11px] font-bold" style={{ color: highlight ? Colors.onGold : Colors.textMuted }}>
          {rank}
        </Text>
      </View>
      {product.image ? (
        <Image
          source={{ uri: product.image }}
          style={{ width: 40, height: 40, borderRadius: 10 }}
          cachePolicy="memory-disk"
          contentFit="cover"
          transition={150}
        />
      ) : (
        <View
          className="h-10 w-10 items-center justify-center rounded-[10px]"
          style={{ backgroundColor: `${Colors.surfaceAlt}99` }}>
          <Ionicons name="cube-outline" size={16} color={Colors.textMuted} />
        </View>
      )}
      <View className="flex-1">
        <Text className="text-sm text-lucrei-text" numberOfLines={1}>
          {product.name}
        </Text>
        <View className="mt-1.5">
          <GradientBar pct={max > 0 ? (Math.abs(product.profit ?? 0) / max) * 100 : 0} color={tint} height={4} />
        </View>
      </View>
      <Text className="text-sm font-semibold" style={{ color: tint, minWidth: 78, textAlign: 'right' }}>
        {formatBRL(product.profit ?? 0)}
      </Text>
    </View>
  );
}

type ProductReportPeriodLabel = 'Hoje' | '7 dias' | '30 dias' | '3 meses';
const PRODUCT_REPORT_PERIODS: ProductReportPeriodLabel[] = ['Hoje', '7 dias', '30 dias', '3 meses'];
const PRODUCT_REPORT_PERIOD_TO_API: Record<ProductReportPeriodLabel, Period> = {
  Hoje: 'today',
  '7 dias': '7d',
  '30 dias': '30d',
  '3 meses': '90d',
};

// RN Web desenha o anel de foco padrão do navegador em volta do TextInput
// (aparece como uma borda clara mesmo no tema escuro) - mesmo fix usado em
// text-field.tsx/password-field.tsx.
const webOutlineStyle: TextStyle | undefined =
  Platform.OS === 'web' ? ({ outlineStyle: 'none' } as unknown as TextStyle) : undefined;

// Busca/seleciona 1 produto dentro da lista já carregada pro período fixo da
// tela (só pra achar o produto pelo nome) - os totais mostrados aqui vêm de
// uma chamada própria (getProductReport), já que esse card tem seu próprio
// seletor de período, independente do resto de Relatórios.
function ProductReportCard({
  token,
  fallbackShopId,
  products,
  blurred,
}: {
  token: string;
  // Produto em "Todas as lojas" já carrega o shopId dele (ver load() mais
  // abaixo); numa loja só, o produto nunca tem isso preenchido (óbvio qual
  // loja é), então cai nessa loja selecionada.
  fallbackShopId: string | null;
  products: ShopeeProduct[];
  blurred: boolean;
}) {
  const Colors = useColors();
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<ShopeeProduct | null>(null);
  const [period, setPeriod] = useState<ProductReportPeriodLabel>('30 dias');
  const [report, setReport] = useState<ProductReport | null>(null);
  const [loadingReport, setLoadingReport] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [exportingSelected, setExportingSelected] = useState(false);
  const [periodCounts, setPeriodCounts] = useState<Map<string, number> | null>(null);
  const [loadingCounts, setLoadingCounts] = useState(false);

  const resolveShopId = (p: ShopeeProduct) => p.shopId ?? fallbackShopId ?? '';
  const keyFor = (p: ShopeeProduct) => `${resolveShopId(p)}-${p.shopeeItemId}`;
  // "orders" vindo de products já é fixo em 30 dias (ver load() da tela) -
  // bate com o período padrão daqui, mas Hoje/7 dias/3 meses precisam
  // recalcular esse número por conta própria (periodCounts), senão o card
  // mostra a mesma contagem de 30 dias não importa o período escolhido
  // (achado ao vivo: clicava "Hoje" e continuava aparecendo "94 pedidos").
  const ordersFor = (p: ShopeeProduct) => periodCounts?.get(keyFor(p)) ?? p.orders;

  const shopIds = [...new Set(products.map(resolveShopId).filter((id) => id !== ''))];

  // Dropdown abre no foco mesmo sem digitar nada (lista os produtos
  // ordenados por quem mais vendeu) - sem digitar nada antes, não dava pra
  // ver que existia mais de um anúncio com o nome quase igual (achado ao
  // vivo: dois produtos chamados exatamente igual, pedidos quase todos
  // concentrados só num deles). Sem corte em 8 - a lista rola dentro de uma
  // altura fixa em vez de esconder o resto (outro problema achado ao vivo).
  const matches = !open
    ? []
    : query.trim().length === 0
      ? [...products].sort((a, b) => ordersFor(b) - ordersFor(a))
      : products.filter((p) => p.name.toLowerCase().includes(query.trim().toLowerCase()));

  useEffect(() => {
    // 30 dias é o período que já vem pronto em "products" (ver comentário
    // acima) - só busca de novo pros outros períodos.
    if (period === '30 dias' || shopIds.length === 0) {
      setPeriodCounts(null);
      return;
    }

    let cancelled = false;
    setLoadingCounts(true);
    Promise.all(shopIds.map((shopId) => getShopeeProducts(token, shopId, PRODUCT_REPORT_PERIOD_TO_API[period])))
      .then((results) => {
        if (cancelled) return;
        const map = new Map<string, number>();
        results.forEach((res, i) => {
          for (const p of res.products) map.set(`${shopIds[i]}-${p.shopeeItemId}`, p.orders);
        });
        setPeriodCounts(map);
      })
      .catch(() => {
        if (!cancelled) setPeriodCounts(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingCounts(false);
      });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- shopIds é recalculado toda render a partir de products; comparar pelo conteúdo evitaria refetch desnecessário, mas o array já é curto (poucas lojas).
  }, [period, shopIds.join(','), token]);

  useEffect(() => {
    // Selecionar/limpar produto já zera "report" direto no handler (abaixo) -
    // esse efeito só cuida de buscar o relatório pro produto/período atual.
    if (!selected) return;
    const shopId = selected.shopId ?? fallbackShopId;
    if (!shopId) return;

    let cancelled = false;
    setLoadingReport(true);
    getProductReport(token, shopId, selected.shopeeItemId, PRODUCT_REPORT_PERIOD_TO_API[period], selected.name)
      .then((data) => {
        if (!cancelled) setReport(data);
      })
      .catch((err) => {
        if (!cancelled) {
          showAlert('Não foi possível carregar', err instanceof ApiError ? err.message : 'Tenta de novo em instantes.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingReport(false);
      });

    return () => {
      cancelled = true;
    };
  }, [selected, period, token, fallbackShopId]);

  function handleSelect(product: ShopeeProduct) {
    setSelected(product);
    setReport(null);
    setQuery('');
    setOpen(false);
  }

  function handleClear() {
    setSelected(null);
    setReport(null);
    setQuery('');
  }

  async function handleExport() {
    const shopId = selected?.shopId ?? fallbackShopId;
    if (!selected || !shopId) return;
    setExporting(true);
    try {
      await exportProductExcel(token, shopId, selected.shopeeItemId, PRODUCT_REPORT_PERIOD_TO_API[period], selected.name);
    } catch (err) {
      showAlert('Não foi possível exportar', err instanceof ApiError ? err.message : 'Tenta de novo em instantes.');
    } finally {
      setExporting(false);
    }
  }

  function toggleChecked(key: string) {
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  async function handleExportSelected() {
    const items = products
      .filter((p) => checked.has(keyFor(p)))
      .map((p) => ({ shopId: resolveShopId(p), itemId: p.shopeeItemId, name: p.name }))
      .filter((i) => i.shopId !== '');
    if (items.length === 0) return;
    setExportingSelected(true);
    try {
      await exportProductsExcel(token, items, PRODUCT_REPORT_PERIOD_TO_API[period]);
      setChecked(new Set());
    } catch (err) {
      showAlert('Não foi possível exportar', err instanceof ApiError ? err.message : 'Tenta de novo em instantes.');
    } finally {
      setExportingSelected(false);
    }
  }

  const hairline = `${Colors.text}14`;

  return (
    <View className="gap-3">
    <SectionTitle>Relatório por produto</SectionTitle>
    <GlassCard className="p-4">
      <View className="mb-4 flex-row items-center gap-2">
        <Segmented options={PRODUCT_REPORT_PERIODS} value={period} onChange={setPeriod} disabled={loadingCounts} />
        {loadingCounts && <ActivityIndicator size="small" color={Colors.gold} />}
      </View>

      {selected ? (
        <View>
          <View className="flex-row items-center gap-3">
            {selected.image ? (
              <Image
                source={{ uri: selected.image }}
                style={{ width: 44, height: 44, borderRadius: 12 }}
                cachePolicy="memory-disk"
                contentFit="cover"
                transition={150}
              />
            ) : (
              <View
                className="h-11 w-11 items-center justify-center rounded-xl"
                style={{ backgroundColor: `${Colors.surfaceAlt}99` }}>
                <Ionicons name="cube-outline" size={18} color={Colors.textMuted} />
              </View>
            )}
            <Text className="flex-1 text-sm font-semibold text-lucrei-text" numberOfLines={2}>
              {selected.name}
              {selected.shopName ? ` · ${selected.shopName}` : ''}
            </Text>
            <Pressable
              onPress={handleClear}
              hitSlop={8}
              className="h-9 w-9 items-center justify-center rounded-full border"
              style={{ borderColor: `${Colors.text}1F`, backgroundColor: `${Colors.surfaceAlt}99` }}>
              <Ionicons name="close" size={16} color={Colors.textMuted} />
            </Pressable>
          </View>

          <View className="mt-4 border-t" style={{ borderTopColor: hairline }}>
            <View className="flex-row items-center justify-between py-3">
              <Text className="text-xs text-lucrei-textMuted">Faturamento no período</Text>
              {blurred ? (
                <BlurredValue width={70} />
              ) : loadingReport || !report ? (
                <ActivityIndicator size="small" color={Colors.gold} />
              ) : (
                <Text className="text-sm font-semibold text-lucrei-text">{formatBRL(report.revenue)}</Text>
              )}
            </View>
            <View
              className="flex-row items-center justify-between py-3"
              style={{ borderTopWidth: 1, borderTopColor: hairline }}>
              <Text className="text-xs text-lucrei-textMuted">Lucro no período</Text>
              {blurred ? (
                <BlurredValue width={90} height={16} />
              ) : loadingReport || !report ? (
                <ActivityIndicator size="small" color={Colors.gold} />
              ) : (
                <Text
                  className="font-display text-xl font-bold"
                  style={{ color: (report.profit ?? 0) >= 0 ? Colors.success : Colors.danger }}>
                  {formatBRL(report.profit ?? 0)}
                </Text>
              )}
            </View>
            <View
              className="flex-row items-center justify-between py-3"
              style={{ borderTopWidth: 1, borderTopColor: hairline }}>
              <Text className="text-xs text-lucrei-textMuted">Quantidade vendida</Text>
              <Text className="text-sm font-semibold text-lucrei-text">
                {loadingReport || !report ? '–' : report.quantitySold}
              </Text>
            </View>
          </View>
          {report && report.itemsMissingCost > 0 && (
            <Text className="mt-1 text-xs leading-4 text-lucrei-textMuted">
              Esse produto ainda não tem custo cadastrado, por isso o lucro não aparece.
            </Text>
          )}

          {report && report.pendingOrders.length > 0 && (
            <View className="mt-3 gap-2 border-t pt-3" style={{ borderTopColor: hairline }}>
              <Text className="text-xs font-semibold text-lucrei-textMuted">
                + {report.pendingOrders.length}{' '}
                {report.pendingOrders.length === 1 ? 'pedido ainda não concluído' : 'pedidos ainda não concluídos'}
              </Text>
              {report.pendingOrders.map((order) => {
                const statusLabels =
                  order.provider === 'mercado_livre'
                    ? MERCADO_LIVRE_ORDER_STATUS_LABELS
                    : order.provider === 'ifood'
                      ? IFOOD_ORDER_STATUS_LABELS
                      : order.provider === 'tiktok_shop'
                        ? TIKTOKSHOP_ORDER_STATUS_LABELS
                        : ORDER_STATUS_LABELS;
                return (
                  <View key={order.orderSn} className="flex-row items-center justify-between">
                    <Text className="flex-1 pr-3 text-xs text-lucrei-text" numberOfLines={1}>
                      {statusLabels[order.status] ?? order.status}
                    </Text>
                    <Text className="text-xs font-semibold text-lucrei-textMuted">x{order.quantity}</Text>
                  </View>
                );
              })}
            </View>
          )}

          {/* Conteúdo próprio (em vez de loading={...}) pra manter o texto
              visível ao lado do spinner enquanto exporta, igual era antes. */}
          <Button label="Exportar Excel" variant="secondary" onPress={handleExport} disabled={exporting} className="mt-4">
            {exporting ? (
              <ActivityIndicator size="small" color={Colors.gold} />
            ) : (
              <Ionicons name="grid-outline" size={16} color={Colors.gold} />
            )}
            <Text className="text-sm font-bold text-lucrei-gold" numberOfLines={1}>
              Exportar Excel
            </Text>
          </Button>
        </View>
      ) : (
        <View>
          <View
            className="flex-row items-center gap-2.5 rounded-2xl border px-3.5"
            style={{
              borderColor: `${Colors.text}1F`,
              backgroundColor: `${Colors.surfaceAlt}99`,
              minHeight: 46,
              opacity: loadingCounts ? 0.6 : 1,
            }}>
            <Ionicons name="search" size={16} color={Colors.textMuted} />
            <TextInput
              value={query}
              onChangeText={setQuery}
              onFocus={() => setOpen(true)}
              // Delay pra deixar o onPress de um item da lista disparar antes
              // (ele seleciona o produto e fecha sozinho) - sem isso o blur
              // fecha a lista antes do toque registrar.
              onBlur={() => setTimeout(() => setOpen(false), 150)}
              editable={!loadingCounts}
              placeholder="Buscar produto pelo nome..."
              placeholderTextColor={Colors.textMuted}
              autoCorrect={false}
              className="flex-1 py-2.5 text-sm text-lucrei-text"
              style={webOutlineStyle}
            />
            <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={16} color={Colors.textMuted} />
          </View>
          {matches.length > 0 && (
            <View
              className="mt-2 overflow-hidden rounded-2xl border"
              style={{ borderColor: `${Colors.text}1F`, backgroundColor: `${Colors.surfaceAlt}99` }}>
              <ScrollView style={{ maxHeight: 300 }} nestedScrollEnabled keyboardShouldPersistTaps="handled">
                {matches.map((product, index) => {
                  const key = keyFor(product);
                  const isChecked = checked.has(key);
                  const orders = ordersFor(product);
                  return (
                    <View
                      key={`${key}-${index}`}
                      className="flex-row items-center"
                      style={[
                        isChecked ? { backgroundColor: `${Colors.gold}14` } : undefined,
                        index > 0 ? { borderTopWidth: 1, borderTopColor: hairline } : undefined,
                      ]}>
                      <Pressable onPress={() => toggleChecked(key)} hitSlop={8} className="px-3 py-3">
                        <Ionicons
                          name={isChecked ? 'checkbox' : 'square-outline'}
                          size={19}
                          color={isChecked ? Colors.gold : Colors.textMuted}
                        />
                      </Pressable>
                      <Pressable
                        onPress={() => handleSelect(product)}
                        className="flex-1 flex-row items-center justify-between py-3 pr-3.5">
                        <Text className="flex-1 pr-3 text-sm text-lucrei-text" numberOfLines={1}>
                          {product.name}
                          {product.shopName ? ` · ${product.shopName}` : ''}
                        </Text>
                        {loadingCounts ? (
                          <ActivityIndicator size="small" color={Colors.textMuted} />
                        ) : (
                          <Text className="text-xs font-semibold text-lucrei-textMuted">
                            {orders} {orders === 1 ? 'pedido' : 'pedidos'}
                          </Text>
                        )}
                      </Pressable>
                    </View>
                  );
                })}
              </ScrollView>
            </View>
          )}
          {open && query.trim().length > 0 && matches.length === 0 && (
            <Text className="mt-2 text-xs text-lucrei-textMuted">Nenhum produto encontrado com esse nome.</Text>
          )}

          {checked.size > 0 && (
            <Button
              label={`Exportar ${checked.size} ${checked.size === 1 ? 'produto' : 'produtos'}`}
              variant="secondary"
              onPress={handleExportSelected}
              disabled={exportingSelected}
              className="mt-3">
              {exportingSelected ? (
                <ActivityIndicator size="small" color={Colors.gold} />
              ) : (
                <Ionicons name="grid-outline" size={16} color={Colors.gold} />
              )}
              <Text className="text-sm font-bold text-lucrei-gold" numberOfLines={1}>
                Exportar {checked.size} {checked.size === 1 ? 'produto' : 'produtos'}
              </Text>
            </Button>
          )}
        </View>
      )}
    </GlassCard>
    </View>
  );
}

function ReportRangeCard({
  token,
  shopId,
  connectedAt,
  provider,
  overLimit,
}: {
  token: string;
  // null = "Todas as lojas" (resumo somado, sem CSV nem backfill - essas
  // duas ações continuam sendo por loja só).
  shopId: string | null;
  connectedAt: string;
  // Marketplace da loja selecionada (null em "Todas as lojas") - decide se
  // o backfill de histórico aparece (ver supportsHistoryBackfill: iFood não
  // tem histórico pra puxar) e o nome do marketplace no texto do card.
  provider: Marketplace | null;
  // Vem já calculado do pai (RelatoriosScreen), que já busca getSalesUsage()
  // uma vez só pra tela inteira - evita essa card repetir a mesma chamada.
  overLimit: boolean;
}) {
  const Colors = useColors();
  const subscriptionAccess = useSubscriptionAccess();
  const blurProfit = subscriptionAccess.isPastDue || overLimit;
  const now = new Date();
  const [mode, setMode] = useState<ReportMode>('month');
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportingExcel, setExportingExcel] = useState(false);
  const [forecast, setForecast] = useState<OrderForecast | null>(null);
  const [pendingOrdersOpen, setPendingOrdersOpen] = useState(false);
  const prevShopIdRef = useRef<string | null>(shopId);
  // Mesma guarda de resposta fora de ordem da Início (summaryRequestIdRef):
  // trocar de mês/ano rápido deixava uma busca velha terminar DEPOIS da
  // nova e sobrescrever o resumo certo com o do mês anterior.
  const loadRequestIdRef = useRef(0);

  const range = useMemo(() => {
    if (mode === 'lifetime') return { from: new Date(connectedAt), to: new Date() };
    if (mode === 'year') return { from: new Date(year, 0, 1), to: new Date(year + 1, 0, 1) };
    return { from: new Date(year, month - 1, 1), to: new Date(year, month, 1) };
  }, [mode, year, month, connectedAt]);

  const load = useCallback(async () => {
    const requestId = ++loadRequestIdRef.current;
    const isStale = () => loadRequestIdRef.current !== requestId;
    if (prevShopIdRef.current !== shopId) {
      prevShopIdRef.current = shopId;
      setSummary(null);
    }
    setLoading(true);
    try {
      const s =
        shopId === null
          ? mode === 'lifetime'
            ? // "Desde que conectei" combinado usa a mesma lógica do lucro
              // vitalício das conquistas - cada loja soma a partir da SUA
              // própria data de conexão (period=all), não faz sentido um
              // "from" único pra todas.
              await getCombinedSummary(token, 'all')
            : await getCombinedSummaryRange(token, range.from, range.to)
          : await getSummaryRange(token, shopId, range.from, range.to);
      if (isStale()) return;
      setSummary(s);
    } catch {
      if (isStale()) return;
      setSummary(null);
    } finally {
      if (!isStale()) setLoading(false);
    }
  }, [token, shopId, range, mode]);

  useEffect(() => {
    load();
  }, [load]);

  // Igual ao card "Previsão de lucro" da Início: pedido já comprado mas
  // ainda não concluído em nenhum marketplace, sem filtro de período (é
  // sempre "quanto tem em aberto agora"), pra explicar a diferença entre o
  // que aparece aqui e o painel da própria Shopee/Mercado Livre.
  useEffect(() => {
    let cancelled = false;
    (shopId === null ? getCombinedOrderForecast(token) : getOrderForecast(token, shopId))
      .then((f) => {
        if (!cancelled) setForecast(f);
      })
      .catch(() => {
        if (!cancelled) setForecast(null);
      });
    return () => {
      cancelled = true;
    };
  }, [token, shopId]);

  function goPrev() {
    if (mode === 'year') {
      setYear((y) => y - 1);
    } else if (mode === 'month') {
      if (month === 1) {
        setMonth(12);
        setYear((y) => y - 1);
      } else {
        setMonth((m) => m - 1);
      }
    }
  }

  function goNext() {
    if (mode === 'year') {
      setYear((y) => y + 1);
    } else if (mode === 'month') {
      if (month === 12) {
        setMonth(1);
        setYear((y) => y + 1);
      } else {
        setMonth((m) => m + 1);
      }
    }
  }

  const nextDisabled =
    mode === 'year'
      ? year >= now.getFullYear()
      : year > now.getFullYear() || (year === now.getFullYear() && month >= now.getMonth() + 1);

  async function handleExport() {
    setExporting(true);
    try {
      await exportOrdersCsv(token, shopId, range.from, range.to);
    } catch (err) {
      showAlert('Não foi possível exportar', err instanceof ApiError ? err.message : 'Tenta de novo em instantes.');
    } finally {
      setExporting(false);
    }
  }

  async function handleExportExcel() {
    setExportingExcel(true);
    try {
      await exportOrdersExcel(token, shopId, range.from, range.to);
    } catch (err) {
      showAlert('Não foi possível exportar', err instanceof ApiError ? err.message : 'Tenta de novo em instantes.');
    } finally {
      setExportingExcel(false);
    }
  }

  const label =
    mode === 'lifetime' ? 'Desde que conectei' : mode === 'year' ? String(year) : `${MONTH_NAMES[month - 1]} de ${year}`;

  const hairline = `${Colors.text}14`;
  const tileStyle = { borderColor: hairline, backgroundColor: `${Colors.surfaceAlt}66` };

  return (
    <View className="gap-3">
    <SectionTitle>Relatório por período</SectionTitle>
    {/* Único card dourado da tela: é onde mora o número principal (lucro do
        período escolhido). */}
    <GlassCard className="p-4" tone="gold">
      <Segmented
        options={['month', 'year', 'lifetime'] as ReportMode[]}
        value={mode}
        onChange={setMode}
        labelFor={(m) => (m === 'month' ? 'Mês' : m === 'year' ? 'Ano' : 'Desde que conectei')}
      />

      {mode !== 'lifetime' ? (
        <View className="mt-4 flex-row items-center justify-between rounded-2xl border p-1.5" style={tileStyle}>
          <Pressable
            onPress={goPrev}
            hitSlop={8}
            className="h-9 w-9 items-center justify-center rounded-full"
            style={{ backgroundColor: `${Colors.text}14` }}>
            <Ionicons name="chevron-back" size={18} color={Colors.text} />
          </Pressable>
          <Text className="font-display text-sm font-semibold text-lucrei-text">{label}</Text>
          <Pressable
            onPress={goNext}
            disabled={nextDisabled}
            hitSlop={8}
            className="h-9 w-9 items-center justify-center rounded-full"
            style={{ backgroundColor: `${Colors.text}14`, opacity: nextDisabled ? 0.3 : 1 }}>
            <Ionicons name="chevron-forward" size={18} color={Colors.text} />
          </Pressable>
        </View>
      ) : (
        <View className="mt-4 items-center justify-center rounded-2xl border p-1.5" style={[tileStyle, { minHeight: 50 }]}>
          <Text className="text-center font-display text-sm font-semibold text-lucrei-text">{label}</Text>
        </View>
      )}

      <View className="mt-5 border-t pt-5" style={{ borderTopColor: hairline }}>
        {loading ? (
          <View className="items-center py-8">
            <ActivityIndicator color={Colors.gold} />
          </View>
        ) : summary ? (
          blurProfit ? (
            <View>
              <Text className="text-xs font-bold uppercase tracking-widest text-lucrei-textMuted">Lucro</Text>
              <View className="mt-3">
                <BlurredValue width={170} height={30} />
              </View>
              <View className="mt-5 flex-row">
                <View className="flex-1 rounded-2xl border p-3.5" style={tileStyle}>
                  <Text className="text-xs text-lucrei-textMuted">Faturamento</Text>
                  <View className="mt-2">
                    <BlurredValue width={90} height={16} />
                  </View>
                </View>
              </View>
            </View>
          ) : (
            <View>
              <Text className="text-xs font-bold uppercase tracking-widest text-lucrei-textMuted">Lucro</Text>
              <Text
                className="mt-1 font-display text-[34px] font-bold leading-[42px]"
                style={{ color: summary.profit >= 0 ? Colors.success : Colors.danger }}
                numberOfLines={1}
                adjustsFontSizeToFit>
                {formatBRL(summary.profit)}
              </Text>
              <View className="mt-4 flex-row gap-3">
                <View className="flex-1 rounded-2xl border p-3.5" style={tileStyle}>
                  <Text className="text-xs text-lucrei-textMuted">Faturamento</Text>
                  <Text className="mt-1 text-base font-bold text-lucrei-text" numberOfLines={1} adjustsFontSizeToFit>
                    {formatBRL(summary.revenue)}
                  </Text>
                </View>
                <View className="flex-1 rounded-2xl border p-3.5" style={tileStyle}>
                  <Ionicons name="receipt-outline" size={15} color={Colors.textMuted} />
                  <Text className="mt-1 text-base font-bold text-lucrei-text" numberOfLines={1} adjustsFontSizeToFit>
                    {summary.ordersCount} {summary.ordersCount === 1 ? 'pedido' : 'pedidos'}
                  </Text>
                </View>
              </View>
            </View>
          )
        ) : (
          <View className="items-center gap-3 py-4">
            <IconHalo name="calendar-outline" color={Colors.gold} size={48} />
            <Text className="text-sm text-lucrei-textMuted">Sem dados nesse período.</Text>
          </View>
        )}
      </View>

      {/* Pedido já comprado mas ainda não concluído em nenhum marketplace -
          explica por que o painel da própria Shopee/Mercado Livre costuma
          mostrar mais pedidos/faturamento que o resumo acima: aqui só conta
          o que já fechou de verdade. Some daqui e entra no resumo sozinho
          assim que o pedido concluir, sem precisar sincronizar de novo. */}
      {forecast !== null && forecast.pendingCount > 0 && (
        <Pressable
          onPress={() => setPendingOrdersOpen(true)}
          hitSlop={4}
          style={({ pressed }) => [
            { borderColor: Colors.goldDim, backgroundColor: `${Colors.surfaceAlt}99`, opacity: pressed ? 0.7 : 1 },
          ]}
          className="mt-4 flex-row items-center justify-between rounded-2xl border border-dashed p-3.5">
          <View className="flex-1 pr-3">
            <Text className="text-sm font-semibold text-lucrei-text">+ {forecast.pendingCount}{' '}
              {forecast.pendingCount === 1 ? 'pedido ainda não concluído' : 'pedidos ainda não concluídos'}
            </Text>
            <Text className="mt-0.5 text-xs leading-4 text-lucrei-textMuted">Ainda em processamento no marketplace. Toque pra ver.</Text>
          </View>
          {blurProfit ? (
            <BlurredValue width={70} />
          ) : (
            <Text className="text-sm font-bold" style={{ color: Colors.goldDim }}>
              + {formatBRL(forecast.projectedProfit)}
            </Text>
          )}
          <Ionicons name="chevron-forward" size={15} color={Colors.textMuted} style={{ marginLeft: 6 }} />
        </Pressable>
      )}

      <PendingOrdersModal
        visible={pendingOrdersOpen}
        onClose={() => setPendingOrdersOpen(false)}
        token={token}
        shopId={shopId}
      />

      {/* Conteúdo próprio (em vez de loading={...}) pra manter o texto
          visível ao lado do spinner enquanto exporta, igual era antes. */}
      <View className="mt-4 flex-row gap-2">
        <Button label="Exportar CSV" variant="secondary" onPress={handleExport} disabled={exporting} className="flex-1">
          {exporting ? (
            <ActivityIndicator size="small" color={Colors.gold} />
          ) : (
            <Ionicons name="download-outline" size={16} color={Colors.gold} />
          )}
          <Text className="text-[13px] font-bold text-lucrei-gold" numberOfLines={1} style={{ flexShrink: 1 }}>
            Exportar CSV
          </Text>
        </Button>
        <Button
          label="Exportar Excel"
          variant="secondary"
          onPress={handleExportExcel}
          disabled={exportingExcel}
          className="flex-1">
          {exportingExcel ? (
            <ActivityIndicator size="small" color={Colors.gold} />
          ) : (
            <Ionicons name="grid-outline" size={16} color={Colors.gold} />
          )}
          <Text className="text-[13px] font-bold text-lucrei-gold" numberOfLines={1} style={{ flexShrink: 1 }}>
            Exportar Excel
          </Text>
        </Button>
      </View>

      {/* Backfill de histórico continua sendo ação de uma loja só - com
          "Todas as lojas" (shopId null) não tem pra qual loja apontar. */}
      {shopId !== null && provider !== null && supportsHistoryBackfill(provider) && (
        <View className="mt-2">
          <HistoryBackfillCard token={token} shopId={shopId} provider={provider} onSynced={load} prominent />
        </View>
      )}
    </GlassCard>
    </View>
  );
}

export default function RelatoriosScreen() {
  const { state, refreshUser } = useAuth();
  // Token em vez do objeto "state" inteiro: refreshUser() troca "state" por
  // um objeto novo a cada chamada (mesmo com os mesmos dados), o que
  // recarregava o relatório de novo sem necessidade.
  const token = state.status === 'authenticated' ? state.token : null;
  const Colors = useColors();
  const { shops, selectedShop, viewingAll, loaded: shopsLoaded } = useSelectedShop();
  const activeShops = useMemo(() => shops.filter((s) => s.status === 'active'), [shops]);
  const { refreshSignal } = useDataRefresh();
  const subscriptionAccess = useSubscriptionAccess();
  const [loadState, setLoadState] = useState<LoadState>('loading');
  const [summary, setSummary] = useState<Summary | null>(null);
  const [products, setProducts] = useState<ShopeeProduct[]>([]);
  const [usage, setUsage] = useState<SalesUsage | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  // Trocar de período com a tela já pronta mantém loadState em 'ready' (de
  // propósito, pra não piscar a tela inteira de loading) - sem isso, nada
  // avisa que os números estão recalculando enquanto o pedido não volta. Mas
  // trocar de LOJA precisa continuar mostrando loading - senão o número da
  // loja anterior fica na tela com cara de travado, enquanto na real já
  // está buscando o resumo certo (reportado ao vivo).
  const [reloading, setReloading] = useState(false);
  const prevShopKeyRef = useRef<string | null>(null);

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
    if (shopChanged) {
      setSummary(null);
      setProducts([]);
    }
    setReloading(true);
    try {
      // Fixo em 30 dias - "Hoje"/"7 dias" não faziam sentido pra um
      // relatório (ninguém olha Curva ABC/produto mais lucrativo do dia).
      const apiPeriod = '30d';
      if (viewingAll) {
        const [summaryRes, productsPerShop, salesUsage] = await Promise.all([
          getCombinedSummary(token, apiPeriod),
          Promise.all(
            activeShops.map((shop) =>
              getShopeeProducts(token, shop.id, apiPeriod).then((res) =>
                res.products.map((p) => ({ ...p, shopName: shop.shopName, shopId: shop.id }))
              )
            )
          ),
          getSalesUsage(token),
        ]);
        setSummary(summaryRes);
        setProducts(productsPerShop.flat());
        setUsage(salesUsage);
      } else if (selectedShop) {
        const [summaryRes, productsRes, salesUsage] = await Promise.all([
          getSummary(token, selectedShop.id, apiPeriod),
          getShopeeProducts(token, selectedShop.id, apiPeriod),
          getSalesUsage(token),
        ]);
        setSummary(summaryRes);
        setProducts(productsRes.products);
        setUsage(salesUsage);
      }
      setLoadState('ready');
    } catch {
      setLoadState('error');
    } finally {
      setReloading(false);
    }
  }, [token, shopsLoaded, selectedShop, viewingAll, activeShops]);

  useEffect(() => {
    load();
  }, [load]);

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
  // atualizar. refreshSignal > 0 evita recarregar de novo no mount (os
  // efeitos acima já cobrem isso).
  useEffect(() => {
    if (refreshSignal > 0) load();
  }, [refreshSignal, load]);

  async function handleRefresh() {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }

  const sold = products.filter((p) => p.orders > 0);
  // shopId já vem preenchido em cada item no modo "Todas as lojas" (ver
  // load() acima) - só falta no modo loja única, onde products.shopId nunca
  // é setado porque é óbvio qual loja é (mas o MissingCostList precisa dele
  // pra saber onde salvar o custo).
  const missingCostItems = sold
    .filter((p) => p.costPrice == null)
    .map((p) => ({ ...p, shopId: p.shopId ?? selectedShop?.id ?? '' }))
    .filter((p) => p.shopId !== '');
  const topProfitable = [...sold].sort((a, b) => (b.profit ?? 0) - (a.profit ?? 0)).slice(0, 5);
  const lossMakers = sold
    .filter((p) => (p.profit ?? 0) < 0)
    .sort((a, b) => (a.profit ?? 0) - (b.profit ?? 0))
    .slice(0, 5);

  const abcItems = classifyAbc(products);
  const abcCounts = (['A', 'B', 'C', 'Z'] as AbcClass[]).map((cls) => ({
    cls,
    count: abcItems.filter((i) => i.cls === cls).length,
  }));

  // Só apresentação: maior valor de cada lista, pra desenhar a barra
  // proporcional de cada linha. Nenhum número novo aparece na tela.
  const abcMaxRevenue = abcItems.reduce((max, i) => Math.max(max, i.revenue), 0);
  const topProfitMax = topProfitable.reduce((max, p) => Math.max(max, Math.abs(p.profit ?? 0)), 0);
  const lossMax = lossMakers.reduce((max, p) => Math.max(max, Math.abs(p.profit ?? 0)), 0);

  // "Shopee" só faz sentido nesse texto quando a loja selecionada é
  // realmente uma Shopee - mesmo problema já corrigido na Início ("Líquido
  // Shopee" aparecendo pra loja Mercado Livre).
  const marketplaceLabelLower = viewingAll ? 'do marketplace' : MARKETPLACE_LABELS_LOWER[selectedShop?.provider ?? 'shopee'];
  // Mesmo tratamento de "ocultar lucro" do atraso de pagamento vale pra quem
  // passou do limite de vendas do plano.
  const isOverLimit = (usage?.overLimit ?? false) || subscriptionAccess.isPastDue;

  return (
    <Screen>
      {/* Cabeçalho fica fora do ScrollView (de propósito, pra não rolar
          junto) - precisa do mesmo teto de largura que o conteúdo rolável
          abaixo, senão desalinha num monitor bem largo (título lá na
          esquerda, cards centralizados mais pra dentro). */}
      <View style={webCapWidth()}>
      <PageHeader
        title="Relatórios"
        subtitle="Pra onde vai o seu lucro."
        right={
          loadState === 'ready' && reloading ? <ActivityIndicator size="small" color={Colors.gold} /> : undefined
        }
      />
      {activeShops.length > 1 && <ShopPicker />}

      {loadState === 'loading' && (
        <View className="mt-12 items-center">
          <View
            className="h-16 w-16 items-center justify-center rounded-full"
            style={{ backgroundColor: `${Colors.gold}1F` }}>
            <ActivityIndicator color={Colors.gold} />
          </View>
        </View>
      )}

      {loadState === 'no-shop' && (
        <GlassCard className="mt-8 items-center p-6">
          <IconHalo name="storefront-outline" color={Colors.gold} size={64} />
          <Text className="mt-4 text-center text-sm leading-5 text-lucrei-textMuted">
            Conecte uma loja Shopee, Mercado Livre, iFood, TikTok Shop ou 99Food na tela Início pra ver seus relatórios aqui.
          </Text>
        </GlassCard>
      )}

      {loadState === 'error' && (
        <GlassCard className="mt-8 items-center p-6">
          <IconHalo name="cloud-offline-outline" color={Colors.danger} size={64} />
          <Text className="mt-4 text-center text-sm leading-5 text-lucrei-textMuted">
            Não foi possível carregar seus relatórios.
          </Text>
          <Button
            label="Tentar de novo"
            variant="outline"
            icon="refresh"
            onPress={load}
            fullWidth={false}
            style={{ alignSelf: 'center' }}
            className="mt-4"
          />
        </GlassCard>
      )}
      </View>

      {loadState === 'ready' && summary && (
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerClassName="mt-5 gap-6 pb-8"
          contentContainerStyle={webCapWidth()}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={handleRefresh} tintColor={Colors.gold} />
          }>
          {/* Em "Todas as lojas", o resumo por mês/ano/desde que conectei
              soma normalmente (o backend já aceita from/to pra todas as
              lojas) - só Exportar CSV e Sincronizar histórico continuam
              escondidos ali dentro, por serem ação de uma loja só. */}
          {token && (viewingAll ? activeShops.length > 0 : selectedShop) && (
            <Reveal>
              <ReportRangeCard
                token={token}
                shopId={viewingAll ? null : selectedShop!.id}
                connectedAt={viewingAll ? (selectedShop?.connectedAt ?? new Date().toISOString()) : selectedShop!.connectedAt}
                provider={viewingAll ? null : selectedShop!.provider}
                overLimit={isOverLimit}
              />
            </Reveal>
          )}

          <PastDueBanner />

          {usage && <UsageBar usage={usage} />}

          {isOverLimit ? (
            <Reveal delay={60}>
              <GlassCard className="items-center px-6 py-8">
                <IconHalo name="lock-closed" color={Colors.gold} size={64} />
                <Text className="mt-4 text-center text-sm leading-5 text-lucrei-textMuted">
                  {subscriptionAccess.isPastDue
                    ? 'Gráficos e detalhamento de lucro ficam ocultos até você regularizar o pagamento.'
                    : 'Gráficos e detalhamento de lucro ficam ocultos até você fazer upgrade do plano.'}
                </Text>
              </GlassCard>
            </Reveal>
          ) : (
            <>
              {token && products.length > 0 && (
                <Reveal delay={60}>
                  <ProductReportCard
                    token={token}
                    fallbackShopId={viewingAll ? null : (selectedShop?.id ?? null)}
                    products={products}
                    blurred={isOverLimit}
                  />
                </Reveal>
              )}

              <Reveal delay={120}>
                <View className="gap-3">
                  <SectionTitle>Lucro por dia</SectionTitle>
                  <GlassCard className="p-4">
                    <DailyProfitChart data={summary.trend} />
                  </GlassCard>
                </View>
              </Reveal>

              <Reveal delay={180}>
                <View className="gap-3">
                  <SectionTitle>Pra onde foi o dinheiro</SectionTitle>
                  <GlassCard className="p-4">
                    {summary.revenue > 0 && (
                      <View className="mb-5 h-3.5 flex-row overflow-hidden rounded-full" style={{ gap: 2 }}>
                        {[
                          { value: summary.productCost, color: Colors.goldDim },
                          { value: summary.shopeeFees, color: Colors.danger },
                          { value: summary.shippingCost, color: Colors.textMuted },
                          { value: summary.taxCost, color: Colors.danger },
                          { value: Math.max(summary.profit, 0), color: Colors.gold },
                        ]
                          .filter((segment) => segment.value > 0)
                          .map((segment, index) => (
                            <LinearGradient
                              key={index}
                              colors={[`${segment.color}B3`, segment.color]}
                              start={{ x: 0, y: 0 }}
                              end={{ x: 0, y: 1 }}
                              style={{ flex: segment.value, height: '100%', borderRadius: 3 }}
                            />
                          ))}
                      </View>
                    )}
                    <CostBar label="Custo do produto" value={summary.productCost} total={summary.revenue} color={Colors.goldDim} />
                    <CostBar label={`Taxas ${marketplaceLabelLower}`} value={summary.shopeeFees} total={summary.revenue} color={Colors.danger} />
                    <CostBar label="Frete" value={summary.shippingCost} total={summary.revenue} color={Colors.textMuted} />
                    {summary.taxCost > 0 && (
                      <CostBar label="Imposto" value={summary.taxCost} total={summary.revenue} color={Colors.danger} />
                    )}
                    <CostBar label="Lucro" value={summary.profit} total={summary.revenue} color={Colors.gold} />
                    {summary.itemsMissingCost > 0 && token && (
                      <MissingCostList token={token} items={missingCostItems} onSaved={load} />
                    )}
                  </GlassCard>
                </View>
              </Reveal>

              {abcItems.length > 0 && (
                <Reveal delay={240}>
                  <View className="gap-3">
                    <SectionTitle>Curva ABC</SectionTitle>
                    <GlassCard className="p-4">
                      <Text className="mb-4 text-xs leading-4 text-lucrei-textMuted">
                        Classificação dos produtos pela contribuição no faturamento.
                      </Text>

                      <View className="mb-4 h-2.5 flex-row overflow-hidden rounded-full" style={{ gap: 2 }}>
                        {abcCounts
                          .filter((c) => c.count > 0)
                          .map((c) => (
                            <View
                              key={c.cls}
                              style={{
                                flex: c.count,
                                backgroundColor: getAbcBackground(c.cls, Colors),
                                height: '100%',
                                borderRadius: 3,
                              }}
                            />
                          ))}
                      </View>

                      <View
                        className="mb-1 gap-2 rounded-2xl border p-3"
                        style={{ borderColor: `${Colors.text}14`, backgroundColor: `${Colors.surfaceAlt}66` }}>
                        {abcCounts
                          .filter((c) => c.count > 0)
                          .map((c) => (
                            <View key={c.cls} className="flex-row items-center gap-2">
                              <View
                                className="h-2.5 w-2.5 rounded-[3px]"
                                style={{ backgroundColor: getAbcBackground(c.cls, Colors) }}
                              />
                              <Text className="flex-1 text-xs text-lucrei-textMuted">
                                {c.cls}: {c.count} · {ABC_DESCRIPTION[c.cls]}
                              </Text>
                            </View>
                          ))}
                      </View>

                      <View>
                        {abcItems.map((item, index) => (
                          <AbcRow
                            key={`${item.product.shopId ?? ''}-${item.product.shopeeItemId}`}
                            item={item}
                            max={abcMaxRevenue}
                            divider={index > 0}
                          />
                        ))}
                      </View>
                    </GlassCard>
                  </View>
                </Reveal>
              )}

              {topProfitable.length > 0 && (
                <Reveal delay={300}>
                  <View className="gap-3">
                    <SectionTitle>Produtos mais lucrativos</SectionTitle>
                    <GlassCard className="px-4 py-1">
                      {topProfitable.map((p, index) => (
                        <ProductRankRow
                          key={`${p.shopId ?? ''}-${p.shopeeItemId}`}
                          product={p}
                          rank={index + 1}
                          max={topProfitMax}
                          divider={index > 0}
                          highlight={index === 0}
                        />
                      ))}
                    </GlassCard>
                  </View>
                </Reveal>
              )}

              {lossMakers.length > 0 && (
                <Reveal delay={360}>
                  <View className="gap-3">
                    <SectionTitle>Produtos no prejuízo</SectionTitle>
                    <GlassCard className="px-4 py-1">
                      {lossMakers.map((p, index) => (
                        <ProductRankRow
                          key={`${p.shopId ?? ''}-${p.shopeeItemId}`}
                          product={p}
                          rank={index + 1}
                          max={lossMax}
                          divider={index > 0}
                        />
                      ))}
                    </GlassCard>
                  </View>
                </Reveal>
              )}
            </>
          )}
        </ScrollView>
      )}
    </Screen>
  );
}
