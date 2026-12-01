import { useEffect, useState, type PropsWithChildren } from 'react';
import { Animated, Easing, Platform, View, type StyleProp, type ViewStyle } from 'react-native';

// Entrada suave (sobe alguns pixels + aparece) pra blocos de uma tela.
// Encadeie com delay crescente (0, 60, 120...) pra tela "montar" em cascata.
//
// CUIDADO: a transformação cria um contexto de empilhamento próprio. Não
// envolva com isso um bloco cujos filhos precisam aparecer POR CIMA de
// irmãos de fora (ex: a dica "?" do StatTile, que escapa do card via
// overflow/zIndex) - ela passaria a ficar presa atrás do próximo bloco.
export function Reveal({
  children,
  delay = 0,
  offset = 14,
  style,
  className,
}: PropsWithChildren<{ delay?: number; offset?: number; style?: StyleProp<ViewStyle>; className?: string }>) {
  const [progress] = useState(() => new Animated.Value(0));

  useEffect(() => {
    Animated.timing(progress, {
      toValue: 1,
      duration: 460,
      delay,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: Platform.OS !== 'web',
    }).start();
  }, [progress, delay]);

  // className/style vão na View de fora (margem, largura, flex-1) - o
  // NativeWind não aplica className em Animated.View. Os filhos ficam
  // empilhados em coluna dentro da view animada; se precisar de flex-row,
  // coloque uma View própria como filho.
  return (
    <View className={className} style={style}>
      <Animated.View
        style={{
          opacity: progress,
          transform: [{ translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [offset, 0] }) }],
        }}>
        {children}
      </Animated.View>
    </View>
  );
}
