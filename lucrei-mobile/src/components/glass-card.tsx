import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import type { PropsWithChildren } from 'react';
import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { useAppTheme } from '@/lib/theme';

// Cartão "vidro fosco" (blur de verdade + reflexo diagonal + borda clara) -
// visual aprovado ao vivo na Início (anel de lucro, Resumo do período) e
// agora espalhado pros cards de dados do resto do app. Só pra SUPERFÍCIE de
// card (resumo, lista, métrica) - botão/CTA continua sólido de propósito,
// senão perde a noção do que é clicável (tudo "flutuando" igual). onPress
// opcional cobre o caso de card que também é clicável (ex: Conquistas abre
// um modal) sem precisar duplicar o visual inteiro com um Pressable à parte.
//
// tone="gold": card de destaque (o número mais importante da tela, o plano
// recomendado...) - mesma estrutura, com borda e brilho dourados. Um por
// tela no máximo, senão deixa de ser destaque.
export function GlassCard({
  children,
  style,
  className = '',
  borderRadius = 24,
  intensity = 35,
  tone = 'neutral',
  onPress,
}: PropsWithChildren<{
  style?: StyleProp<ViewStyle>;
  className?: string;
  // 24 = rounded-3xl (cards grandes); passa 16 pra um card tipo StatTile.
  borderRadius?: number;
  intensity?: number;
  tone?: 'neutral' | 'gold';
  onPress?: () => void;
}>) {
  const { scheme, colors: Colors } = useAppTheme();
  const Container = onPress ? Pressable : View;
  const isGold = tone === 'gold';

  return (
    <Container
      onPress={onPress}
      className={`overflow-hidden border ${className}`}
      style={[{ borderRadius, borderColor: isGold ? `${Colors.gold}59` : `${Colors.text}1F` }, style]}>
      <BlurView intensity={intensity} tint={scheme} style={StyleSheet.absoluteFill} />
      <LinearGradient
        colors={
          isGold
            ? [`${Colors.gold}2E`, `${Colors.surface}73`, `${Colors.surface}66`]
            : [`${Colors.surfaceAlt}73`, `${Colors.surface}66`]
        }
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={StyleSheet.absoluteFill}
      />
      {/* Reflexo diagonal - o que faz ler como vidro, não só card desfocado. */}
      <LinearGradient
        colors={scheme === 'dark' ? ['#FFFFFF1F', '#FFFFFF00'] : ['#FFFFFF99', '#FFFFFF00']}
        start={{ x: 0, y: 0 }}
        end={{ x: 0.6, y: 0.8 }}
        style={StyleSheet.absoluteFill}
        pointerEvents="none"
      />
      {/* Fio de luz na borda de cima, como a quina de uma placa de vidro. */}
      <LinearGradient
        colors={
          isGold
            ? [`${Colors.goldBright}00`, `${Colors.goldBright}B3`, `${Colors.goldBright}00`]
            : ['#FFFFFF00', scheme === 'dark' ? '#FFFFFF47' : '#FFFFFFE6', '#FFFFFF00']
        }
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
        style={{ position: 'absolute', top: 0, left: borderRadius, right: borderRadius, height: 1 }}
        pointerEvents="none"
      />
      {children}
    </Container>
  );
}
