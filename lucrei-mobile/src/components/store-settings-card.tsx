import Ionicons from '@expo/vector-icons/Ionicons';
import { useState } from 'react';
import { Pressable, View } from 'react-native';

import { GlassCard } from '@/components/glass-card';
import { ShopIfoodCommissionField } from '@/components/shop-ifood-commission-field';
import { ShopTaxRateField } from '@/components/shop-tax-rate-field';
import { Text } from '@/components/text';
import type { Shop } from '@/lib/api';
import { useColors } from '@/lib/theme';

// Pedido ao vivo: a % de imposto só existia em Configurações, mas quem está
// mexendo em custo de produto espera achar ela aqui do lado. Antes ficava
// sempre aberta em cima da lista (mais um campo antes do primeiro produto,
// confundia com o custo); agora é uma linha recolhida "Imposto e taxas da
// loja" que abre os MESMOS campos de Configurações (mesmo componente, mesma
// lógica de salvar).
export function StoreSettingsCard({ shop }: { shop: Shop }) {
  const Colors = useColors();
  const [open, setOpen] = useState(false);
  const isIfood = shop.provider === 'ifood';

  return (
    <GlassCard className="mt-3 px-4" borderRadius={16}>
      <Pressable
        onPress={() => setOpen((o) => !o)}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        className="min-h-[56px] flex-row items-center gap-3 py-3">
        <View
          className="h-9 w-9 items-center justify-center rounded-full"
          style={{ backgroundColor: `${Colors.text}0F` }}>
          <Ionicons name="options-outline" size={17} color={Colors.textMuted} />
        </View>
        <View className="flex-1">
          <Text className="text-sm font-semibold text-lucrei-text">
            {isIfood ? 'Imposto e comissão da iFood' : 'Imposto da loja'}
          </Text>
          <Text className="mt-0.5 text-xs text-lucrei-textMuted">
            {isIfood ? 'A iFood não informa a comissão no pedido' : 'Opcional · a % de imposto sobre suas vendas'}
          </Text>
        </View>
        <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={16} color={Colors.textMuted} />
      </Pressable>
      {/* Escondido com display none (não desmontado) - fechar o card não
          pode apagar uma % digitada e ainda não salva. */}
      <View className="pb-4" style={open ? undefined : { display: 'none' }}>
        <ShopTaxRateField shop={shop} />
        {isIfood && <ShopIfoodCommissionField shop={shop} />}
      </View>
    </GlassCard>
  );
}
