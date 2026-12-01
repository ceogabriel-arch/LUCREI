import Ionicons from '@expo/vector-icons/Ionicons';
import type { ReactNode } from 'react';
import { Pressable, View } from 'react-native';

import { Text } from '@/components/text';
import { useColors } from '@/lib/theme';

// Cabeçalho padrão de tela: título grande na fonte de display, com um fio
// dourado embaixo, subtítulo opcional e um espaço à direita pra ações
// (seletor de loja, botão de filtro...). onBack mostra a seta de voltar.
export function PageHeader({
  title,
  subtitle,
  eyebrow,
  right,
  onBack,
}: {
  title: string;
  subtitle?: string;
  // Texto pequeno em dourado acima do título (ex: "Bom dia, João").
  eyebrow?: string;
  right?: ReactNode;
  onBack?: () => void;
}) {
  const Colors = useColors();
  return (
    <View>
      <View className="flex-row items-center justify-between gap-3">
        <View className="flex-1 flex-row items-center gap-2.5">
          {onBack ? (
            <Pressable
              onPress={onBack}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Voltar"
              className="h-9 w-9 items-center justify-center rounded-full border"
              style={{ borderColor: `${Colors.text}1F`, backgroundColor: `${Colors.surfaceAlt}99` }}>
              <Ionicons name="chevron-back" size={18} color={Colors.text} />
            </Pressable>
          ) : null}
          <View className="flex-1">
            {eyebrow ? (
              <Text className="mb-0.5 text-xs font-semibold uppercase tracking-widest text-lucrei-gold" numberOfLines={1}>
                {eyebrow}
              </Text>
            ) : null}
            <Text className="font-display text-[26px] font-bold leading-8 text-lucrei-text" numberOfLines={1}>
              {title}
            </Text>
          </View>
        </View>
        {right}
      </View>
      {subtitle ? <Text className="mt-2 text-sm leading-5 text-lucrei-textMuted">{subtitle}</Text> : null}
    </View>
  );
}

// Título de seção dentro de uma tela ("Resumo do período", "Suas lojas"...).
export function SectionTitle({ children, right }: { children: string; right?: ReactNode }) {
  return (
    <View className="flex-row items-center justify-between">
      <Text className="text-xs font-bold uppercase tracking-widest text-lucrei-textMuted">{children}</Text>
      {right}
    </View>
  );
}
