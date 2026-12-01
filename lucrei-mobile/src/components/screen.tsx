import type { PropsWithChildren } from 'react';
import { View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AmbientBackground } from '@/components/ambient-background';

export function Screen({
  children,
  // Luz ambiente mais forte no topo (hero) - usada na Início. As outras
  // telas também têm a luz ambiente, só que mais discreta (antes era só a
  // Início; as outras ficavam em preto chapado e os cards de vidro não
  // tinham o que desfocar - "não ficou com aspecto de vidro").
  headerGradient = false,
}: PropsWithChildren<{ headerGradient?: boolean }>) {
  return (
    <SafeAreaView className="flex-1 bg-lucrei-bg">
      {/* Atrás do conteúdo, sangrando até a borda do SafeAreaView (não leva
          o padding px-5/pt-6 de baixo, senão ficaria preso dentro da margem
          em vez de "atrás" dela). */}
      <AmbientBackground intensity={headerGradient ? 1.5 : 1} />
      {/* Sem o teto de largura aqui de propósito (ver webCapWidth) - isso
          encolhia o ScrollView de cada tela pra uma coluna estreita
          centralizada, e a margem preta dos dois lados ficava sem NADA
          rolável embaixo do mouse (reportado ao vivo: "scroll não funciona"
          sobre essas colunas vazias). O teto de largura agora é aplicado no
          contentContainerStyle do ScrollView de cada tela (ver cada uma) -
          a área que rola continua a largura inteira, só o conteúdo visível
          fica centralizado dentro dela. */}
      <View className="flex-1 px-5 pt-6">
        {children}
      </View>
    </SafeAreaView>
  );
}
