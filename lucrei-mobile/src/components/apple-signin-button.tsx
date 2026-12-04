import Ionicons from '@expo/vector-icons/Ionicons';
import * as AppleAuthentication from 'expo-apple-authentication';
import * as Sentry from '@sentry/react-native';
import { useEffect, useState } from 'react';
// RNText direto (não '@/components/text'): o botão da web imita a fonte do
// botão do Google, não a da marca - ver comentário no botão.
import { ActivityIndicator, Platform, Pressable, Text as RNText } from 'react-native';

import { signInWithAppleWeb } from '@/lib/apple-web-auth';
import { useAppTheme } from '@/lib/theme';

// No app nativo iOS usa a API nativa da Apple (expo-apple-authentication);
// na web usa o SDK "Sign in with Apple JS" (apple-web-auth.ts). Não existe
// no Android (a Apple não oferece esse login lá). Exigido pela própria Apple
// pra aprovar o app iOS na revisão, já que o Lucrei oferece login social de
// terceiro (Google).
export function AppleSignInButton({
  onCredential,
  onError,
}: {
  onCredential: (identityToken: string, fullName: string | undefined) => void;
  onError: (message: string) => void;
}) {
  const { scheme } = useAppTheme();
  const [submitting, setSubmitting] = useState(false);
  const [available, setAvailable] = useState(Platform.OS === 'web');

  useEffect(() => {
    if (Platform.OS !== 'ios') return;
    AppleAuthentication.isAvailableAsync().then(setAvailable);
  }, []);

  if (Platform.OS === 'android' || !available) return null;

  async function handlePressWeb() {
    setSubmitting(true);
    try {
      const credential = await signInWithAppleWeb();
      if (!credential) return;
      onCredential(credential.identityToken, credential.fullName);
    } catch (err) {
      Sentry.captureException(err, { tags: { flow: 'apple_sign_in_web' } });
      onError('Não foi possível entrar com a Apple agora.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handlePressNative() {
    setSubmitting(true);
    try {
      const credential = await AppleAuthentication.signInAsync({
        requestedScopes: [
          AppleAuthentication.AppleAuthenticationScope.FULL_NAME,
          AppleAuthentication.AppleAuthenticationScope.EMAIL,
        ],
      });
      if (!credential.identityToken) {
        onError('Não foi possível entrar com a Apple agora.');
        return;
      }
      // Só vem preenchido na 1ª autorização dessa conta - a Apple nunca
      // reenvia de novo depois (ver backend, /auth/apple).
      const fullName = credential.fullName
        ? [credential.fullName.givenName, credential.fullName.familyName].filter(Boolean).join(' ').trim() || undefined
        : undefined;
      onCredential(credential.identityToken, fullName);
    } catch (err) {
      // Cancelar o diálogo não é erro de verdade - só volta sem mostrar nada.
      const code = typeof err === 'object' && err !== null && 'code' in err ? String(err.code) : undefined;
      if (code === 'ERR_REQUEST_CANCELED') return;
      Sentry.captureException(err, { tags: { flow: 'apple_sign_in', apple_error_code: code } });
      onError('Não foi possível entrar com a Apple agora.');
    } finally {
      setSubmitting(false);
    }
  }

  // No iOS usa o botão nativo da própria Apple (AppleAuthenticationButton) -
  // Guideline 4 exige o botão oficial deles (cor/formato/texto
  // padronizados), um Pressable customizado com ícone genérico foi
  // rejeitado na revisão por não ser "claramente identificável como botão
  // da Apple". Continua custom só na web, onde esse botão nativo não existe
  // e essa exigência de design não se aplica (ali é o SDK "Sign in with
  // Apple JS", com seu próprio guia de estilo separado).
  if (Platform.OS === 'ios') {
    return (
      <AppleAuthentication.AppleAuthenticationButton
        buttonType={AppleAuthentication.AppleAuthenticationButtonType.CONTINUE}
        buttonStyle={
          scheme === 'dark'
            ? AppleAuthentication.AppleAuthenticationButtonStyle.WHITE
            : AppleAuthentication.AppleAuthenticationButtonStyle.BLACK
        }
        cornerRadius={16}
        style={{ marginTop: 12, height: 52, opacity: submitting ? 0.6 : 1 }}
        onPress={handlePressNative}
      />
    );
  }

  // Web: cópia do botão do Google logo acima (iframe do próprio Google, ver
  // google-signin-button.web.tsx - tema "outline", 40 de altura, cantos 4,
  // borda cinza clara, fonte do Google). Aquele não dá pra estilizar por fora,
  // então é este que imita ele - reportado ao vivo que um branco e outro
  // escuro arredondado, com larguras diferentes, ficavam esquisitos juntos.
  // Largura: a mesma regra do Google (toda a largura disponível, até 400).
  return (
    <Pressable
      onPress={handlePressWeb}
      disabled={submitting}
      accessibilityRole="button"
      accessibilityLabel="Continuar com a Apple"
      style={{
        marginTop: 10,
        alignSelf: 'center',
        width: '100%',
        maxWidth: 400,
        height: 40,
        borderRadius: 4,
        borderWidth: 1,
        borderColor: '#DADCE0',
        backgroundColor: '#FFFFFF',
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        opacity: submitting ? 0.6 : 1,
      }}>
      {submitting ? (
        <ActivityIndicator color="#3C4043" />
      ) : (
        <>
          <Ionicons name="logo-apple" size={18} color="#000000" />
          <RNText
            style={{
              color: '#3C4043',
              fontSize: 14,
              fontWeight: '500',
              letterSpacing: 0.25,
              fontFamily: '"Google Sans", Roboto, Arial, sans-serif',
            }}>
            Continuar com a Apple
          </RNText>
        </>
      )}
    </Pressable>
  );
}
