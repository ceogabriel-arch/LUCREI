import Ionicons from '@expo/vector-icons/Ionicons';
import * as Sentry from '@sentry/react-native';
import { useState } from 'react';
import { ActivityIndicator, Pressable } from 'react-native';

import { Text } from '@/components/text';
import { signInWithGoogle } from '@/lib/google-auth';
import { useColors } from '@/lib/theme';

export function GoogleSignInButton({
  onIdToken,
  onError,
}: {
  onIdToken: (idToken: string) => void;
  onError: (message: string) => void;
}) {
  const Colors = useColors();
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

  return (
    <Pressable
      onPress={handlePress}
      disabled={submitting}
      className="mt-5 flex-row items-center justify-center gap-2.5 rounded-2xl border py-4"
      // backgroundColor explícito (não só a classe bg-lucrei-surface) - na
      // web esse Pressable renderiza como <button>, e o navegador às vezes
      // aplica o fundo padrão do sistema por cima da cor do tema (relatado
      // ao vivo: botão aparecia branco mesmo com o resto da tela escuro).
      style={{
        opacity: submitting ? 0.6 : 1,
        backgroundColor: `${Colors.surfaceAlt}CC`,
        borderColor: `${Colors.text}24`,
      }}>
      {submitting ? (
        <ActivityIndicator color={Colors.text} />
      ) : (
        <>
          <Ionicons name="logo-google" size={18} color={Colors.text} />
          <Text className="text-base font-semibold text-lucrei-text">Continuar com Google</Text>
        </>
      )}
    </Pressable>
  );
}
