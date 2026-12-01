import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import { useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  Animated,
  Platform,
  Pressable,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

import { Text } from '@/components/text';
import { useColors } from '@/lib/theme';

type IconName = keyof typeof Ionicons.glyphMap;

export type ButtonVariant = 'primary' | 'secondary' | 'outline' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md' | 'lg';

type ButtonProps = {
  label: string;
  onPress?: () => void;
  // primary: ação principal da tela (dourado cheio) - uma por tela/modal.
  // secondary: ação neutra. outline: alternativa em dourado, sem peso de CTA.
  // ghost: link/ação terciária. danger: destrutiva (cancelar plano, excluir).
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  disabled?: boolean;
  // Só muda a aparência (opacidade), sem bloquear o toque - pra botão que
  // precisa continuar clicável mesmo "apagado".
  dimmed?: boolean;
  icon?: IconName;
  iconRight?: IconName;
  // true (padrão) ocupa a largura toda do pai; false abraça o conteúdo.
  fullWidth?: boolean;
  className?: string;
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
};

const SIZES: Record<ButtonSize, { height: number; radius: number; text: string; icon: number; px: number }> = {
  sm: { height: 38, radius: 12, text: 'text-sm', icon: 15, px: 14 },
  md: { height: 48, radius: 14, text: 'text-sm', icon: 17, px: 18 },
  lg: { height: 54, radius: 16, text: 'text-base', icon: 18, px: 22 },
};

// Botão padrão do app. O dourado cheio (primary) tem degradê, fio de luz em
// cima e um brilho dourado embaixo - é o único elemento "sólido e aceso" da
// tela de propósito, pra ação principal ser óbvia no meio dos cards de vidro.
export function Button({
  label,
  onPress,
  variant = 'primary',
  size = 'md',
  loading = false,
  disabled = false,
  dimmed = false,
  icon,
  iconRight,
  fullWidth = true,
  className = '',
  style,
  children,
}: ButtonProps) {
  const Colors = useColors();
  const [scale] = useState(() => new Animated.Value(1));
  const s = SIZES[size];
  const inactive = disabled || loading;

  function animateTo(value: number) {
    Animated.spring(scale, {
      toValue: value,
      useNativeDriver: Platform.OS !== 'web',
      speed: 40,
      bounciness: 0,
    }).start();
  }

  const ink =
    variant === 'primary'
      ? Colors.onGold
      : variant === 'danger'
        ? Colors.danger
        : variant === 'secondary'
          ? Colors.text
          : Colors.gold;

  const surface: ViewStyle =
    variant === 'primary'
      ? {
          borderWidth: 1,
          borderColor: `${Colors.goldBright}`,
          shadowColor: Colors.gold,
          shadowOpacity: inactive ? 0 : 0.35,
          shadowRadius: 14,
          shadowOffset: { width: 0, height: 6 },
          elevation: inactive ? 0 : 6,
        }
      : variant === 'secondary'
        ? { borderWidth: 1, borderColor: `${Colors.text}24`, backgroundColor: `${Colors.surfaceAlt}CC` }
        : variant === 'outline'
          ? { borderWidth: 1, borderColor: `${Colors.gold}80`, backgroundColor: `${Colors.gold}14` }
          : variant === 'danger'
            ? { borderWidth: 1, borderColor: `${Colors.danger}66`, backgroundColor: `${Colors.danger}14` }
            : {};

  return (
    // className/style (margens, largura) vão na View de fora - o NativeWind
    // não aplica className em Animated.View.
    <View className={className} style={[fullWidth ? { alignSelf: 'stretch' } : { alignSelf: 'flex-start' }, style]}>
    <Animated.View style={{ transform: [{ scale }], opacity: inactive || dimmed ? 0.55 : 1 }}>
      <Pressable
        onPress={onPress}
        disabled={inactive}
        onPressIn={() => animateTo(0.97)}
        onPressOut={() => animateTo(1)}
        accessibilityRole="button"
        accessibilityLabel={label}
        style={[
          {
            height: s.height,
            borderRadius: s.radius,
            paddingHorizontal: s.px,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 8,
          },
          surface,
        ]}>
        {variant === 'primary' && (
          <>
            <LinearGradient
              colors={[Colors.goldBright, Colors.gold, Colors.goldDeep]}
              locations={[0, 0.45, 1]}
              start={{ x: 0.2, y: 0 }}
              end={{ x: 0.8, y: 1 }}
              style={[StyleSheet.absoluteFill, { borderRadius: s.radius - 1 }]}
            />
            <LinearGradient
              colors={['#FFFFFF66', '#FFFFFF00']}
              start={{ x: 0, y: 0 }}
              end={{ x: 0, y: 1 }}
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                right: 0,
                height: s.height / 2,
                borderTopLeftRadius: s.radius - 1,
                borderTopRightRadius: s.radius - 1,
              }}
              pointerEvents="none"
            />
          </>
        )}
        {loading ? (
          <ActivityIndicator size="small" color={ink} />
        ) : (
          (children ?? (
            <>
              {icon ? <Ionicons name={icon} size={s.icon} color={ink} /> : null}
              <Text className={`${s.text} font-bold`} style={{ color: ink }} numberOfLines={1}>
                {label}
              </Text>
              {iconRight ? <Ionicons name={iconRight} size={s.icon} color={ink} /> : null}
            </>
          ))
        )}
      </Pressable>
    </Animated.View>
    </View>
  );
}
