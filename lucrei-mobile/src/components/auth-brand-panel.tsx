import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import { Image } from 'expo-image';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import Svg, { Circle, Defs, RadialGradient, Rect, Stop } from 'react-native-svg';

import { GlassCard } from '@/components/glass-card';
import { Reveal } from '@/components/reveal';
import { Text } from '@/components/text';
import { Sparkline } from '@/components/sparkline';

// Sempre a variante "escura" da logo (feita pra fundo preto), independente
// do tema claro/escuro que o usuário escolheu no app - esse painel é a
// identidade visual da marca (preto + dourado), não muda com o tema.
const LOGO = require('../../assets/images/lucrei-logo.png');
const LOGO_ASPECT = 449 / 153;
const LOGO_WIDTH = 168;

// #0A0A0B é o MESMO preto do fundo do resto da página (lucrei-bg) - um
// painel "cheio" dessa cor ficava idêntico ao vazio ao redor, sem nenhum
// contraste (reclamado ao vivo: tela de login "sem impacto" comparada a
// uma referência com painel de cor sólida preenchendo a metade da tela de
// verdade). O gradiente (ainda preto, não muda a identidade visual) mais o
// brilho dourado e a borda à direita são o que cria a separação "dois
// painéis" que faltava, mesmo as duas metades sendo da mesma paleta.
const BRAND_BG_FROM = '#0A0A0B';
const BRAND_BG_TO = '#15110A';
const BRAND_GOLD = '#F5C518';
const BRAND_GOLD_BRIGHT = '#FFE27A';
const BRAND_SUCCESS = '#3DD68C';

const TREND = [18, 32, 27, 41, 38, 55, 49, 68, 63, 82, 76, 93];

const TAGLINES = {
  login: 'Veja o lucro real de cada venda, não só o faturamento.',
  signup: 'Acompanhe seu lucro de verdade - leva menos de um minuto pra começar.',
} as const;

const BENEFITS: { icon: keyof typeof Ionicons.glyphMap; text: string }[] = [
  { icon: 'receipt-outline', text: 'Taxas, comissões e custos descontados de cada pedido' },
  { icon: 'storefront-outline', text: 'Shopee, Mercado Livre, iFood, TikTok Shop e 99Food' },
  { icon: 'trending-up-outline', text: 'Descubra quais vendas dão lucro de verdade' },
];

// Números fixos de demonstração (não são dados de ninguém) - por isso o
// selo "Exemplo ilustrativo" ao lado.
const DEMO_SALE = [
  { label: 'Venda', value: 'R$ 120,00', color: '#FFFFFF' },
  { label: 'Taxas e custos', value: '− R$ 81,40', color: 'rgba(255,255,255,0.72)' },
  { label: 'Lucro real', value: 'R$ 38,60', color: BRAND_SUCCESS },
];

