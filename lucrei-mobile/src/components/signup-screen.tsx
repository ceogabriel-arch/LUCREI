import { useState } from 'react';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Linking, Pressable, ScrollView, View } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Text } from '@/components/text';
import { AmbientBackground } from '@/components/ambient-background';
import { AuthBrandPanel } from '@/components/auth-brand-panel';
import { Button } from '@/components/button';
import { GlassCard } from '@/components/glass-card';
import { PasswordField } from '@/components/password-field';
import { Reveal } from '@/components/reveal';
import { TextField } from '@/components/text-field';
import { API_URL } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { maskPhoneInput, normalizePhone, PHONE_INVALID_MESSAGE, PHONE_PLACEHOLDER, PHONE_REQUIRED } from '@/lib/phone';
import { authCapWidth, useIsDesktopWeb } from '@/lib/responsive';
import { useColors } from '@/lib/theme';

type SignupScreenProps = {
  onNavigateToLogin: () => void;
};

export function SignupScreen({ onNavigateToLogin }: SignupScreenProps) {
  const { signup } = useAuth();
  const Colors = useColors();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  // Obrigatório na web/Android; no iOS aparece como opcional (ver
  // PHONE_REQUIRED - a Apple recusa app que exige telefone pra criar conta).
  const [phone, setPhone] = useState('');
  const [phoneTouched, setPhoneTouched] = useState(false);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isDesktop = useIsDesktopWeb();
  const passwordsMatch = password.length > 0 && password === confirmPassword;
  const normalizedPhone = normalizePhone(phone);
  // Opcional (iOS): vazio pode, mas se a pessoa digitou tem que ser válido -
  // senão o backend recusaria o cadastro inteiro por causa de um campo opcional.
  const phoneOk = normalizedPhone !== null || (!PHONE_REQUIRED && phone.length === 0);
  const canSubmit = name.length > 0 && email.length > 0 && phoneOk && passwordsMatch;

  async function handleSubmit() {
    if (!canSubmit) return;
    setError(null);
    setSubmitting(true);
    const result = await signup(name, email, password, normalizedPhone ?? undefined);
    setSubmitting(false);
    if (!result.ok) {
      setError(result.message);
    }
  }

  const Container = isDesktop ? View : SafeAreaView;
  const KeyboardWrapper = isDesktop ? View : KeyboardAvoidingView;

  return (
    <Container className="flex-1 bg-lucrei-bg" style={isDesktop ? { backgroundColor: '#0A0A0B' } : undefined}>
      {/* Mesma luz ambiente do login (ver login-screen.tsx). */}
      <AmbientBackground intensity={isDesktop ? 1.1 : 1.35} />
      <KeyboardWrapper {...(isDesktop ? {} : { behavior: 'padding' as const })} className="flex-1">
        <View className={isDesktop ? 'flex-1 flex-row' : 'flex-1'}>
          {isDesktop ? <AuthBrandPanel variant="signup" /> : null}

          <ScrollView
            className={isDesktop ? 'flex-1' : undefined}
            contentContainerClassName="flex-grow justify-center px-6 py-10"
            contentContainerStyle={authCapWidth()}
            keyboardShouldPersistTaps="handled">
          <Reveal>
          <View className="items-center">
            <Text className="font-display text-3xl font-bold text-lucrei-text" style={{ letterSpacing: -0.5 }}>
              Criar conta
            </Text>
            <Text className="mt-1.5 text-sm text-lucrei-textMuted">Leva menos de um minuto</Text>
          </View>
          </Reveal>

          <Reveal delay={80} className="mt-6">
          <GlassCard className={isDesktop ? 'p-7' : 'p-5'}>
            <TextField label="Nome" placeholder="Seu nome" value={name} onChangeText={setName} />
            <TextField
              label="E-mail"
              placeholder="seu@email.com"
              autoCapitalize="none"
              autoComplete="off"
              keyboardType="email-address"
              value={email}
              onChangeText={setEmail}
            />
            <TextField
              label={PHONE_REQUIRED ? 'Telefone' : 'Telefone (opcional)'}
              placeholder={PHONE_PLACEHOLDER}
              keyboardType="phone-pad"
              autoComplete="tel"
              textContentType="telephoneNumber"
              value={phone}
              onChangeText={(text) => setPhone(maskPhoneInput(text))}
              onBlur={() => setPhoneTouched(true)}
            />
            {phoneTouched && !phoneOk ? (
              <Text className="-mt-2 mb-4 text-xs text-lucrei-danger">
                {phone.length > 0 ? PHONE_INVALID_MESSAGE : 'Informe seu telefone.'}
              </Text>
            ) : null}
            <PasswordField
              label="Senha"
              placeholder="Crie uma senha"
              value={password}
              onChangeText={setPassword}
              autoComplete="password-new"
            />
            <PasswordField
              label="Confirmar senha"
              placeholder="Repita a senha"
              value={confirmPassword}
              onChangeText={setConfirmPassword}
              autoComplete="password-new"
              onSubmitEditing={handleSubmit}
            />
            {confirmPassword.length > 0 && !passwordsMatch ? (
              <Text className="-mt-2 mb-4 text-xs text-lucrei-danger">As senhas não coincidem.</Text>
            ) : null}

            {error ? (
              <View
                className="mb-3 flex-row items-center gap-2 rounded-xl px-3 py-2.5"
                style={{ backgroundColor: `${Colors.danger}14`, borderWidth: 1, borderColor: `${Colors.danger}40` }}>
                <Ionicons name="alert-circle-outline" size={16} color={Colors.danger} />
                <Text className="flex-1 text-sm text-lucrei-danger">{error}</Text>
              </View>
            ) : null}

            <Text className="mb-4 text-xs leading-5 text-lucrei-textMuted">
              Ao criar sua conta, você concorda com nossos{' '}
              <Text className="font-semibold text-lucrei-gold" onPress={() => Linking.openURL(`${API_URL}/termos`)}>
                Termos de Uso
              </Text>{' '}
              e nossa{' '}
              <Text className="font-semibold text-lucrei-gold" onPress={() => Linking.openURL(`${API_URL}/privacidade`)}>
                Política de Privacidade
              </Text>
              .
            </Text>

            <Button
              label="Criar conta"
              variant="primary"
              size="lg"
              className="mt-1"
              onPress={handleSubmit}
              disabled={!canSubmit}
              loading={submitting}
            />
          </GlassCard>
          </Reveal>

          <Reveal delay={160}>
          <View className="mt-8 flex-row items-center justify-center gap-1.5">
            <Text className="text-base text-lucrei-textMuted">Já tem conta?</Text>
            <Pressable onPress={onNavigateToLogin} hitSlop={8}>
              <Text className="text-base font-bold text-lucrei-gold">Entrar</Text>
            </Pressable>
          </View>
          </Reveal>
          </ScrollView>
        </View>
      </KeyboardWrapper>
    </Container>
  );
}
