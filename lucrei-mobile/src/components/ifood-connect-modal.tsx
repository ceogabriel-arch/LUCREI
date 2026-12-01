import Ionicons from '@expo/vector-icons/Ionicons';
import * as Clipboard from 'expo-clipboard';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Linking, Modal, Pressable, ScrollView, View } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Text } from '@/components/text';
import { Button } from '@/components/button';
import { TextField } from '@/components/text-field';
import { ApiError } from '@/lib/api';
import { finishIfoodLink, startIfoodLink, type IfoodLink } from '@/lib/ifood';
import { useModalPresentation } from '@/lib/responsive';
import { useColors } from '@/lib/theme';

// Vínculo da iFood em 2 passos (não tem login por redirecionamento como
// Shopee/ML): mostra o código de vínculo pro lojista digitar no Portal do
// Parceiro, depois recebe o código de autorização que o portal devolve.
// Montado só enquanto aberto (ver index.tsx) - cada abertura gera um código
// novo, já que o anterior vence em 10 minutos.
export function IfoodConnectModal({
  token,
  onClose,
  onConnected,
}: {
  token: string;
  onClose: () => void;
  onConnected: (shopName: string) => void;
}) {
  const Colors = useColors();
  const modal = useModalPresentation();
  const [link, setLink] = useState<IfoodLink | null>(null);
  const [loadingLink, setLoadingLink] = useState(true);
  const [authorizationCode, setAuthorizationCode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (copiedTimer.current) clearTimeout(copiedTimer.current);
  }, []);

  const fetchLink = useCallback(
    () =>
      startIfoodLink(token)
        .then((data) => {
          setLink(data);
          setError(null);
        })
        .catch((err) => {
          setLink(null);
          setError(err instanceof ApiError ? err.message : 'Não foi possível gerar o código.');
        })
        .finally(() => setLoadingLink(false)),
    [token]
  );

  useEffect(() => {
    fetchLink();
  }, [fetchLink]);

  function generateLink() {
    setLoadingLink(true);
    setAuthorizationCode('');
    fetchLink();
  }

  async function handleCopy() {
    if (!link) return;
    // Pode rejeitar no web sem HTTPS/permissão - o código continua visível
    // na tela pra digitar à mão, então só não mostra o "copiado".
    try {
      await Clipboard.setStringAsync(link.userCode);
    } catch {
      return;
    }
    setCopied(true);
    if (copiedTimer.current) clearTimeout(copiedTimer.current);
    copiedTimer.current = setTimeout(() => setCopied(false), 2000);
  }

  async function handleConnect() {
    if (!link || !authorizationCode.trim()) return;
    setSubmitting(true);
    setError(null);
    try {
      const result = await finishIfoodLink(token, link.linkToken, authorizationCode);
      onConnected(result.shopName);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Não foi possível conectar.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal visible animationType="slide" transparent onRequestClose={onClose}>
      <View className={`flex-1 ${modal.overlayClassName} ${modal.overlayBgClassName}`}>
        {/* Mesmo padrão de configuracoes.tsx: no celular o painel é um
            bottom-sheet e o teclado cobria o campo do código e o "Conectar". */}
        <KeyboardAvoidingView
          behavior="padding"
          style={modal.isDesktop ? { ...modal.panelWidthStyle, height: '100%', justifyContent: 'center' } : modal.panelWidthStyle}>
        <SafeAreaView edges={['bottom']} style={{ maxHeight: '90%', ...modal.panelWidthStyle }} className={`${modal.panelClassName} bg-lucrei-bg`}>
          <View
            className="flex-row items-center justify-between gap-3 border-b px-5 py-4"
            style={{ borderColor: `${Colors.text}14` }}>
            <Text className="flex-1 font-display text-lg font-bold text-lucrei-text">Conectar loja iFood</Text>
            <Pressable
              onPress={onClose}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Fechar"
              className="h-9 w-9 items-center justify-center rounded-full border"
              style={{ borderColor: `${Colors.text}1F`, backgroundColor: `${Colors.surfaceAlt}99` }}>
              <Ionicons name="close" size={18} color={Colors.text} />
            </Pressable>
          </View>

          <ScrollView style={{ flexShrink: 1 }} contentContainerClassName="p-6" keyboardShouldPersistTaps="handled">
            <Text className="text-[15px] font-bold leading-5 text-lucrei-text">1. Digite este código no Portal do Parceiro</Text>
            <Text className="mt-1.5 text-sm leading-5 text-lucrei-textMuted">
              No Portal do Parceiro iFood, vá em Integrações e toque em &quot;Ativar integração por código&quot;.
            </Text>

            {loadingLink ? (
              <View className="items-center py-6">
                <ActivityIndicator color={Colors.gold} />
              </View>
            ) : link ? (
              <>
                <Pressable
                  onPress={handleCopy}
                  accessibilityRole="button"
                  accessibilityLabel={`Código de vínculo ${link.userCode}. Toque para copiar`}
                  className="mt-4 flex-row items-center justify-center gap-3 rounded-2xl border py-5"
                  style={{ borderColor: `${Colors.gold}59`, backgroundColor: `${Colors.gold}14` }}>
                  <Text className="font-display text-[28px] font-bold leading-9 tracking-widest text-lucrei-text">
                    {link.userCode}
                  </Text>
                  <Ionicons name={copied ? 'checkmark' : 'copy-outline'} size={20} color={copied ? Colors.success : Colors.gold} />
                </Pressable>
                <Text className="mt-2.5 text-center text-xs text-lucrei-textMuted">
                  Vale {Math.round(link.expiresIn / 60)} minutos.{' '}
                  <Text onPress={generateLink} className="text-xs font-semibold text-lucrei-gold">
                    Gerar outro
                  </Text>
                </Text>

                {/* outline (não o dourado cheio): a ação principal deste modal
                    é o "Conectar" lá embaixo - um dourado cheio só por modal. */}
                <Button
                  label="Abrir Portal do Parceiro"
                  icon="open-outline"
                  variant="outline"
                  onPress={() => Linking.openURL(link.verificationUrl)}
                  className="mt-4"
                />

                <View className="mt-6 border-t pt-6" style={{ borderColor: `${Colors.text}14` }}>
                  <Text className="text-[15px] font-bold leading-5 text-lucrei-text">2. Cole o código de autorização</Text>
                </View>
                <Text className="mb-3 mt-1.5 text-sm leading-5 text-lucrei-textMuted">
                  Depois de autorizar, o portal mostra um código de autorização. Ele vale 5 minutos.
                </Text>
                <TextField
                  label="Código de autorização"
                  value={authorizationCode}
                  onChangeText={setAuthorizationCode}
                  placeholder="XXXX-XXXX"
                  autoCapitalize="characters"
                  autoCorrect={false}
                  returnKeyType="go"
                  onSubmitEditing={handleConnect}
                />

                <Button
                  label="Conectar"
                  size="lg"
                  onPress={handleConnect}
                  disabled={submitting || !authorizationCode.trim()}
                  loading={submitting}
                />
              </>
            ) : (
              // Sem esse botão, falha ao gerar o código deixava só a mensagem
              // de erro, sem saída além de fechar e abrir de novo.
              <Button
                label="Tentar novamente"
                icon="refresh"
                variant="secondary"
                onPress={generateLink}
                className="mt-4"
              />
            )}

            {error ? <Text className="mt-4 text-center text-sm text-lucrei-danger">{error}</Text> : null}
          </ScrollView>
        </SafeAreaView>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  );
}
