import Ionicons from '@expo/vector-icons/Ionicons';
import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import { Tabs } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Text } from '@/components/text';
import { useIsDesktopWeb, webCapWidth } from '@/lib/responsive';
import { useTabBarVisibility } from '@/lib/tab-bar-visibility';
import { useAppTheme } from '@/lib/theme';

type IconName = keyof typeof Ionicons.glyphMap;

type TabRoute = { key: string; name: string };
type TabBarProps = {
  state: { index: number; routes: TabRoute[] };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  navigation: any;
};

const TAB_META: Record<string, { active: IconName; inactive: IconName; label: string }> = {
  index: { active: 'home', inactive: 'home-outline', label: 'Início' },
  pedidos: { active: 'receipt', inactive: 'receipt-outline', label: 'Pedidos' },
  produtos: { active: 'cube', inactive: 'cube-outline', label: 'Produtos' },
  relatorios: { active: 'bar-chart', inactive: 'bar-chart-outline', label: 'Relatórios' },
  etiquetas: { active: 'print', inactive: 'print-outline', label: 'Etiquetas' },
  // Rótulo curto aqui pra caber as 7 abas na barra de baixo do celular.
  precificador: { active: 'pricetag', inactive: 'pricetag-outline', label: 'Preço' },
  configuracoes: { active: 'settings', inactive: 'settings-outline', label: 'Config.' },
};

function CustomTabBar({ state, navigation }: TabBarProps) {
  const insets = useSafeAreaInsets();
  const { scheme, colors: Colors } = useAppTheme();
  const isDesktop = useIsDesktopWeb();
  const { hidden } = useTabBarVisibility();
  // Etiquetas não funciona bem em tela de celular (nem no app nativo, nem
  // no navegador do celular - reportado ao vivo que também não funciona ali,
  // apesar do <input type="file"> do DOM existir) - só aparece no menu
  // lateral de desktop (ver NAV_ITEMS em desktop-shell.tsx), nunca nessa
  // barra de baixo, que só é usada em tela estreita.
  const visibleRoutes = state.routes.filter((route) => TAB_META[route.name] && route.name !== 'etiquetas');

  // Numa janela larga de desktop, a navegação já é o menu lateral do
  // DesktopShell - a barra de baixo some pra não duplicar.
  if (isDesktop) return null;

  // Modal em tela cheia aberto (ver useHideTabBarWhile) - some com a barra
  // pra não ficar por cima do modal (bug reportado ao vivo, print em
  // anexo).
  if (hidden) return null;

  return (
    <View style={{ paddingBottom: insets.bottom || 12, paddingHorizontal: 14, paddingTop: 4, ...webCapWidth() }}>
      {/* Sombra numa View de fora e o vidro (blur) recortado numa de dentro:
          overflow-hidden na mesma View da sombra corta a própria sombra no
          iOS. */}
      <View
        style={{
          borderRadius: 28,
          shadowColor: '#000',
          shadowOpacity: 0.4,
          shadowRadius: 18,
          shadowOffset: { width: 0, height: 10 },
          elevation: 12,
        }}>
      <View
        className="flex-row items-center overflow-hidden rounded-[28px] border"
        style={{
          paddingVertical: 6,
          paddingHorizontal: 6,
          borderColor: `${Colors.text}1F`,
          // Fallback sólido por baixo do blur: no Android o BlurView é só uma
          // camada translúcida, e sem isso a lista rolando por trás deixava
          // os rótulos ilegíveis.
          backgroundColor: `${Colors.surface}E6`,
        }}>
        <BlurView intensity={40} tint={scheme} style={StyleSheet.absoluteFill} />
        <LinearGradient
          colors={['#FFFFFF00', scheme === 'dark' ? '#FFFFFF40' : '#FFFFFFE6', '#FFFFFF00']}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 0 }}
          style={{ position: 'absolute', top: 0, left: 28, right: 28, height: 1 }}
          pointerEvents="none"
        />
        {visibleRoutes.map((route) => {
          const isFocused = state.routes[state.index]?.key === route.key;
          const meta = TAB_META[route.name];

          return (
            <Pressable
              key={route.key}
              onPress={() => {
                const event = navigation.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
                if (!isFocused && !event.defaultPrevented) navigation.navigate(route.name);
              }}
              accessibilityRole="tab"
              accessibilityLabel={meta.label}
              accessibilityState={{ selected: isFocused }}
              className="flex-1 items-center justify-center gap-1 py-1.5">
              {/* Aba ativa: pílula dourada cheia atrás do ícone (tinta escura
                  em cima) + rótulo dourado. As outras ficam só no contorno. */}
              <View
                className="items-center justify-center"
                style={{
                  width: 46,
                  height: 30,
                  borderRadius: 15,
                  ...(isFocused
                    ? {
                        shadowColor: Colors.gold,
                        shadowOpacity: 0.45,
                        shadowRadius: 10,
                        shadowOffset: { width: 0, height: 3 },
                      }
                    : null),
                }}>
                {isFocused ? (
                  <LinearGradient
                    colors={[Colors.goldBright, Colors.gold, Colors.goldDeep]}
                    start={{ x: 0.2, y: 0 }}
                    end={{ x: 0.8, y: 1 }}
                    style={[StyleSheet.absoluteFill, { borderRadius: 15 }]}
                  />
                ) : null}
                <Ionicons
                  name={isFocused ? meta.active : meta.inactive}
                  size={19}
                  color={isFocused ? Colors.onGold : Colors.textMuted}
                />
              </View>
              <Text
                numberOfLines={1}
                style={{ fontSize: 10, fontWeight: isFocused ? '700' : '500', color: isFocused ? Colors.gold : Colors.textMuted }}>
                {meta.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
      </View>
    </View>
  );
}

export default function AppTabs() {
  return (
    <Tabs tabBar={(props) => <CustomTabBar {...props} />} screenOptions={{ headerShown: false }}>
      <Tabs.Screen name="index" options={{ title: 'Início' }} />
      <Tabs.Screen name="pedidos" options={{ title: 'Pedidos' }} />
      <Tabs.Screen name="produtos" options={{ title: 'Produtos' }} />
      <Tabs.Screen name="relatorios" options={{ title: 'Relatórios' }} />
      <Tabs.Screen name="etiquetas" options={{ title: 'Etiquetas' }} />
      <Tabs.Screen name="precificador" options={{ title: 'Precificador' }} />
      <Tabs.Screen name="configuracoes" options={{ title: 'Config.' }} />
      <Tabs.Screen name="shopee-connected" options={{ href: null }} />
      <Tabs.Screen name="planos" options={{ href: null }} />
      <Tabs.Screen name="admin" options={{ href: null }} />
    </Tabs>
  );
}
