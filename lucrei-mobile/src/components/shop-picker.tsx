import Ionicons from '@expo/vector-icons/Ionicons';
import { useState } from 'react';
import { Modal, Pressable, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Text } from '@/components/text';
import { MarketplaceBadge } from '@/components/marketplace-badge';
import { useModalPresentation } from '@/lib/responsive';
import { useSelectedShop } from '@/lib/selected-shop';
import { useColors } from '@/lib/theme';

export function ShopPicker() {
  // "Todas as lojas" agora é do contexto compartilhado (persiste sozinho,
  // igual escolher uma loja específica já fazia) - qualquer tela que use
  // esse picker ganha o modo automaticamente.
  const { shops, selectedShop, viewingAll, selectShop, selectAllShops } = useSelectedShop();
  const Colors = useColors();
  const modal = useModalPresentation();
  const [open, setOpen] = useState(false);
  // Só loja ATIVA conta pra abrir o seletor - loja desconectada aparecia
  // como opção selecionável, mas selectShop numa delas não fazia nada
  // (selectedShop nunca aponta pra desconectada), parecendo botão quebrado.
  // Elas continuam listadas, só que desabilitadas.
  const activeShopsCount = shops.filter((s) => s.status === 'active').length;

  const displayName = viewingAll ? 'Todas as lojas' : (selectedShop?.shopName ?? 'Nenhuma loja conectada');

  return (
    <>
      <Pressable
        onPress={() => activeShopsCount > 1 && setOpen(true)}
        disabled={activeShopsCount <= 1}
        className="mt-2.5 flex-row items-center self-start gap-1.5 rounded-full border px-3 py-1.5"
        style={{ borderColor: `${Colors.text}1F`, backgroundColor: `${Colors.surfaceAlt}99` }}
        hitSlop={8}>
        {!viewingAll && selectedShop ? (
          <MarketplaceBadge provider={selectedShop.provider} size={14} />
        ) : (
          <Ionicons name="storefront-outline" size={13} color={Colors.textMuted} />
        )}
        <Text className="text-xs font-semibold text-lucrei-text">{displayName}</Text>
        {activeShopsCount > 1 && <Ionicons name="chevron-down" size={13} color={Colors.textMuted} />}
      </Pressable>

      <Modal visible={open} animationType="slide" transparent onRequestClose={() => setOpen(false)}>
        <View className={`flex-1 ${modal.overlayClassName} ${modal.overlayBgClassName}`}>
          <SafeAreaView edges={['bottom']} style={{ maxHeight: '70%', ...modal.panelWidthStyle }} className={`${modal.panelClassName} bg-lucrei-bg`}>
            <View
              className="flex-row items-center justify-between border-b px-5 py-4"
              style={{ borderColor: `${Colors.text}14` }}>
              <Text className="font-display text-lg font-bold text-lucrei-text">Suas lojas</Text>
              <Pressable
                onPress={() => setOpen(false)}
                hitSlop={8}
                className="h-9 w-9 items-center justify-center rounded-full border"
                style={{ borderColor: `${Colors.text}1F`, backgroundColor: `${Colors.surfaceAlt}99` }}>
                <Ionicons name="close" size={18} color={Colors.text} />
              </Pressable>
            </View>
            <ScrollView style={{ flexShrink: 1 }} contentContainerClassName="gap-2.5 p-5">
              {activeShopsCount > 1 && (
                <Pressable
                  onPress={() => {
                    selectAllShops();
                    setOpen(false);
                  }}
                  className="min-h-[56px] flex-row items-center justify-between rounded-2xl border p-4"
                  style={{
                    borderColor: viewingAll ? Colors.gold : `${Colors.text}1F`,
                    backgroundColor: viewingAll ? `${Colors.gold}14` : `${Colors.surfaceAlt}99`,
                  }}>
                  <View className="flex-row items-center gap-2.5">
                    <Ionicons name="storefront-outline" size={18} color={viewingAll ? Colors.gold : Colors.textMuted} />
                    <Text className={`text-sm text-lucrei-text ${viewingAll ? 'font-bold' : 'font-medium'}`}>Todas as lojas</Text>
                  </View>
                  {viewingAll && <Ionicons name="checkmark-circle" size={20} color={Colors.gold} />}
                </Pressable>
              )}
              {shops.map((shop) => {
                const active = !viewingAll && shop.id === selectedShop?.id;
                const disconnected = shop.status !== 'active';
                return (
                  <Pressable
                    key={shop.id}
                    disabled={disconnected}
                    onPress={() => {
                      selectShop(shop.id);
                      setOpen(false);
                    }}
                    className="min-h-[56px] flex-row items-center justify-between rounded-2xl border p-4"
                    style={{
                      borderColor: active ? Colors.gold : `${Colors.text}1F`,
                      backgroundColor: active ? `${Colors.gold}14` : `${Colors.surfaceAlt}99`,
                      opacity: disconnected ? 0.5 : 1,
                    }}>
                    <View className="flex-1 flex-row items-center gap-2.5 pr-2">
                      <MarketplaceBadge provider={shop.provider} size={20} />
                      <View className="flex-1">
                        <Text className={`text-sm text-lucrei-text ${active ? 'font-bold' : 'font-medium'}`}>{shop.shopName}</Text>
                        {disconnected && (
                          <Text className="mt-0.5 text-xs text-lucrei-textMuted">Desconectada - reconecte na Início</Text>
                        )}
                      </View>
                    </View>
                    {active && <Ionicons name="checkmark-circle" size={20} color={Colors.gold} />}
                  </Pressable>
                );
              })}
            </ScrollView>
          </SafeAreaView>
        </View>
      </Modal>
    </>
  );
}
