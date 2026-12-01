import { useEffect, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';

import { GlassCard } from '@/components/glass-card';
import { PageHeader } from '@/components/page-header';
import { Reveal } from '@/components/reveal';
import { Screen } from '@/components/screen';
import { Text } from '@/components/text';
import { ShopTaxpayerToggle } from '@/components/shop-taxpayer-toggle';
import { TextField } from '@/components/text-field';
import { formatBRL } from '@/lib/format';
import {
  SHOPEE_FEE_BANDS,
  breakdownForPrice,
  suggestedPriceForNet,
  targetNetFromCost,
  type ShopeeBreakdown,
  type TaxpayerType,
} from '@/lib/shopee-pricing';
import { webCapWidth } from '@/lib/responsive';
import { useSelectedShop } from '@/lib/selected-shop';
import { useColors } from '@/lib/theme';

type Mode = 'calcular' | 'conferir';
type CalcMode = 'liquido' | 'custo';

// Aceita "45,00", "45.00" e "1.234,50". Vazio ou inválido vira null.
function parseBRL(text: string): number | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const normalized = trimmed.includes(',') ? trimmed.replace(/\./g, '').replace(',', '.') : trimmed;
  const value = Number(normalized);
  return Number.isFinite(value) ? value : null;
}

function percentLabel(rate: number) {
  return `${Math.round(rate * 100)}%`;
}