export function AuthBrandPanel({ variant }: { variant: keyof typeof TAGLINES }) {
  // O painel ocupa metade da janela (flex-1 ao lado do formulário) e não
  // rola - o conteúdo se adapta à largura/altura disponíveis pra nunca
  // cortar em notebook de tela baixa (1366x768 sobra ~650px de altura).
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const contentWidth = Math.max(280, Math.min(520, windowWidth / 2 - 96));
  const taglineSize = contentWidth >= 480 ? 34 : contentWidth >= 400 ? 30 : 26;
  const showEyebrow = windowHeight >= 640;
  const showBreakdown = windowHeight >= 700;
  const showBenefits = windowHeight >= 840;
  const cardPadding = 22;

  return (
    <View className="flex-1 items-center justify-center overflow-hidden px-12">
      <LinearGradient
        colors={[BRAND_BG_FROM, BRAND_BG_TO]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={StyleSheet.absoluteFill}
      />
      {/* Brilho dourado suave ancorado embaixo à esquerda - mesmo truque de
          "sheen" diagonal já usado nos StatTile, só que bem mais sutil e
          grande aqui, pra dar profundidade sem competir com o texto. */}
      <LinearGradient
        colors={['rgba(245,197,24,0.14)', 'rgba(245,197,24,0)']}
        start={{ x: 0, y: 1 }}
        end={{ x: 0.7, y: 0.2 }}
        style={StyleSheet.absoluteFill}
        pointerEvents="none"
      />
      {/* Luz ambiente própria do painel (clarão em cima à esquerda + um mais
          quente atrás do card) e anéis finos ao fundo - é o que o card de
          vidro desfoca; blur em cima de cor chapada não aparece. */}
      <View pointerEvents="none" style={StyleSheet.absoluteFill}>
        <Svg width="100%" height="100%">
          <Defs>
            <RadialGradient id="authBrandGlowTop" cx="8%" cy="0%" r="70%">
              <Stop offset="0" stopColor={BRAND_GOLD} stopOpacity={0.26} />
              <Stop offset="0.5" stopColor={BRAND_GOLD} stopOpacity={0.06} />
              <Stop offset="1" stopColor={BRAND_GOLD} stopOpacity={0} />
            </RadialGradient>
            <RadialGradient id="authBrandGlowCard" cx="78%" cy="78%" r="55%">
              <Stop offset="0" stopColor={BRAND_GOLD_BRIGHT} stopOpacity={0.16} />
              <Stop offset="1" stopColor={BRAND_GOLD} stopOpacity={0} />
            </RadialGradient>
          </Defs>
          <Rect x="0" y="0" width="100%" height="100%" fill="url(#authBrandGlowTop)" />
          <Rect x="0" y="0" width="100%" height="100%" fill="url(#authBrandGlowCard)" />
          {[180, 300, 420, 540].map((r, i) => (
            <Circle
              key={r}
              cx="100%"
              cy="100%"
              r={r}
              fill="none"
              stroke={BRAND_GOLD}
              strokeWidth={1}
              opacity={0.1 - i * 0.02}
            />
          ))}
        </Svg>
      </View>
      {/* Fio dourado na divisa com o formulário, sumindo nas pontas. */}
      <LinearGradient
        colors={['rgba(245,197,24,0)', 'rgba(245,197,24,0.38)', 'rgba(245,197,24,0)']}
        start={{ x: 0, y: 0 }}
        end={{ x: 0, y: 1 }}
        style={{ position: 'absolute', top: 0, bottom: 0, right: 0, width: 1 }}
        pointerEvents="none"
      />

      <View style={{ width: contentWidth }}>
        <Reveal>
          <View style={{ width: LOGO_WIDTH, height: LOGO_WIDTH / LOGO_ASPECT }}>
            <Image source={LOGO} style={{ width: '100%', height: '100%' }} contentFit="contain" />
          </View>
        </Reveal>

        <Reveal delay={70} className="mt-7">
          {showEyebrow ? (
            <View
              className="mb-4 flex-row items-center gap-2 self-start rounded-full px-3 py-1.5"
              style={{
                borderWidth: 1,
                borderColor: 'rgba(245,197,24,0.32)',
                backgroundColor: 'rgba(245,197,24,0.08)',
              }}>
              <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: BRAND_GOLD }} />
              <Text className="text-[11px] font-bold uppercase tracking-widest" style={{ color: BRAND_GOLD }}>
                Lucro real, venda por venda
              </Text>
            </View>
          ) : null}
          <Text
            className="font-display font-bold text-white"
            style={{ fontSize: taglineSize, lineHeight: Math.round(taglineSize * 1.22), letterSpacing: -0.5 }}>
            {TAGLINES[variant]}
          </Text>
        </Reveal>

        {showBenefits ? (
          <Reveal delay={140} className="mt-6">
            <View style={{ gap: 12 }}>
              {BENEFITS.map((b) => (
                <View key={b.icon} className="flex-row items-center gap-3">
                  <View
                    className="h-8 w-8 items-center justify-center rounded-xl"
                    style={{ backgroundColor: 'rgba(245,197,24,0.12)' }}>
                    <Ionicons name={b.icon} size={16} color={BRAND_GOLD} />
                  </View>
                  <Text className="flex-1 text-sm font-medium text-white/70">{b.text}</Text>
                </View>
              ))}
            </View>
          </Reveal>
        ) : null}

        <Reveal delay={210} className="mt-7">
          <GlassCard
            tone="gold"
            style={{
              padding: cardPadding,
              shadowColor: BRAND_GOLD,
              shadowOpacity: 0.16,
              shadowRadius: 40,
              shadowOffset: { width: 0, height: 18 },
            }}>
            <Text
              className="font-display font-extrabold"
              style={{ color: BRAND_GOLD, fontSize: 60, lineHeight: 64, letterSpacing: -2 }}>
              +93%
            </Text>
            <Text className="mt-1.5 text-sm leading-5 text-white/60">
              de lucro identificado em vendas que pareciam empatar
            </Text>
            <View className="mt-2" style={{ marginHorizontal: -10 }}>
              <Sparkline data={TREND} width={contentWidth - cardPadding * 2 + 18} height={showBreakdown ? 76 : 68} />
            </View>

            {showBreakdown ? (
              <>
                <View className="mt-3" style={{ height: 1, backgroundColor: 'rgba(255,255,255,0.08)' }} />
                <View className="mt-3.5 flex-row items-end">
                  {DEMO_SALE.map((item, i) => (
                    <View key={item.label} style={{ flex: i === 1 ? 1.2 : 1 }}>
                      <Text className="text-[10px] font-semibold uppercase tracking-wider text-white/45" numberOfLines={1}>
                        {item.label}
                      </Text>
                      <Text className="mt-1 text-base font-bold" style={{ color: item.color }} numberOfLines={1}>
                        {item.value}
                      </Text>
                    </View>
                  ))}
                </View>
                <Text className="mt-3 text-[10px] text-white/35">Exemplo ilustrativo</Text>
              </>
            ) : null}
          </GlassCard>
        </Reveal>
      </View>
    </View>
  );
}
