import { useState } from 'react';
import { Platform, View, type TextStyle } from 'react-native';

import { TextInput, Text } from '@/components/text';
import { sanitizeCostTyping } from '@/lib/cost-input';
import { useColors } from '@/lib/theme';

export type CostFieldStatus = 'idle' | 'missing' | 'dirty' | 'invalid' | 'saved';

// Sem o contorno de foco padrão do navegador - o campo já tem a própria
// borda em volta (que fica dourada no foco), e o contorno retangular por
// dentro dela ficava torto.
const webNoOutline: TextStyle | undefined =
  Platform.OS === 'web' ? ({ outlineStyle: 'none' } as unknown as TextStyle) : undefined;

// Campo de dinheiro com "R$" fixo na frente e teclado numérico - aceita
// "12,50" ou "12.50" (ver parseCostInput). A borda conta o estado: dourada =
// falta custo / alterado e não salvo, vermelha = valor inválido.
export function CostField({
  value,
  onChangeText,
  status,
  editable = true,
  width = 116,
  accessibilityLabel,
}: {
  value: string;
  onChangeText: (text: string) => void;
  status: CostFieldStatus;
  editable?: boolean;
  width?: number;
  accessibilityLabel?: string;
}) {
  const Colors = useColors();
  const [focused, setFocused] = useState(false);

  const borderColor =
    status === 'invalid'
      ? Colors.danger
      : focused || status === 'dirty'
        ? Colors.gold
        : status === 'missing'
          ? `${Colors.gold}80`
          : `${Colors.text}1F`;
  const backgroundColor = status === 'missing' ? `${Colors.gold}14` : `${Colors.surfaceAlt}99`;

  return (
    <View
      className="flex-row items-center rounded-xl border pl-2.5 pr-2"
      style={{ width, height: 44, borderColor, backgroundColor }}>
      <Text className="text-sm font-semibold text-lucrei-textMuted">R$</Text>
      <TextInput
        value={value}
        onChangeText={(text) => onChangeText(sanitizeCostTyping(text))}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        editable={editable}
        placeholder="0,00"
        placeholderTextColor={Colors.textMuted}
        keyboardType="decimal-pad"
        selectTextOnFocus
        accessibilityLabel={accessibilityLabel}
        className="ml-1 flex-1 text-right text-base font-bold text-lucrei-text"
        style={[{ minWidth: 0, paddingVertical: 0 }, webNoOutline]}
      />
    </View>
  );
}
