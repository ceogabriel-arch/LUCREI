import Ionicons from '@expo/vector-icons/Ionicons';
import { useState } from 'react';
import { Platform, Pressable, type TextStyle, View } from 'react-native';

import { Text, TextInput } from '@/components/text';
import { useColors } from '@/lib/theme';

// No nativo, overflow-hidden evita o input vazar pra fora do cantos
// arredondados. Na web, essa mesma propriedade some com o blur de fundo
// (BlurView) e cria uma borda clara indesejada — por isso só entra no nativo.
// (Cor da borda e do fundo vêm por style, no mesmo padrão do TextField.)
const containerClassName = Platform.select({
  web: 'flex-row items-center rounded-2xl border pl-4 pr-2',
  default: 'flex-row items-center overflow-hidden rounded-2xl border pl-4 pr-2',
});

type PasswordFieldProps = {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  autoComplete?: 'password' | 'password-new' | 'off';
  placeholder?: string;
  // Só usado no login/cadastro numa janela larga de desktop - o padding
  // padrão é pensado pra toque no celular, fica exagerado com mouse.
  compact?: boolean;
  // Login/cadastro passam handleSubmit aqui pra apertar Enter no campo de
  // senha (o último do formulário) enviar direto, sem precisar clicar no
  // botão - comportamento padrão que faltava em qualquer form da web.
  onSubmitEditing?: () => void;
};

export function PasswordField({
  label,
  value,
  onChangeText,
  autoComplete,
  placeholder,
  compact,
  onSubmitEditing,
}: PasswordFieldProps) {
  const Colors = useColors();
  const [visible, setVisible] = useState(false);
  // Só visual: borda dourada enquanto o campo está em foco.
  const [focused, setFocused] = useState(false);

  return (
    <View className="mb-4">
      <Text
        className={`mb-1.5 text-xs font-semibold uppercase tracking-wider ${focused ? 'text-lucrei-gold' : 'text-lucrei-textMuted'}`}>
        {label}
      </Text>
      <View
        className={containerClassName}
        style={{
          borderColor: focused ? `${Colors.gold}B3` : `${Colors.text}1F`,
          backgroundColor: focused ? `${Colors.surfaceAlt}CC` : `${Colors.surfaceAlt}99`,
        }}>
        <TextInput
          value={value}
          onChangeText={onChangeText}
          secureTextEntry={!visible}
          autoCapitalize="none"
          autoComplete={autoComplete}
          importantForAutofill="no"
          placeholder={placeholder}
          placeholderTextColor={`${Colors.textMuted}B3`}
          returnKeyType="go"
          onSubmitEditing={onSubmitEditing}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          className={`flex-1 border-0 bg-transparent text-lucrei-text ${compact ? 'py-2 text-sm' : 'py-3.5 text-base'}`}
          style={Platform.OS === 'web' ? ({ outlineStyle: 'none' } as unknown as TextStyle) : undefined}
        />
        <Pressable
          onPress={() => setVisible((v) => !v)}
          hitSlop={8}
          className={`items-center justify-center rounded-full ${compact ? 'h-7 w-7' : 'h-9 w-9'}`}>
          <Ionicons
            name={visible ? 'eye-off-outline' : 'eye-outline'}
            size={18}
            color={visible ? Colors.gold : Colors.textMuted}
          />
        </Pressable>
      </View>
    </View>
  );
}
