import Ionicons from '@expo/vector-icons/Ionicons';
import * as Sentry from '@sentry/react-native';
import { useState } from 'react';
// RNText direto de propósito (não '@/components/text'): ver comentário no botão.
import { ActivityIndicator, Pressable, Text as RNText } from 'react-native';

import { signInWithGoogle } from '@/lib/google-auth';
import { useAppTheme } from '@/lib/theme';

export function GoogleSignInButton({
  onIdToken,
  onError,
}: {
  onIdToken: (idToken: string) => void;
  onError: (message: string) => void;
}) {
  const { scheme } = useAppTheme();
  const [submitting, setSubmitting] = useState(false);

  async function handlePress() {
    setSubmitting(true);
    try {
      const idToken = await signInWithGoogle();
      if (idToken) onIdToken(idToken);
    } catch (err) {
      const code = typeof err === 'object' && err !== null && 'code' in err ? String(err.code) : undefined;
      Sentry.captureException(err, { tags: { flow: 'google_sign_in', google_error_code: code } });
      onError('Não foi possível entrar com o Google agora.');
    } finally {
      setSubmitting(false);
    }
  }

  // Mesmo visual do botão oficial da Apple logo abaixo (apple-signin-button:
  // AppleAuthenticationButton, branco no tema escuro / preto no claro, 52 de
  // altura, cantos 16) - reportado ao vivo que os dois lado a lado, um escuro
  // translúcido e outro branco de altura diferente, ficavam esquisitos. O da
  // Apple não pode mudar (a revisão exige o botão oficial deles), então é este
  // que copia o dele. Fonte do sistema (não a da marca) pelo mesmo motivo: o
  // texto do botão da Apple é sempre na fonte do sistema.
  const filled = scheme === 'dark' ? '#FFFFFF' : '#000000';
  const ink = scheme === 'dark' ? '#000000' : '#FFFFFF';

  return (
    <Pressable
      onPress={handlePress}
      disabled={submitting}
      accessibilityRole="button"
      accessibilityLabel="Continuar com Google"
      style={{
        marginTop: 20,
        height: 52,
        borderRadius: 16,
        backgroundColor: filled,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        opacity: submitting ? 0.6 : 1,
      }}>
      {submitting ? (
        <ActivityIndicator color={ink} />
      ) : (
        <>
          <Ionicons name="logo-google" size={18} color={ink} />
          <RNText style={{ color: ink, fontSize: 19, fontWeight: '500', letterSpacing: -0.2 }}>
            Continuar com Google
          </RNText>
        </>
      )}
    </Pressable>
  );
}
