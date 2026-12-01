import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { useEffect, useState } from 'react';
import { LinearGradient } from 'expo-linear-gradient';
import { BackHandler, Platform, Pressable, ScrollView, View } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Text } from '@/components/text';
import { AmbientBackground } from '@/components/ambient-background';
import { AuthBrandPanel } from '@/components/auth-brand-panel';
import { AppleSignInButton } from '@/components/apple-signin-button';
import { Button } from '@/components/button';
import { GlassCard } from '@/components/glass-card';
import { GoogleSignInButton } from '@/components/google-signin-button';
import { PasswordField } from '@/components/password-field';
import { Reveal } from '@/components/reveal';
import { Sparkline } from '@/components/sparkline';
import { TextField } from '@/components/text-field';
import { requestPasswordReset } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { authCapWidth, fullscreenOverlayStyle, useIsDesktopWeb, useModalPresentation } from '@/lib/responsive';
import { useAppTheme } from '@/lib/theme';

const LOGO_LIGHT = require('../../assets/images/lucrei-logo-light.png');
const LOGO_DARK = require('../../assets/images/lucrei-logo.png');

const LOGO_ASPECT = 449 / 153;

const TREND = [18, 32, 27, 41, 38, 55, 49, 68, 63, 82, 76, 93];

type LoginScreenProps = {
  onNavigateToSignup: () => void;
};

function ForgotPasswordModal({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const { colors: Colors } = useAppTheme();
  const modal = useModalPresentation();
  const [email, setEmail] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [sent, setSent] = useState(false);

  async function handleSend() {
    if (email.length === 0) return;
    setSubmitting(true);
    try {
      await requestPasswordReset(email);
    } catch {
      // Resposta genérica independente de erro, pra não revelar se o e-mail existe.
    }
    setSubmitting(false);
    setSent(true);
  }

  function handleClose() {
    setEmail('');
    setSent(false);
    onClose();
  }

  // Um <Modal> nativo é uma janela Android separada que não participa do
  // resize da Activity quando o teclado abre (é por isso que o
  // KeyboardAvoidingView não tinha efeito nenhum aqui dentro, mesmo com
  // behavior="height"). Em vez de lutar contra isso, renderiza como um
  // overlay normal dentro da própria árvore da tela - assim ele herda o
  // mesmo resize nativo que já funciona no formulário de login principal.
  useEffect(() => {
    if (!visible || Platform.OS !== 'android') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onClose();
      return true;
    });
    return () => sub.remove();
  }, [visible, onClose]);

  if (!visible) return null;

  return (
    <View
      style={fullscreenOverlayStyle}
      className={`${modal.overlayClassName} ${modal.overlayBgClassName}`}>
      <KeyboardAvoidingView behavior="padding">
        <SafeAreaView edges={['bottom']} style={modal.panelWidthStyle} className={`${modal.panelClassName} bg-lucrei-bg`}>
          <View
            className="flex-row items-center justify-between px-5 py-4"
            style={{ borderBottomWidth: 1, borderBottomColor: `${Colors.text}14` }}>
            <Text className="font-display text-lg font-bold text-lucrei-text">Esqueci minha senha</Text>
            <Pressable
              onPress={handleClose}
              hitSlop={8}
              className="h-9 w-9 items-center justify-center rounded-full"
              style={{ backgroundColor: `${Colors.surfaceAlt}CC`, borderWidth: 1, borderColor: `${Colors.text}1F` }}>
              <Ionicons name="close" size={18} color={Colors.textMuted} />
            </Pressable>
          </View>

          <View className="p-5">
            {sent ? (
              <View className="flex-row items-start gap-3">
                <View
                  className="h-10 w-10 items-center justify-center rounded-full"
                  style={{ backgroundColor: `${Colors.gold}1F` }}>
                  <Ionicons name="mail-outline" size={18} color={Colors.gold} />
                </View>
                <Text className="flex-1 text-sm leading-5 text-lucrei-textMuted">
                  Se esse e-mail estiver cadastrado, você vai receber um link pra criar uma nova senha em instantes.
                </Text>
              </View>
            ) : (
              <>
                <Text className="mb-4 text-sm leading-5 text-lucrei-textMuted">
                  Informe o e-mail da sua conta. Vamos te enviar um link pra criar uma nova senha.
                </Text>
                <TextField
                  label="E-mail"
                  placeholder="seu@email.com"
                  autoCapitalize="none"
                  autoComplete="off"
                  keyboardType="email-address"
                  value={email}
                  onChangeText={setEmail}
                />
                <Button
                  label="Enviar link"
                  variant="primary"
                  size="lg"
                  className="mt-1"
                  onPress={handleSend}
                  disabled={email.length === 0}
                  loading={submitting}
                />
              </>
            )}
          </View>
        </SafeAreaView>
      </KeyboardAvoidingView>
    </View>
  );
}

