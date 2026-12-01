import Ionicons from '@expo/vector-icons/Ionicons';
import * as Clipboard from 'expo-clipboard';
import { Image } from 'expo-image';
import { useEffect, useState } from 'react';
import { Modal, Pressable, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Text } from '@/components/text';
import { Button } from '@/components/button';
import { type PixCharge } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { formatBRL } from '@/lib/format';
import { useModalPresentation } from '@/lib/responsive';
import { useColors } from '@/lib/theme';

const POLL_INTERVAL_MS = 5000;

const dateTimeFormatter = new Intl.DateTimeFormat('pt-BR', {
  day: '2-digit',
  month: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
});

export function PixPaymentModal({
  visible,
  onClose,
  pix,
  expectedPlanKey,
}: {
  visible: boolean;
  onClose: () => void;
  pix: PixCharge | null;
  // Só usado em upgrade de plano anual no meio do ciclo: nesse caso a
  // assinatura já está "ativa" antes mesmo de pagar a diferença
  // proporcional, então "confirmado" precisa checar se o plano mudou pro
  // esperado, não o status da assinatura (que não muda nesse fluxo).
  expectedPlanKey?: string;
}) {
  const { state, refreshUser } = useAuth();
  const Colors = useColors();
  const modal = useModalPresentation();
  const [copied, setCopied] = useState(false);

  const confirmed =
    state.status === 'authenticated' &&
    (expectedPlanKey ? state.user.plan?.key === expectedPlanKey : state.user.subscriptionStatus === 'active');

  useEffect(() => {
    if (!visible || !pix || confirmed) return;
    const interval = setInterval(refreshUser, POLL_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [visible, pix, confirmed, refreshUser]);

  async function handleCopy() {
    if (!pix) return;
    await Clipboard.setStringAsync(pix.qrCode);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <View className={`flex-1 ${modal.overlayClassName} ${modal.overlayBgClassName}`}>
        <SafeAreaView edges={['bottom']} style={{ maxHeight: '90%', ...modal.panelWidthStyle }} className={`${modal.panelClassName} bg-lucrei-bg`}>
          <View
            className="flex-row items-center justify-between gap-3 border-b px-5 py-4"
            style={{ borderColor: `${Colors.text}14` }}>
            <Text className="flex-1 font-display text-lg font-bold text-lucrei-text">Pagar com Pix</Text>
            <Pressable
              onPress={onClose}
              hitSlop={8}
              className="h-9 w-9 items-center justify-center rounded-full border"
              style={{ borderColor: `${Colors.text}1F`, backgroundColor: `${Colors.surfaceAlt}99` }}>
              <Ionicons name="close" size={18} color={Colors.text} />
            </Pressable>
          </View>

          <ScrollView contentContainerClassName="items-center p-6">
            {confirmed ? (
              <View className="items-center py-6">
                <View
                  className="h-20 w-20 items-center justify-center rounded-full"
                  style={{ backgroundColor: `${Colors.success}24` }}>
                  <Ionicons name="checkmark" size={40} color={Colors.success} />
                </View>
                <Text className="mt-5 text-center font-display text-xl font-bold text-lucrei-text">
                  Pagamento confirmado!
                </Text>
                <Text className="mt-1.5 text-center text-sm leading-5 text-lucrei-textMuted">
                  {expectedPlanKey ? 'Seu upgrade já está ativo.' : 'Sua assinatura já está ativa.'}
                </Text>
                <Button
                  label="Fechar"
                  onPress={onClose}
                  fullWidth={false}
                  className="mt-6"
                  style={{ alignSelf: 'center', minWidth: 160 }}
                />
              </View>
            ) : pix ? (
              <>
                <Text className="text-center font-display text-[40px] font-bold leading-[48px] text-lucrei-text">
                  {formatBRL(pix.amount)}
                </Text>
                <View
                  className="mt-2 flex-row items-center gap-1.5 rounded-full px-3 py-1.5"
                  style={{ backgroundColor: `${Colors.surfaceAlt}99` }}>
                  <Ionicons name="time-outline" size={13} color={Colors.textMuted} />
                  <Text className="text-xs font-medium text-lucrei-textMuted">
                    Válido até {dateTimeFormatter.format(new Date(pix.expiresAt))}
                  </Text>
                </View>

                {/* Fundo branco fixo nos dois temas de propósito: QR code
                    precisa de fundo claro pra câmera do banco conseguir ler. */}
                <View
                  className="mt-6 rounded-3xl border bg-white p-4"
                  style={{ borderColor: `${Colors.gold}59` }}>
                  <Image
                    source={{ uri: `data:image/png;base64,${pix.qrCodeBase64}` }}
                    style={{ width: 220, height: 220 }}
                    contentFit="contain"
                  />
                </View>

                <Text className="mt-6 text-center text-sm leading-5 text-lucrei-textMuted">
                  Abra o app do seu banco, escaneie o QR code ou copie o código abaixo.
                </Text>

                {/* Prévia do próprio código "copia e cola" (o mesmo valor que
                    o botão copia) - só pra deixar claro o que está sendo
                    copiado; cortado em 2 linhas porque o código é longo. */}
                <View
                  className="mt-4 w-full rounded-2xl border px-4 py-3"
                  style={{ borderColor: `${Colors.text}1F`, backgroundColor: `${Colors.surfaceAlt}99` }}>
                  <Text className="text-xs leading-[18px] text-lucrei-textMuted" numberOfLines={2}>
                    {pix.qrCode}
                  </Text>
                </View>

                <Button
                  label={copied ? 'Código copiado!' : 'Copiar código Pix'}
                  icon={copied ? 'checkmark' : 'copy-outline'}
                  size="lg"
                  onPress={handleCopy}
                  className="mt-3"
                />

                <Text className="mt-5 text-center text-xs leading-[18px] text-lucrei-textMuted">
                  Assim que o pagamento cair, sua assinatura é ativada automaticamente - essa tela atualiza sozinha.
                </Text>
              </>
            ) : (
              <View className="items-center py-10">
                <Text className="text-sm text-lucrei-textMuted">Nenhuma cobrança Pix pendente no momento.</Text>
              </View>
            )}
          </ScrollView>
        </SafeAreaView>
      </View>
    </Modal>
  );
}
