import Ionicons from '@expo/vector-icons/Ionicons';
import { BlurView } from 'expo-blur';
import { useState } from 'react';
import { Animated, StyleSheet, View } from 'react-native';

import { Text } from '@/components/text';
import { useAppTheme } from '@/lib/theme';

export type Toast = { title: string; message: string; tone: 'success' | 'error' };

export function useToast() {
  const [toast, setToast] = useState<Toast | null>(null);
  const [opacity] = useState(() => new Animated.Value(0));

  function show(next: Toast) {
    setToast(next);
    Animated.sequence([
      Animated.timing(opacity, { toValue: 1, duration: 200, useNativeDriver: true }),
      Animated.delay(3000),
      Animated.timing(opacity, { toValue: 0, duration: 200, useNativeDriver: true }),
    ]).start(() => setToast(null));
  }

  return { toast, opacity, show };
}

// Pílula de vidro compacta: ícone num círculo tingido (verde = deu certo,
// vermelho = erro - dourado não é cor de status), título e mensagem ao lado.
export function ToastBanner({ toast, opacity }: { toast: Toast | null; opacity: Animated.Value }) {
  const { scheme, colors: Colors } = useAppTheme();
  if (!toast) return null;
  const tint = toast.tone === 'success' ? Colors.success : Colors.danger;
  return (
    <Animated.View
      pointerEvents="none"
      style={{
        opacity,
        // Desce alguns pixels junto com o fade - usa o mesmo valor animado,
        // então o tempo/sequência do toast continua exatamente o mesmo.
        transform: [{ translateY: opacity.interpolate({ inputRange: [0, 1], outputRange: [-8, 0] }) }],
        position: 'absolute',
        top: 8,
        left: 0,
        right: 0,
        zIndex: 50,
      }}>
      <View className="items-center px-5">
        <View
          className="w-full max-w-[520px] flex-row items-center gap-3 overflow-hidden border py-3 pl-3 pr-4"
          style={{
            borderRadius: 22,
            borderColor: `${tint}66`,
            shadowColor: '#000',
            shadowOpacity: 0.28,
            shadowRadius: 18,
            shadowOffset: { width: 0, height: 8 },
            elevation: 8,
          }}>
          <BlurView intensity={40} tint={scheme} style={StyleSheet.absoluteFill} />
          <View style={[StyleSheet.absoluteFill, { backgroundColor: `${Colors.surface}E6` }]} />
          <View
            className="h-9 w-9 items-center justify-center rounded-full"
            style={{ backgroundColor: `${tint}24` }}>
            <Ionicons name={toast.tone === 'success' ? 'checkmark' : 'alert'} size={18} color={tint} />
          </View>
          <View className="flex-1">
            <Text className="text-sm font-bold text-lucrei-text">{toast.title}</Text>
            <Text className="mt-0.5 text-xs leading-4 text-lucrei-textMuted">{toast.message}</Text>
          </View>
        </View>
      </View>
    </Animated.View>
  );
}
