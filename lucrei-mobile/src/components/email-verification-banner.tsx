import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';

import { Button } from '@/components/button';
import { GlassCard } from '@/components/glass-card';
import { Text } from '@/components/text';
import { ApiError, resendEmailVerification } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useColors } from '@/lib/theme';

const RESEND_COOLDOWN_S = 60;

// Fechado pelo "X": some até o app ser aberto de novo (de propósito sem
// gravar no aparelho - é só um lembrete, volta na próxima abertura enquanto
// o e-mail não for confirmado). Por conta, pra não esconder o aviso de
// outra conta logada depois no mesmo aparelho.
const dismissedForUser = new Set<string>();

// "Confirme seu e-mail" pra conta criada por senha que ainda não clicou no
// link (ver modules/email-verification no backend). Não bloqueia nada -
// confirmar protege a conta contra alguém que tenha se cadastrado com o
// e-mail dela antes. emailVerified ausente (backend antigo) = sem aviso.
export function EmailVerificationBanner() {
  const Colors = useColors();
  const { state, refreshUser } = useAuth();
  const user = state.status === 'authenticated' ? state.user : null;
  const token = state.status === 'authenticated' ? state.token : null;
  const [dismissed, setDismissed] = useState(() => (user ? dismissedForUser.has(user.id) : false));
  const [sending, setSending] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; message: string } | null>(null);
  const [cooldown, setCooldown] = useState(0);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown((s) => s - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  if (!user || !token || user.emailVerified !== false || dismissed) return null;

  function handleDismiss() {
    if (user) dismissedForUser.add(user.id);
    setDismissed(true);
  }

  async function handleResend() {
    if (!token) return;
    setSending(true);
    setFeedback(null);
    try {
      const result = await resendEmailVerification(token);
      if (result.alreadyVerified) {
        // Já confirmado (ex: clicou no link em outro aparelho) - atualiza a
        // conta e o aviso some sozinho.
        await refreshUser();
        return;
      }
      setFeedback({ ok: true, message: 'Enviamos um novo link. Confira também a caixa de spam.' });
      setCooldown(RESEND_COOLDOWN_S);
    } catch (err) {
      setFeedback({ ok: false, message: err instanceof ApiError ? err.message : 'Não foi possível reenviar agora.' });
    } finally {
      setSending(false);
    }
  }

  return (
    <GlassCard className="mt-4 p-4" borderRadius={16} style={{ borderColor: `${Colors.gold}80` }}>
      <View className="flex-row items-start gap-3">
        <View
          className="h-9 w-9 items-center justify-center rounded-full"
          style={{ backgroundColor: `${Colors.gold}26` }}>
          <Ionicons name="mail-unread-outline" size={18} color={Colors.gold} />
        </View>
        <View className="flex-1">
          <Text className="text-[11px] font-bold uppercase tracking-widest text-lucrei-gold">Confirme seu e-mail</Text>
          <Text className="mt-1 text-sm leading-5 text-lucrei-text">
            Enviamos um link para <Text className="font-bold">{user.email}</Text>.
          </Text>
          {feedback && (
            <Text
              className="mt-1 text-xs leading-4"
              style={{ color: feedback.ok ? Colors.success : Colors.danger }}>
              {feedback.message}
            </Text>
          )}
        </View>
        <Pressable
          onPress={handleDismiss}
          hitSlop={12}
          accessibilityRole="button"
          accessibilityLabel="Fechar aviso"
          className="h-7 w-7 items-center justify-center rounded-full"
          style={{ backgroundColor: `${Colors.text}0F` }}>
          <Ionicons name="close" size={14} color={Colors.textMuted} />
        </Pressable>
      </View>
      <Button
        label={cooldown > 0 ? `Reenviar em ${cooldown}s` : 'Reenviar'}
        variant="outline"
        size="sm"
        icon="refresh-outline"
        fullWidth={false}
        loading={sending}
        disabled={cooldown > 0}
        onPress={handleResend}
        className="mt-3 self-start"
      />
    </GlassCard>
  );
}
