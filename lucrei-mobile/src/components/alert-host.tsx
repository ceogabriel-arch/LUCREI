import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, useLayoutEffect, useState } from 'react';
import { Animated, Easing, Modal, Platform, Pressable, View } from 'react-native';

import { Button } from '@/components/button';
import { Text } from '@/components/text';
import { registerAlertHandler, type AlertButton, type AlertState } from '@/lib/alert';
import { useColors } from '@/lib/theme';

// Montado uma vez em _layout.tsx - showAlert() em qualquer lugar do app
// dispara esse modal via registerAlertHandler, em vez de cada tela precisar
// renderizar o próprio popup de confirmação/erro.
export function AlertHost() {
  const Colors = useColors();
  const [state, setState] = useState<AlertState | null>(null);
  // Só visual: o painel "assenta" (cresce de 94% + aparece) cada vez que um
  // alerta abre. Não participa de nenhuma decisão - fechar continua imediato.
  const [appear] = useState(() => new Animated.Value(0));

  useEffect(() => {
    registerAlertHandler(setState);
    return () => registerAlertHandler(null);
  }, []);

  // Layout effect: zera antes de pintar, senão um segundo alerta piscaria
  // um quadro já no tamanho final antes de animar.
  useLayoutEffect(() => {
    if (!state) return;
    appear.setValue(0);
    Animated.timing(appear, {
      toValue: 1,
      duration: 220,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: Platform.OS !== 'web',
    }).start();
  }, [state, appear]);

  function handlePress(button: AlertButton) {
    setState(null);
    button.onPress?.();
  }

  function handleDismiss() {
    if (!state) return;
    const fallback = state.buttons.find((b) => b.style === 'cancel') ?? state.buttons[state.buttons.length - 1];
    handlePress(fallback);
  }

  return (
    <Modal visible={state != null} transparent animationType="fade" onRequestClose={handleDismiss}>
      <Pressable
        className="flex-1 items-center justify-center bg-black/75 px-6"
        onPress={handleDismiss}>
        {state && (
          // className não funciona em Animated.View - largura/limite vão em style.
          <Animated.View
            style={{
              width: '100%',
              maxWidth: 400,
              opacity: appear,
              transform: [{ scale: appear.interpolate({ inputRange: [0, 1], outputRange: [0.94, 1] }) }],
            }}>
            <Pressable
              onPress={(e) => e.stopPropagation()}
              className="overflow-hidden border p-6"
              style={{
                borderRadius: 24,
                backgroundColor: Colors.surface,
                borderColor: `${Colors.text}1F`,
                shadowColor: '#000',
                shadowOpacity: 0.45,
                shadowRadius: 30,
                shadowOffset: { width: 0, height: 16 },
                elevation: 16,
              }}>
              {/* Luz dourada bem leve no canto de cima + fio de luz na borda,
                  mesmo acabamento dos cards de vidro. */}
              <LinearGradient
                colors={[`${Colors.gold}1A`, `${Colors.gold}00`]}
                start={{ x: 0, y: 0 }}
                end={{ x: 0.7, y: 0.7 }}
                style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 120 }}
                pointerEvents="none"
              />
              <LinearGradient
                colors={[`${Colors.goldBright}00`, `${Colors.goldBright}99`, `${Colors.goldBright}00`]}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 0 }}
                style={{ position: 'absolute', top: 0, left: 24, right: 24, height: 1 }}
                pointerEvents="none"
              />

              <Text className="font-display text-lg font-bold leading-6 text-lucrei-text">{state.title}</Text>
              {state.message && (
                <Text className="mt-2 text-sm leading-5 text-lucrei-textMuted">{state.message}</Text>
              )}

              <View className="mt-6 flex-row flex-wrap justify-end gap-2">
                {state.buttons.map((button, i) => {
                  const isDestructive = button.style === 'destructive';
                  const isCancel = button.style === 'cancel';
                  return (
                    <Button
                      key={`${button.text}-${i}`}
                      label={button.text}
                      onPress={() => handlePress(button)}
                      variant={isDestructive ? 'danger' : isCancel ? 'secondary' : 'primary'}
                      size="md"
                      fullWidth={false}
                    />
                  );
                })}
              </View>
            </Pressable>
          </Animated.View>
        )}
      </Pressable>
    </Modal>
  );
}