export default function PrecificadorScreen() {
  const Colors = useColors();
  const [mode, setMode] = useState<Mode>('calcular');
  const [calcMode, setCalcMode] = useState<CalcMode>('liquido');
  const [netInput, setNetInput] = useState('');
  const [costInput, setCostInput] = useState('');
  const [marginInput, setMarginInput] = useState('');
  const [priceInput, setPriceInput] = useState('');
  const { selectedShop, viewingAll } = useSelectedShop();
  // A tabela segue o cadastro da loja escolhida. Em "Todas as lojas" não há
  // uma loja só, então cai no padrão CNPJ.
  const useShopTable = !viewingAll && selectedShop !== null;
  const [taxpayer, setTaxpayer] = useState<TaxpayerType>('cnpj');
  // Quando troca de loja (ou o cadastro dela muda), volta pro valor salvo dela.
  useEffect(() => {
    setTaxpayer(useShopTable ? selectedShop.taxpayerType : 'cnpj');
  }, [useShopTable, selectedShop?.id, selectedShop?.taxpayerType]);

  let result: ShopeeBreakdown | null = null;
  let suggestedPrice: number | null = null;

  if (mode === 'calcular') {
    const targetNet =
      calcMode === 'liquido'
        ? parseBRL(netInput)
        : (() => {
            const cost = parseBRL(costInput);
            const margin = parseBRL(marginInput);
            return cost !== null && margin !== null && cost > 0 ? targetNetFromCost(cost, margin) : null;
          })();
    suggestedPrice = targetNet !== null ? suggestedPriceForNet(targetNet, taxpayer) : null;
    result = suggestedPrice !== null ? breakdownForPrice(suggestedPrice, taxpayer) : null;
  } else {
    const price = parseBRL(priceInput);
    result = price !== null && price > 0 ? breakdownForPrice(price, taxpayer) : null;
  }

  const tabs: { key: Mode; label: string }[] = [
    { key: 'calcular', label: 'Calcular preço de venda' },
    { key: 'conferir', label: 'Conferir um preço já usado' },
  ];
  const calcTabs: { key: CalcMode; label: string }[] = [
    { key: 'liquido', label: 'Valor líquido direto' },
    { key: 'custo', label: 'Custo + margem %' },
  ];

  const hairline = `${Colors.text}14`;
  // Verde quando sobra dinheiro, vermelho quando o preço dá prejuízo.
  const netColor = result ? (result.net < 0 ? Colors.danger : Colors.success) : Colors.textMuted;

  return (
    <Screen>
      <ScrollView
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        contentContainerClassName="pb-8"
        contentContainerStyle={webCapWidth()}>
      <Reveal>
        <PageHeader
          title="Precificador Shopee"
          subtitle="Calcula o preço certo considerando comissão + taxa fixa por faixa — não uma margem única."
        />
      </Reveal>

      {useShopTable && (
        <GlassCard className="mt-5 p-4" borderRadius={16}>
          <ShopTaxpayerToggle
            key={selectedShop.id}
            shop={selectedShop}
            value={taxpayer}
            onChange={setTaxpayer}
          />
        </GlassCard>
      )}

      <Reveal delay={60} className="mt-5">
      <View
        className="flex-row gap-1.5 rounded-2xl border p-1.5"
        style={{ borderColor: `${Colors.text}1F`, backgroundColor: `${Colors.surfaceAlt}99` }}>
        {tabs.map((tab) => (
          <Pressable
            key={tab.key}
            onPress={() => setMode(tab.key)}
            className="min-h-[40px] flex-1 items-center justify-center rounded-xl px-1 py-2.5"
            style={{ backgroundColor: mode === tab.key ? Colors.gold : 'transparent' }}>
            {/* "Conferir um preço já usado" não cabia numa linha só no
                celular, esticando essa aba pra 2 linhas enquanto a vizinha
                ("Calcular preço de venda") ficava 1 linha só - as duas
                caixas esticavam pra mesma altura (a do texto maior), mas o
                texto curto sobrava "flutuando" no meio de uma caixa alta
                demais, com cara estranha (reportado ao vivo, print em
                anexo). text-xs (era text-sm) dá espaço de sobra pra caber
                numa linha só; numberOfLines+adjustsFontSizeToFit é rede de
                segurança pro nativo (web ainda cai pra 1 linha só mesmo sem
                adjustsFontSizeToFit, que o react-native-web não implementa). */}
            <Text
              className="text-xs font-semibold"
              numberOfLines={1}
              adjustsFontSizeToFit
              style={{ color: mode === tab.key ? Colors.onGold : Colors.textMuted }}>
              {tab.label}
            </Text>
          </Pressable>
        ))}
      </View>
      </Reveal>

      <Reveal delay={120} className="mt-4">
      <GlassCard className="p-5">
        {mode === 'calcular' ? (
          <>
            <Text className="mb-3 text-xs font-bold uppercase tracking-widest text-lucrei-textMuted">
              O que você quer receber
            </Text>
            <View className="mb-5 flex-row gap-2">
              {calcTabs.map((tab) => (
                <Pressable
                  key={tab.key}
                  onPress={() => setCalcMode(tab.key)}
                  className="min-h-[44px] flex-1 items-center justify-center rounded-xl border px-2 py-2.5"
                  style={{
                    borderColor: calcMode === tab.key ? `${Colors.gold}99` : `${Colors.text}1F`,
                    backgroundColor: calcMode === tab.key ? `${Colors.gold}1F` : 'transparent',
                  }}>
                  <Text
                    className={`text-center text-sm ${calcMode === tab.key ? 'font-bold' : 'font-medium'}`}
                    style={{ color: calcMode === tab.key ? Colors.gold : Colors.textMuted }}>
                    {tab.label}
                  </Text>
                </Pressable>
              ))}
            </View>

            {calcMode === 'liquido' ? (
              <>
                <TextField
                  label="Valor líquido desejado por item vendido (R$)"
                  placeholder="Ex: 45,00"
                  keyboardType="decimal-pad"
                  value={netInput}
                  onChangeText={setNetInput}
                />
                <Text className="text-xs leading-4 text-lucrei-textMuted">
                  O subsídio Pix não é descontado de você — ele é bancado pela Shopee pra baratear o preço ao comprador,
                  então não entra nessa conta.
                </Text>
              </>
            ) : (
              <>
                <TextField
                  label="Custo do produto (R$)"
                  placeholder="Ex: 30,00"
                  keyboardType="decimal-pad"
                  value={costInput}
                  onChangeText={setCostInput}
                />
                <TextField
                  label="Margem sobre o custo (%)"
                  placeholder="Ex: 40"
                  keyboardType="decimal-pad"
                  value={marginInput}
                  onChangeText={setMarginInput}
                />
                <Text className="text-xs leading-4 text-lucrei-textMuted">
                  Você quer receber o custo mais a margem. Ex: custo R$ 30 com margem 40% = R$ 42 líquidos.
                </Text>
              </>
            )}
          </>
        ) : (
          <>
            <TextField
              label="Preço de venda anunciado (R$)"
              placeholder="Ex: 59,90"
              keyboardType="decimal-pad"
              value={priceInput}
              onChangeText={setPriceInput}
            />
            <Text className="text-xs leading-4 text-lucrei-textMuted">Veja quanto a Shopee desconta e quanto sobra pra você nesse preço.</Text>
          </>
        )}
      </GlassCard>
      </Reveal>

      {/* O destaque da tela: o preço em dourado, na fonte de display. */}
      <Reveal delay={180} className="mt-4">
      <GlassCard tone="gold" className="p-5">
        <Text className="text-xs font-bold uppercase tracking-widest text-lucrei-gold">
          {mode === 'calcular' ? 'Preço sugerido' : 'Resultado'}
        </Text>

        {result && suggestedPrice !== null && mode === 'calcular' ? (
          <Text className="mt-4 text-center text-sm text-lucrei-textMuted">Coloque este preço no anúncio</Text>
        ) : null}
        <Text
          className="my-3 text-center font-display text-[40px] font-extrabold leading-[48px]"
          style={{ color: result ? Colors.gold : Colors.textMuted }}>
          {result ? (mode === 'calcular' && suggestedPrice !== null ? formatBRL(suggestedPrice) : formatBRL(result.price)) : '—'}
        </Text>

        {result ? (
          <View className="mt-2 border-t" style={{ borderColor: hairline }}>
            <Row label={`Comissão (${percentLabel(result.commissionRate)})`} value={`− ${formatBRL(result.commission)}`} />
            <Row label="Taxa fixa" value={`− ${formatBRL(result.fixedFee)}`} />
            <Row label="Total de taxas" value={`− ${formatBRL(result.totalFees)}`} strong />
            <View
              className="mt-4 flex-row items-center justify-between gap-3 rounded-2xl border px-4 py-3.5"
              style={{ borderColor: `${netColor}59`, backgroundColor: `${netColor}1A` }}>
              <Text className="flex-1 text-sm font-semibold text-lucrei-text">Você recebe (líquido)</Text>
              <Text className="font-display text-xl font-bold" style={{ color: netColor }}>
                {formatBRL(result.net)}
              </Text>
            </View>
          </View>
        ) : (
          <Text className="mt-1 text-center text-sm text-lucrei-textMuted">
            {mode === 'calcular' ? 'Preencha o valor pra ver o preço sugerido.' : 'Preencha o preço pra ver o resultado.'}
          </Text>
        )}
      </GlassCard>
      </Reveal>

      <Reveal delay={240} className="mt-4">
      <GlassCard className="p-5">
        <Text className="mb-2 text-xs font-bold uppercase tracking-widest text-lucrei-textMuted">
          {taxpayer === 'cnpj' ? 'Tabela de referência (CNPJ, vigente desde 01/03/2026)' : 'Tabela de referência (CPF)'}
        </Text>
        <Text className="mb-4 text-xs leading-4 text-lucrei-textMuted">
          {useShopTable
            ? `Usando o cadastro ${taxpayer.toUpperCase()} da loja ${selectedShop.shopName}.`
            : 'Em "Todas as lojas" usa a tabela de CNPJ. Escolha uma loja pra usar o cadastro dela.'}
          {taxpayer === 'cpf' ? ' Taxas de CPF levantadas em fontes de terceiros, ainda não conferidas com a Shopee.' : ''}
        </Text>
        <View className="flex-row gap-2 pb-2.5">
          <Text className="flex-[2] text-[10px] font-bold uppercase tracking-wider text-lucrei-textMuted">Faixa</Text>
          <Text className="flex-1 text-right text-[10px] font-bold uppercase tracking-wider text-lucrei-textMuted">Comissão</Text>
          <Text className="flex-1 text-right text-[10px] font-bold uppercase tracking-wider text-lucrei-textMuted">Taxa fixa</Text>
          <Text className="flex-1 text-right text-[10px] font-bold uppercase tracking-wider text-lucrei-textMuted">Subsídio Pix</Text>
        </View>
        {SHOPEE_FEE_BANDS[taxpayer].map((band) => (
          <View key={band.minPrice} className="flex-row items-center gap-2 border-t py-3" style={{ borderColor: hairline }}>
            <Text className="flex-[2] text-sm text-lucrei-text">{band.label}</Text>
            <Text className="flex-1 text-right text-sm font-semibold text-lucrei-text">{percentLabel(band.commissionRate)}</Text>
            <Text className="flex-1 text-right text-sm font-semibold text-lucrei-text">{formatBRL(band.fixedFee)}</Text>
            <Text className="flex-1 text-right text-sm text-lucrei-textMuted">{band.pixSubsidy}</Text>
          </View>
        ))}
      </GlassCard>
      </Reveal>
      </ScrollView>
    </Screen>
  );
}

function Row({ label, value, strong = false }: { label: string; value: string; strong?: boolean }) {
  const Colors = useColors();
  return (
    <View
      className="flex-row items-center justify-between gap-3 border-b py-3"
      style={{ borderColor: `${Colors.text}14` }}>
      <Text className={`flex-1 text-sm ${strong ? 'font-semibold text-lucrei-text' : 'text-lucrei-textMuted'}`}>{label}</Text>
      <Text className={`text-sm text-lucrei-text ${strong ? 'font-bold' : 'font-semibold'}`}>{value}</Text>
    </View>
  );
}