export function LoginScreen({ onNavigateToSignup }: LoginScreenProps) {
  const { login, loginWithGoogle, loginWithApple } = useAuth();
  const { scheme, colors: Colors } = useAppTheme();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [forgotPasswordVisible, setForgotPasswordVisible] = useState(false);
  const isDesktop = useIsDesktopWeb();
  const logoWidth = 156;
  const logoHeight = logoWidth / LOGO_ASPECT;

  const canSubmit = email.length > 0 && password.length > 0;

  async function handleSubmit() {
    if (!canSubmit) return;
    setError(null);
    setSubmitting(true);
    const result = await login(email, password, rememberMe);
    setSubmitting(false);
    if (!result.ok) {
      setError(result.message);
    }
  }

  async function handleGoogleIdToken(idToken: string) {
    setError(null);
    const result = await loginWithGoogle(idToken);
    if (!result.ok) setError(result.message);
  }

  async function handleAppleCredential(identityToken: string, fullName: string | undefined) {
    setError(null);
    const result = await loginWithApple(identityToken, fullName);
    if (!result.ok) setError(result.message);
  }

  const Container = isDesktop ? View : SafeAreaView;
  // KeyboardAvoidingView existe só pra sobra do teclado virtual não cobrir o
  // formulário no celular - no desktop web não tem teclado nenhum sobrepondo
  // nada, e esse componente estava travando a altura da tela num valor fixo
  // errado na build estática (reportado ao vivo: painel de marca cortado
  // bem antes do fim da janela, sobrando vazio preto embaixo).
  const KeyboardWrapper = isDesktop ? View : KeyboardAvoidingView;

  return (
    <Container className="flex-1 bg-lucrei-bg" style={isDesktop ? { backgroundColor: '#0A0A0B' } : undefined}>
      {/* Luz ambiente dourada atrás de tudo (no desktop o painel de marca
          cobre a metade esquerda com a composição dele; aqui sobra o clarão
          lateral atrás do formulário) - é o que o card de vidro desfoca. */}
      <AmbientBackground intensity={isDesktop ? 1.1 : 1.35} />
      <KeyboardWrapper {...(isDesktop ? {} : { behavior: 'padding' as const })} className="flex-1">
        <View className={isDesktop ? 'flex-1 flex-row' : 'flex-1'}>
          {isDesktop ? <AuthBrandPanel variant="login" /> : null}

          <ScrollView
            className={isDesktop ? 'flex-1' : undefined}
            contentContainerClassName="flex-grow justify-center px-6 py-10"
            contentContainerStyle={authCapWidth()}
            keyboardShouldPersistTaps="handled">
            {isDesktop ? null : (
              <Reveal>
                <View className="items-center">
                  <View style={{ width: logoWidth, height: logoHeight }}>
                    <Image
                      source={scheme === 'dark' ? LOGO_DARK : LOGO_LIGHT}
                      style={{ width: '100%', height: '100%' }}
                      contentFit="contain"
                    />
                  </View>
                  <View className="mt-3 items-center">
                    <Text className="font-display text-4xl font-extrabold text-lucrei-gold" style={{ letterSpacing: -1 }}>
                      +93%
                    </Text>
                    <Sparkline data={TREND} width={260} height={56} />
                  </View>
                </View>
              </Reveal>
            )}

            <Reveal delay={isDesktop ? 0 : 80} className={isDesktop ? undefined : 'mt-6'}>
            <GlassCard className={isDesktop ? 'p-7' : 'p-5'}>
            <TextField
              label="E-mail"
              placeholder="seu@email.com"
              autoCapitalize="none"
              autoComplete="off"
              keyboardType="email-address"
              value={email}
              onChangeText={setEmail}
            />
            <PasswordField
              label="Senha"
              placeholder="Sua senha"
              value={password}
              onChangeText={setPassword}
              autoComplete="off"
              onSubmitEditing={handleSubmit}
            />

            <View className="mb-2 flex-row items-center justify-between">
              <Pressable onPress={() => setRememberMe((v) => !v)} className="flex-row items-center gap-2" hitSlop={8}>
                <View
                  className="h-5 w-5 items-center justify-center rounded-md"
                  style={{
                    borderWidth: 1.5,
                    borderColor: rememberMe ? Colors.gold : `${Colors.text}3D`,
                    backgroundColor: rememberMe ? Colors.gold : 'transparent',
                  }}>
                  {rememberMe ? <Ionicons name="checkmark" size={14} color={Colors.onGold} /> : null}
                </View>
                <Text className="text-sm text-lucrei-textMuted">Lembrar de mim</Text>
              </Pressable>

              <Pressable onPress={() => setForgotPasswordVisible(true)} hitSlop={8}>
                <Text className="text-sm font-semibold text-lucrei-gold">Esqueci minha senha</Text>
              </Pressable>
            </View>

            {error ? (
              <View
                className="mb-3 mt-1 flex-row items-center gap-2 rounded-xl px-3 py-2.5"
                style={{ backgroundColor: `${Colors.danger}14`, borderWidth: 1, borderColor: `${Colors.danger}40` }}>
                <Ionicons name="alert-circle-outline" size={16} color={Colors.danger} />
                <Text className="flex-1 text-sm text-lucrei-danger">{error}</Text>
              </View>
            ) : null}

            <Button
              label="Entrar"
              variant="primary"
              size="lg"
              className="mt-3"
              onPress={handleSubmit}
              disabled={!canSubmit}
              loading={submitting}
            />
          </GlassCard>
          </Reveal>

          <Reveal delay={isDesktop ? 80 : 160}>
          <View className="mt-6 flex-row items-center gap-3">
            <LinearGradient
              colors={[`${Colors.text}00`, `${Colors.text}2E`]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 0 }}
              style={{ flex: 1, height: 1 }}
            />
            <Text className="text-xs font-semibold tracking-widest text-lucrei-textMuted">ou</Text>
            <LinearGradient
              colors={[`${Colors.text}2E`, `${Colors.text}00`]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 0 }}
              style={{ flex: 1, height: 1 }}
            />
          </View>

          <GoogleSignInButton onIdToken={handleGoogleIdToken} onError={setError} />
          <AppleSignInButton onCredential={handleAppleCredential} onError={setError} />

          <View className="mt-8 flex-row items-center justify-center gap-1.5">
            <Text className="text-base text-lucrei-textMuted">Ainda não tem conta?</Text>
            <Pressable onPress={onNavigateToSignup} hitSlop={8}>
              <Text className="text-base font-bold text-lucrei-gold">Criar conta</Text>
            </Pressable>
          </View>
          </Reveal>
          </ScrollView>
        </View>
      </KeyboardWrapper>

      <ForgotPasswordModal visible={forgotPasswordVisible} onClose={() => setForgotPasswordVisible(false)} />
    </Container>
  );
}
