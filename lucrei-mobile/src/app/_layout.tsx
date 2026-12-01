import { DarkTheme, DefaultTheme, ThemeProvider as NavigationThemeProvider } from 'expo-router';
import { vars } from 'nativewind';
import * as Notifications from 'expo-notifications';
import * as Sentry from '@sentry/react-native';
import * as SplashScreen from 'expo-splash-screen';
import * as SystemUI from 'expo-system-ui';
import { useFonts } from 'expo-font';
import { useEffect, useState } from 'react';
import { StatusBar } from 'expo-status-bar';
import { ActivityIndicator, Pressable, View } from 'react-native';
import { KeyboardProvider } from 'react-native-keyboard-controller';

import { Text } from '@/components/text';
import AppTabs from '@/components/app-tabs';
import { AlertHost } from '@/components/alert-host';
import { DesktopShell } from '@/components/desktop-shell';
import { LoginScreen } from '@/components/login-screen';
import { PhoneRequiredGate } from '@/components/phone-required-gate';
import { SignupScreen } from '@/components/signup-screen';
import { DarkColors, DarkCssVars, LightCssVars } from '@/constants/theme';
import { APP_FONTS } from '@/constants/typography';
import { savePushToken } from '@/lib/api';
import { AuthProvider, useAuth } from '@/lib/auth';
import { DataRefreshProvider, useDataRefresh } from '@/lib/data-refresh';
import { PeriodProvider } from '@/lib/period';
import { registerForPushNotifications, rememberRegisteredPushToken } from '@/lib/push-notifications';
import { SelectedShopProvider } from '@/lib/selected-shop';
import { TabBarVisibilityProvider } from '@/lib/tab-bar-visibility';
import { AppThemeProvider, ThemeContext, useAppTheme } from '@/lib/theme';

SplashScreen.preventAutoHideAsync();

// Sem DSN (ex: dev local sem .env configurado), o SDK fica desativado e não
// manda nada - só passa a reportar quando EXPO_PUBLIC_SENTRY_DSN existir.
Sentry.init({
  dsn: process.env.EXPO_PUBLIC_SENTRY_DSN,
  enabled: !!process.env.EXPO_PUBLIC_SENTRY_DSN,
  tracesSampleRate: 0.2,
});

type AuthScreen = 'login' | 'signup';

// Token salvo, mas o servidor não respondeu na abertura (ver estado
// 'offline' em auth.tsx) - antes isso caía direto na tela de login, e a
// pessoa achava que tinha sido deslogada só por estar sem internet.
function OfflineScreen() {
  const { retryRestore, logout } = useAuth();
  const { colors } = useAppTheme();
  const [retrying, setRetrying] = useState(false);

  async function handleRetry() {
    setRetrying(true);
    try {
      await retryRestore();
    } finally {
      setRetrying(false);
    }
  }

  return (
    <View className="flex-1 items-center justify-center gap-3 bg-lucrei-bg px-8">
      <Text className="text-center text-lg font-semibold text-lucrei-text">Sem conexão com o servidor</Text>
      <Text className="text-center text-sm text-lucrei-textMuted">
        Não conseguimos falar com o Lucrei agora. Confira sua internet e tente de novo - você continua conectado.
      </Text>
      <Pressable
        onPress={handleRetry}
        disabled={retrying}
        className="mt-2 rounded-xl bg-lucrei-surface px-4 py-2"
        style={{ opacity: retrying ? 0.6 : 1 }}>
        {retrying ? <ActivityIndicator size="small" color={colors.gold} /> : <Text className="text-sm text-lucrei-gold">Tentar de novo</Text>}
      </Pressable>
      <Pressable onPress={logout} disabled={retrying} hitSlop={8} className="mt-2">
        <Text className="text-xs text-lucrei-textMuted">Sair da conta</Text>
      </Pressable>
    </View>
  );
}

