import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { usePathname, useRouter } from 'expo-router';
import { useEffect, useState, type PropsWithChildren } from 'react';
import { Pressable, ScrollView, View } from 'react-native';

import { Text } from '@/components/text';
import { AchievementsCard } from '@/components/achievements-card';
import { getCombinedSummary } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useIsDesktopWeb } from '@/lib/responsive';
import { useSelectedShop } from '@/lib/selected-shop';
import { useAppTheme } from '@/lib/theme';

const LOGO_LIGHT = require('../../assets/images/lucrei-logo-light.png');
const LOGO_DARK = require('../../assets/images/lucrei-logo.png');
const LOGO_ASPECT = 449 / 153;
const LOGO_WIDTH = 120;
const LOGO_HEIGHT = LOGO_WIDTH / LOGO_ASPECT;

type IconName = keyof typeof Ionicons.glyphMap;

const NAV_ITEMS: { href: '/' | '/pedidos' | '/produtos' | '/relatorios' | '/etiquetas' | '/precificador' | '/configuracoes'; active: IconName; inactive: IconName; label: string }[] = [
  { href: '/', active: 'home', inactive: 'home-outline', label: 'Início' },
  { href: '/pedidos', active: 'receipt', inactive: 'receipt-outline', label: 'Pedidos' },
  { href: '/produtos', active: 'cube', inactive: 'cube-outline', label: 'Produtos' },
  { href: '/relatorios', active: 'bar-chart', inactive: 'bar-chart-outline', label: 'Relatórios' },
  { href: '/etiquetas', active: 'print', inactive: 'print-outline', label: 'Etiquetas' },
  { href: '/precificador', active: 'pricetag', inactive: 'pricetag-outline', label: 'Precificador' },
  { href: '/configuracoes', active: 'settings', inactive: 'settings-outline', label: 'Configurações' },
];

// Menu lateral fixo pra quando o app roda numa janela larga de desktop (o
// app Electron, ou o site num navegador maximizado) - substitui a barra de
// abas de baixo, que continua existindo e funcionando normalmente em
// qualquer janela estreita (celular nativo ou web estreito).
export function DesktopShell({ children }: PropsWithChildren) {
  const isDesktop = useIsDesktopWeb();
  const pathname = usePathname();

  if (!isDesktop) return <>{children}</>;
  // Tela solta pro fundador (ver admin.tsx) - visual próprio, sem o menu
  // normal do app, pra não parecer só mais uma aba do Lucrei.
  if (pathname === '/admin') return <AdminShell>{children}</AdminShell>;

  return <DesktopShellInner>{children}</DesktopShellInner>;
}

function AdminShell({ children }: PropsWithChildren) {
  const { colors: Colors } = useAppTheme();
  const router = useRouter();

  return (
    <View className="flex-1 bg-lucrei-bg">
      <View className="flex-row items-center justify-between border-b border-lucrei-border px-6 py-3.5">
        <Text className="text-sm font-semibold text-lucrei-text">Lucrei · Admin</Text>
        <Pressable onPress={() => router.push('/')} className="flex-row items-center gap-1.5">
          <Ionicons name="arrow-back" size={14} color={Colors.textMuted} />
          <Text className="text-xs text-lucrei-textMuted">Voltar pro app</Text>
        </Pressable>
      </View>
      <View className="flex-1">{children}</View>
    </View>
  );
}

