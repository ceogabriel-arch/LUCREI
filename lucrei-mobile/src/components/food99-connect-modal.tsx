import Ionicons from '@expo/vector-icons/Ionicons';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Linking, Modal, Pressable, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Text } from '@/components/text';
import { Button } from '@/components/button';
import { GlassCard } from '@/components/glass-card';
import { TextField } from '@/components/text-field';
import { ApiError, connectFood99Shop, discoverFood99Shops, getFood99AuthorizeUrl } from '@/lib/api';
import { useModalPresentation } from '@/lib/responsive';
import { useColors } from '@/lib/theme';

type DiscoveredShop = { shopId: string; shopName: string; phoneHint: string | null };

// Vínculo da 99Food em 2 passos, nenhum deles por redirecionamento de volta
// pro app (a 99Food não suporta isso, diferente de Shopee/ML): o lojista
// abre o site deles, autoriza a loja, e volta sozinho pro Lucrei - aqui ele
// escolhe a loja que acabou de autorizar pelo nome (mesma orientação que a
// própria 99Food dá pro fluxo de vínculo self-service).
export function Food99ConnectModal({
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
  const [authorizeUrl, setAuthorizeUrl] = useState<string | null>(null);
  const [loadingUrl, setLoadingUrl] = useState(true);
  const [step, setStep] = useState<'authorize' | 'pick' | 'confirm'>('authorize');
  const [shops, setShops] = useState<DiscoveredShop[] | null>(null);
  const [loadingShops, setLoadingShops] = useState(false);
  const [selectedShop, setSelectedShop] = useState<DiscoveredShop | null>(null);
  const [phone, setPhone] = useState('');
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getFood99AuthorizeUrl(token)
      .then((data) => setAuthorizeUrl(data.url))
      .catch((err) => setError(err instanceof ApiError ? err.message : 'Não foi possível gerar o link de autorização.'))
      .finally(() => setLoadingUrl(false));
  }, [token]);

  const fetchShops = useCallback(() => {
    setLoadingShops(true);
    setError(null);
    discoverFood99Shops(token)
      .then((data) => setShops(data.shops))
      .catch((err) => setError(err instanceof ApiError ? err.message : 'Não foi possível buscar suas lojas autorizadas.'))
      .finally(() => setLoadingShops(false));
  }, [token]);

  function handleAlreadyAuthorized() {
    setStep('pick');
    fetchShops();
  }

  function handlePick(shop: DiscoveredShop) {
    setSelectedShop(shop);
    setPhone('');
    setError(null);
    setStep('confirm');
  }

  async function handleConfirm() {
    if (!selectedShop || !phone.trim()) return;
    setConnecting(true);
    setError(null);
    try {
      const result = await connectFood99Shop(token, selectedShop.shopId, selectedShop.shopName, phone.trim());
      onConnected(result.shopName);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Não foi possível conectar essa loja.');
    } finally {
      setConnecting(false);
    }
  }

  return (
    <Modal visible animationType="slide" transparent onRequestClose={onClose}>
      <View className={`flex-1 ${modal.overlayClassName} ${modal.overlayBgClassName}`}>
        <SafeAreaView edges={['bottom']} style={{ maxHeight: '90%', ...modal.panelWidthStyle }} className={`${modal.panelClassName} bg-lucrei-bg`}>
          <View
            className="flex-row items-center justify-between gap-3 border-b px-5 py-4"
            style={{ borderColor: `${Colors.text}14` }}>
            <Text className="flex-1 font-display text-lg font-bold text-lucrei-text">Conectar loja 99Food</Text>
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

          <ScrollView style={{ flexShrink: 1 }} contentContainerClassName="p-6">
            {step === 'authorize' ? (
              <>
                <Text className="text-[15px] font-bold leading-5 text-lucrei-text">1. Autorize no site da 99Food</Text>
                <Text className="mt-1.5 text-sm leading-5 text-lucrei-textMuted">
                  Você vai logar com a conta da sua loja e escolher qual loja autorizar pro Lucrei.
                </Text>

                {loadingUrl ? (
                  <View className="items-center py-6">
                    <ActivityIndicator color={Colors.gold} />
                  </View>
                ) : authorizeUrl ? (
                  <Button
                    label="Abrir site da 99Food"
                    icon="open-outline"
                    size="lg"
                    onPress={() => Linking.openURL(authorizeUrl)}
                    className="mt-4"
                  />
                ) : null}

                <View className="mt-6 border-t pt-6" style={{ borderColor: `${Colors.text}14` }}>
                  <Text className="text-[15px] font-bold leading-5 text-lucrei-text">2. Volte aqui depois de autorizar</Text>
                </View>
                <Text className="mb-4 mt-1.5 text-sm leading-5 text-lucrei-textMuted">
                  Depois de escolher e autorizar sua loja no site da 99Food, volte pro Lucrei e toque no botão abaixo.
                </Text>
                <Button label="Já autorizei, buscar minha loja" variant="secondary" onPress={handleAlreadyAuthorized} />
              </>
            ) : step === 'pick' ? (
              <>
                <Text className="text-[15px] font-bold leading-5 text-lucrei-text">Escolha a loja que você autorizou</Text>
                <Text className="mt-1.5 text-sm leading-5 text-lucrei-textMuted">
                  Se a loja ainda não aparecer, aguarde alguns segundos e tente de novo. Essa lista é compartilhada
                  entre todos os clientes do Lucrei - confira o final do telefone antes de escolher.
                </Text>

                {loadingShops ? (
                  <View className="items-center py-6">
                    <ActivityIndicator color={Colors.gold} />
                  </View>
                ) : shops && shops.length > 0 ? (
                  <GlassCard className="mt-4" borderRadius={16}>
                    {shops.map((shop, index) => (
                      <Pressable
                        key={shop.shopId}
                        onPress={() => handlePick(shop)}
                        className="flex-row items-center gap-3 px-4 py-3.5"
                        style={index > 0 ? { borderTopWidth: 1, borderTopColor: `${Colors.text}14` } : undefined}>
                        <View
                          className="h-9 w-9 items-center justify-center rounded-xl"
                          style={{ backgroundColor: `${Colors.gold}1F` }}>
                          <Ionicons name="storefront-outline" size={17} color={Colors.gold} />
                        </View>
                        <View className="flex-1">
                          <Text className="text-sm font-semibold text-lucrei-text" numberOfLines={1}>
                            {shop.shopName}
                          </Text>
                          {shop.phoneHint ? (
                            <Text className="mt-0.5 text-xs text-lucrei-textMuted">Telefone terminado em {shop.phoneHint}</Text>
                          ) : null}
                        </View>
                        <Ionicons name="chevron-forward" size={16} color={Colors.textMuted} />
                      </Pressable>
                    ))}
                  </GlassCard>
                ) : (
                  <Text className="mt-4 text-center text-sm text-lucrei-textMuted">
                    Nenhuma loja nova autorizada ainda.
                  </Text>
                )}

                <Button
                  label="Buscar de novo"
                  icon="refresh"
                  variant="secondary"
                  onPress={fetchShops}
                  disabled={loadingShops}
                  className="mt-4"
                />
              </>
            ) : (
              <>
                <Pressable
                  onPress={() => setStep('pick')}
                  disabled={connecting}
                  className="mb-5 flex-row items-center gap-1.5 self-start rounded-full border py-1.5 pl-2 pr-3.5"
                  style={{ borderColor: `${Colors.text}1F`, backgroundColor: `${Colors.surfaceAlt}99` }}
                  accessibilityRole="button">
                  <Ionicons name="chevron-back" size={15} color={Colors.textMuted} />
                  <Text className="text-[13px] font-semibold text-lucrei-textMuted">Escolher outra loja</Text>
                </Pressable>

                <Text className="text-[15px] font-bold leading-5 text-lucrei-text">Confirme que a loja é sua</Text>
                <Text className="mt-1.5 text-sm leading-5 text-lucrei-textMuted">
                  Pra vincular <Text className="font-semibold text-lucrei-text">{selectedShop?.shopName}</Text>, digite o
                  telefone completo cadastrado dessa loja na 99Food
                  {selectedShop?.phoneHint ? ` (termina em ${selectedShop.phoneHint})` : ''}.
                </Text>

                <View className="mt-4">
                  <TextField
                    label="Telefone cadastrado na 99Food"
                    value={phone}
                    onChangeText={setPhone}
                    placeholder="(11) 98765-4321"
                    keyboardType="phone-pad"
                    returnKeyType="go"
                    onSubmitEditing={handleConfirm}
                  />
                </View>

                <Button
                  label="Confirmar e conectar"
                  size="lg"
                  onPress={handleConfirm}
                  disabled={connecting || !phone.trim()}
                  loading={connecting}
                  className="mt-4"
                />
              </>
            )}

            {error ? <Text className="mt-4 text-center text-sm text-lucrei-danger">{error}</Text> : null}
          </ScrollView>
        </SafeAreaView>
      </View>
    </Modal>
  );
}