function RootNavigator() {
  const { state } = useAuth();
  const { scheme } = useAppTheme();
  const [screen, setScreen] = useState<AuthScreen>('login');
  const { triggerRefresh } = useDataRefresh();

  useEffect(() => {
    if (state.status !== 'loading') {
      SplashScreen.hideAsync();
    }
  }, [state.status]);

  useEffect(() => {
    if (state.status !== 'authenticated') return;
    const token = state.token;
    registerForPushNotifications().then((pushToken) => {
      if (!pushToken) return;
      // Guarda o token deste aparelho pro logout conseguir desvinculá-lo da
      // conta (ver logout em auth.tsx).
      rememberRegisteredPushToken(pushToken);
      savePushToken(token, pushToken).catch(() => {});
    });
  }, [state.status]);

  // Pedido concluído (ou qualquer outro push) chegando enquanto o app está
  // aberto - recarrega os dados sozinho em vez de deixar o usuário achando
  // que o app não pegou a notificação. Os dois listeners cobrem tanto o
  // banner aparecendo com o app em primeiro plano quanto o toque numa
  // notificação recebida com o app em segundo plano.
  useEffect(() => {
    if (state.status !== 'authenticated') return;
    const receivedSub = Notifications.addNotificationReceivedListener(() => triggerRefresh());
    const responseSub = Notifications.addNotificationResponseReceivedListener(() => triggerRefresh());
    return () => {
      receivedSub.remove();
      responseSub.remove();
    };
  }, [state.status, triggerRefresh]);

  if (state.status === 'loading') {
    return null;
  }

  if (state.status === 'authenticated') {
    return (
      <>
        <DesktopShell>
          <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
          <AppTabs />
        </DesktopShell>
        {/* Por cima de todas as telas logadas, mas antes do AlertHost (que
            continua aparecendo acima dele). Some sozinho fora da web/Android
            e pra conta que já tem WhatsApp. */}
        <PhoneRequiredGate />
      </>
    );
  }

  if (state.status === 'offline') {
    return (
      <>
        <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
        <OfflineScreen />
      </>
    );
  }

  // Login/cadastro são sempre no visual escuro da marca (painel + sparkline
  // dourada), de propósito - não seguem a preferência clara/escura da conta
  // (essa só existe depois de logado, em Configurações). Sem isso, quem
  // tinha escolhido "Claro" via a última sessão via o cartão do formulário
  // virar branco em cima do painel de marca, que fica escuro fixo - relatado
  // ao vivo como a tela de login "bugando". Duas camadas de override: os
  // vars CSS (classes bg-lucrei-*/text-lucrei-*) e o próprio ThemeContext
  // (cobre o que usa Colors.xxx direto, tipo a logo clara/escura e ícones).
  return (
    <View style={[{ flex: 1 }, vars(DarkCssVars)]}>
      {/* Status bar clara fixa, acompanhando o visual escuro fixo do login -
          seguir o tema salvo deixava ícones pretos em cima do fundo preto
          pra quem usa o tema "Claro". */}
      <StatusBar style="light" />
      <ThemeContext.Provider
        value={{ preference: 'dark', setPreference: () => {}, scheme: 'dark', colors: DarkColors }}>
        {screen === 'login' ? (
          <LoginScreen onNavigateToSignup={() => setScreen('signup')} />
        ) : (
          <SignupScreen onNavigateToLogin={() => setScreen('login')} />
        )}
      </ThemeContext.Provider>
    </View>
  );
}

function ThemedNavigation() {
  const { scheme, colors } = useAppTheme();

  useEffect(() => {
    // app.json fixa um "backgroundColor" escuro estático pra janela raiz do
    // Android - no modo claro isso aparecia como uma faixa preta em áreas
    // sem conteúdo (embaixo da tab bar, por exemplo). Aqui a gente sobrepõe
    // isso em tempo real com a cor certa do tema atual.
    SystemUI.setBackgroundColorAsync(colors.bg);
  }, [colors.bg]);

  const navigationTheme = {
    ...(scheme === 'dark' ? DarkTheme : DefaultTheme),
    colors: {
      ...(scheme === 'dark' ? DarkTheme.colors : DefaultTheme.colors),
      primary: colors.gold,
      background: colors.bg,
      card: colors.surface,
      text: colors.text,
      border: colors.border,
    },
  };

  return (
    <View style={[{ flex: 1 }, vars(scheme === 'dark' ? DarkCssVars : LightCssVars)]}>
      <NavigationThemeProvider value={navigationTheme}>
        <AuthProvider>
          <SelectedShopProvider>
            <PeriodProvider>
              <DataRefreshProvider>
                <TabBarVisibilityProvider>
                  <RootNavigator />
                  <AlertHost />
                </TabBarVisibilityProvider>
              </DataRefreshProvider>
            </PeriodProvider>
          </SelectedShopProvider>
        </AuthProvider>
      </NavigationThemeProvider>
    </View>
  );
}

function RootLayout() {
  // Fontes da marca (ver components/text.tsx). A splash continua na tela
  // enquanto carregam (preventAutoHideAsync lá em cima; quem esconde é o
  // RootNavigator, que só monta depois daqui) - evita o texto piscar da
  // fonte do sistema pra fonte certa. Se o carregamento falhar, segue com a
  // fonte do sistema em vez de travar o app numa tela vazia.
  const [fontsLoaded, fontError] = useFonts(APP_FONTS);
  if (!fontsLoaded && !fontError) return null;

  return (
    <KeyboardProvider>
      <AppThemeProvider>
        <ThemedNavigation />
      </AppThemeProvider>
    </KeyboardProvider>
  );
}

export default Sentry.wrap(RootLayout);