function DesktopShellInner({ children }: PropsWithChildren) {
  const { scheme, colors: Colors } = useAppTheme();
  const { state, logout } = useAuth();
  const { shops } = useSelectedShop();
  const pathname = usePathname();
  const router = useRouter();
  const [lifetimeProfit, setLifetimeProfit] = useState<number | null>(null);
  const [hoveredHref, setHoveredHref] = useState<string | null>(null);

  const userName = state.status === 'authenticated' ? state.user.name : '';
  const userEmail = state.status === 'authenticated' ? state.user.email : '';
  const userInitial = (userName.trim()[0] ?? userEmail[0] ?? '?').toUpperCase();

  const token = state.status === 'authenticated' ? state.token : null;
  const hasShop = shops.some((s) => s.status === 'active');

  // Mesmo lucro vitalício que alimentava o card de Conquistas na tela
  // Início - fica aqui porque no desktop largo o card mora fixo na barra
  // lateral (visível em toda tela, não só na Início).
  useEffect(() => {
    if (!token) {
      setLifetimeProfit(null);
      return;
    }
    getCombinedSummary(token, 'all')
      .then((s) => setLifetimeProfit(s.profit))
      .catch(() => setLifetimeProfit(null));
  }, [token, shops.length]);

  return (
    <View className="flex-1 flex-row bg-lucrei-bg">
      <View
        className="w-64 justify-between px-4 py-6"
        style={{ borderRightWidth: 1, borderRightColor: `${Colors.text}14`, backgroundColor: `${Colors.surface}99` }}>
        {/* Clarão dourado atrás da logo, sumindo pra baixo - mesma luz
            ambiente das telas, pra barra não parecer um bloco chapado
            colado ao lado do conteúdo. */}
        <LinearGradient
          colors={[`${Colors.gold}${scheme === 'dark' ? '24' : '14'}`, `${Colors.gold}00`]}
          start={{ x: 0, y: 0 }}
          end={{ x: 0.6, y: 1 }}
          style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 260 }}
          pointerEvents="none"
        />
        {/* Rola sozinho quando a janela é baixa: com o card de Conquistas no
            topo, os últimos itens do menu ficavam escondidos atrás do
            cartão da conta numa janela de ~640px de altura. */}
        <ScrollView className="mb-3 flex-1" showsVerticalScrollIndicator={false}>
          <View style={{ width: LOGO_WIDTH, height: LOGO_HEIGHT, marginLeft: 8, marginBottom: 28 }}>
            <Image
              source={scheme === 'dark' ? LOGO_DARK : LOGO_LIGHT}
              style={{ width: '100%', height: '100%' }}
              contentFit="contain"
            />
          </View>

          {state.status === 'authenticated' && hasShop && lifetimeProfit !== null && (
            <View className="mb-4">
              <AchievementsCard compact totalProfit={lifetimeProfit} accountCreatedAt={state.user.createdAt} />
            </View>
          )}

          <View className="gap-1">
            {NAV_ITEMS.map((item) => {
              const isActive = item.href === '/' ? pathname === '/' : pathname.startsWith(item.href);
              return (
                <Pressable
                  key={item.href}
                  onPress={() => router.push(item.href)}
                  onHoverIn={() => setHoveredHref(item.href)}
                  onHoverOut={() => setHoveredHref((current) => (current === item.href ? null : current))}
                  accessibilityRole="link"
                  accessibilityLabel={item.label}
                  className="flex-row items-center gap-3 overflow-hidden rounded-xl px-3 py-2.5"
                  style={{
                    backgroundColor: isActive
                      ? `${Colors.gold}1F`
                      : hoveredHref === item.href
                        ? `${Colors.text}0F`
                        : 'transparent',
                    borderWidth: 1,
                    borderColor: isActive ? `${Colors.gold}40` : 'transparent',
                  }}>
                  {/* Barrinha dourada à esquerda marcando a tela atual. */}
                  {isActive ? (
                    <View
                      style={{
                        position: 'absolute',
                        left: 0,
                        top: 9,
                        bottom: 9,
                        width: 3,
                        borderTopRightRadius: 3,
                        borderBottomRightRadius: 3,
                        backgroundColor: Colors.gold,
                      }}
                    />
                  ) : null}
                  <Ionicons name={isActive ? item.active : item.inactive} size={18} color={isActive ? Colors.gold : Colors.textMuted} />
                  <Text style={{ color: isActive ? Colors.text : Colors.textMuted, fontWeight: isActive ? '700' : '500', fontSize: 14 }}>
                    {item.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </ScrollView>

        {/* Rodapé: quem está logado + sair. Antes era só um botão vermelho
            solto; com nome/e-mail vira um "cartão da conta" e o sair fica
            discreto (ícone), sem competir com a navegação. */}
        <View
          className="flex-row items-center gap-3 rounded-2xl border px-3 py-2.5"
          style={{ borderColor: `${Colors.text}1F`, backgroundColor: `${Colors.surfaceAlt}99` }}>
          <View
            className="h-9 w-9 items-center justify-center rounded-full"
            style={{ backgroundColor: `${Colors.gold}26`, borderWidth: 1, borderColor: `${Colors.gold}59` }}>
            <Text style={{ color: Colors.gold, fontWeight: '700', fontSize: 14 }}>{userInitial}</Text>
          </View>
          <View className="flex-1">
            <Text numberOfLines={1} style={{ color: Colors.text, fontWeight: '600', fontSize: 13 }}>
              {userName}
            </Text>
            <Text numberOfLines={1} style={{ color: Colors.textMuted, fontSize: 11 }}>
              {userEmail}
            </Text>
          </View>
          <Pressable onPress={logout} hitSlop={8} accessibilityRole="button" accessibilityLabel="Sair da conta">
            <Ionicons name="log-out-outline" size={18} color={Colors.danger} />
          </Pressable>
        </View>
      </View>

      <View className="flex-1">{children}</View>
    </View>
  );
}
