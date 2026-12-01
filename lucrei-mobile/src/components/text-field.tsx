import { useState } from 'react';
import { Platform, type TextInputProps, type TextStyle, View } from 'react-native';

import { Text, TextInput } from '@/components/text';
import { useColors } from '@/lib/theme';

type TextFieldProps = TextInputProps & {
  label: string;
  // Só usado no login/cadastro numa janela larga de desktop - o padding
  // padrão é pensado pra toque no celular, fica exagerado com mouse.
  compact?: boolean;
};

const webOutlineStyle: TextStyle | undefined =
  Platform.OS === 'web' ? ({ outlineStyle: 'none' } as unknown as TextStyle) : undefined;

export function TextField({ label, style, compact, onFocus, onBlur, ...inputProps }: TextFieldProps) {
  const Colors = useColors();
  // Só visual: borda dourada enquanto o campo está em foco (o contorno
  // padrão do navegador é desligado em webOutlineStyle, então sem isso não
  // dava pra ver qual campo está ativo).
  const [focused, setFocused] = useState(false);
  return (
    <View className="mb-4">
      <Text
        className={`mb-1.5 text-xs font-semibold uppercase tracking-wider ${focused ? 'text-lucrei-gold' : 'text-lucrei-textMuted'}`}>
        {label}
      </Text>
      <TextInput
        placeholderTextColor={`${Colors.textMuted}B3`}
        className={`rounded-2xl border px-4 text-lucrei-text ${compact ? 'py-2 text-sm' : 'py-3.5 text-base'}`}
        style={[
          webOutlineStyle,
          {
            borderColor: focused ? `${Colors.gold}B3` : `${Colors.text}1F`,
            backgroundColor: focused ? `${Colors.surfaceAlt}CC` : `${Colors.surfaceAlt}99`,
          },
          style,
        ]}
        importantForAutofill="no"
        onFocus={(e) => {
          setFocused(true);
          onFocus?.(e);
        }}
        onBlur={(e) => {
          setFocused(false);
          onBlur?.(e);
        }}
        {...inputProps}
      />
    </View>
  );
}
