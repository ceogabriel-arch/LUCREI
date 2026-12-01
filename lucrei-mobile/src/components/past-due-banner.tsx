import Ionicons from '@expo/vector-icons/Ionicons';
import { View } from 'react-native';

import { Text } from '@/components/text';
import { GlassCard } from '@/components/glass-card';
import { useSubscriptionAccess } from '@/lib/subscription-access';
import { useColors } from '@/lib/theme';

// Reaproveitado em Início/Pedidos/Produtos/Relatórios - mesmo aviso, mesmo
// lugar (logo abaixo do cabeçalho da tela) em todo canto que borra valor por
// pagamento em atraso.
export function PastDueBanner() {
  const Colors = useColors();
  const { isPastDue, blocked, graceDaysLeft } = useSubscriptionAccess();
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
    </GlassCard>
  );
}
