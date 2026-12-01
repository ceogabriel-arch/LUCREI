import { StyleSheet, View } from 'react-native';
import Svg, { Defs, RadialGradient, Rect, Stop } from 'react-native-svg';

import { useAppTheme } from '@/lib/theme';

// Luz ambiente dourada atrás de toda tela: um clarão forte no canto de cima
// à esquerda e um mais fraco à direita, sumindo no preto. É o que dá
// profundidade pro app e o que os cards de vidro (BlurView) desfocam - blur
// em cima de cor chapada não aparece.
//
// intensity: 1 = padrão das telas; a Início usa mais forte (hero).
export function AmbientBackground({ intensity = 1 }: { intensity?: number }) {
  const { scheme, colors: Colors } = useAppTheme();
  // No tema claro o mesmo dourado em cima de branco vira uma mancha amarela -
  // bem mais sutil ali.
  const k = (scheme === 'dark' ? 1 : 0.45) * intensity;

  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Svg width="100%" height="100%" preserveAspectRatio="none">
        <Defs>
          <RadialGradient id="lucreiGlowTop" cx="12%" cy="0%" r="75%">
            <Stop offset="0" stopColor={Colors.gold} stopOpacity={0.2 * k} />
            <Stop offset="0.45" stopColor={Colors.goldDim} stopOpacity={0.07 * k} />
            <Stop offset="1" stopColor={Colors.goldDim} stopOpacity={0} />
          </RadialGradient>
          <RadialGradient id="lucreiGlowSide" cx="100%" cy="42%" r="55%">
            <Stop offset="0" stopColor={Colors.gold} stopOpacity={0.09 * k} />
            <Stop offset="1" stopColor={Colors.gold} stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Rect x="0" y="0" width="100%" height="100%" fill="url(#lucreiGlowTop)" />
        <Rect x="0" y="0" width="100%" height="100%" fill="url(#lucreiGlowSide)" />
      </Svg>
    </View>
  );
}
