import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useState } from 'react';
import { Platform, View } from 'react-native';

import { Button } from '@/components/button';
import { GlassCard } from '@/components/glass-card';
import { Text } from '@/components/text';
import { getCheckoutUrl } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useSubscriptionAccess } from '@/lib/subscription-access';
import { useColors } from '@/lib/theme';

const dueDateFormatter = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit' });

// Reaproveitado em Início/Pedidos/Produtos/Relatórios - mesmo aviso, mesmo
// lugar (logo abaixo do cabeçalho da tela) em todo canto que borra valor por
// pagamento em atraso. Também mostra o aviso ANTES disso: mês pago vencido
// sem renovação, com 2 dias pra pagar (ver paid-period-expiry.ts no backend).
export function PastDueBanner() {
  const Colors = useColors();
  const { isPastDue, blocked, graceDaysLeft, paymentDueAt } = useSubscriptionAccess();

  if (!isPastDue && paymentDueAt) return <PaymentDueNotice dueAt={paymentDueAt} />;
  if (!isPastDue) return null;

  return (
    <GlassCard className="mt-4 p-4" borderRadius={16} style={{ borderColor: `${Colors.danger}66` }}>
      <View className="flex-row items-start gap-3">
        <View
          className="h-9 w-9 items-center justify-center rounded-full"
          style={{ backgroundColor: `${Colors.danger}1F` }}>
          <Ionicons name="alert-circle-outline" size={18} color={Colors.danger} />
        </View>
        <View className="flex-1">
          <Text className="text-[11px] font-bold uppercase tracking-widest text-lucrei-textMuted">
            Pagamento pendente
          </Text>
          <Text className="mt-1 text-xs font-medium leading-4" style={{ color: Colors.danger }}>
            {blocked
              ? 'Prazo de carência esgotado — a sincronização parou até você regularizar o pagamento.'
              : `Valores ocultos até regularizar. Você tem ${graceDaysLeft} ${graceDaysLeft === 1 ? 'dia' : 'dias'} de carência antes da sincronização travar.`}
          </Text>
        </View>
      </View>
      <PayButton />
    </GlassCard>
  );
}

function PaymentDueNotice({ dueAt }: { dueAt: Date }) {
  const Colors = useColors();
  // Date.now() fixado na montagem (useState) - chamar direto no render é
  // impuro pro React Compiler; o aviso não precisa contar em tempo real.
  const [now] = useState(() => Date.now());
  const msLeft = dueAt.getTime() - now;
  const daysLeft = Math.max(0, Math.ceil(msLeft / (24 * 60 * 60 * 1000)));
  const when = daysLeft <= 0 ? 'hoje' : daysLeft === 1 ? 'amanhã' : `em ${daysLeft} dias`;

  return (
    <GlassCard className="mt-4 p-4" borderRadius={16} style={{ borderColor: `${Colors.gold}80` }}>
      <View className="flex-row items-start gap-3">
        <View
          className="h-9 w-9 items-center justify-center rounded-full"
          style={{ backgroundColor: `${Colors.gold}26` }}>
          <Ionicons name="time-outline" size={18} color={Colors.gold} />
        </View>
        <View className="flex-1">
          <Text className="text-[11px] font-bold uppercase tracking-widest text-lucrei-gold">
            Seu plano expira {when}
          </Text>
          <Text className="mt-1 text-sm leading-5 text-lucrei-text">
            Não identificamos o pagamento da sua mensalidade. Por favor, efetue o pagamento até{' '}
            <Text className="font-bold">{dueDateFormatter.format(dueAt)}</Text> para continuar usando o Lucrei
            sem interrupção.
          </Text>
          <Text className="mt-1 text-xs leading-4 text-lucrei-textMuted">
            Depois desse prazo, os valores ficam ocultos e você tem 7 dias de carência antes da sincronização parar.
          </Text>
        </View>
      </View>
      <PayButton />
    </GlassCard>
  );
}

// Abre o link de pagamento da HyperCash (o mesmo de "Ver fatura" em Planos)
// - ou a tela de planos, se não houver link. No iOS não mostra botão
// nenhum: mandar pagar fora da App Store viola a guideline 3.1.1 (mesma
// regra de handleViewInvoice em planos.tsx).
function PayButton() {
  const router = useRouter();
  const { state } = useAuth();
  const [opening, setOpening] = useState(false);
  if (Platform.OS === 'ios') return null;

  async function handlePay() {
    if (state.status !== 'authenticated') return;
    setOpening(true);
    try {
      const { checkoutUrl } = await getCheckoutUrl(state.token);
      if (checkoutUrl) {
        await WebBrowser.openBrowserAsync(checkoutUrl);
      } else {
        router.push('/planos');
      }
    } catch {
      router.push('/planos');
    } finally {
      setOpening(false);
    }
  }

  return (
    <Button label="Pagar agora" icon="card-outline" size="sm" loading={opening} onPress={handlePay} className="mt-3" />
  );
}
