import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Dimensions, Modal, Pressable, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Text } from '@/components/text';
import { MarketplaceBadge } from '@/components/marketplace-badge';
import { getCombinedPendingOrders, getPendingOrders, type PendingOrder } from '@/lib/api';
import { formatBRL, formatElapsed } from '@/lib/format';
import {
  IFOOD_ORDER_STATUS_LABELS,
  MERCADO_LIVRE_ORDER_STATUS_LABELS,
  ORDER_STATUS_LABELS,
  TIKTOKSHOP_ORDER_STATUS_LABELS,
} from '@/lib/order-status-labels';
import { useModalPresentation } from '@/lib/responsive';
import { useColors } from '@/lib/theme';

function statusLabel(order: PendingOrder) {
  const map =
    order.provider === 'mercado_livre'
      ? MERCADO_LIVRE_ORDER_STATUS_LABELS
      : order.provider === 'ifood'
        ? IFOOD_ORDER_STATUS_LABELS
        : order.provider === 'tiktok_shop'
          ? TIKTOKSHOP_ORDER_STATUS_LABELS
          : ORDER_STATUS_LABELS;
  return map[order.status] ?? order.status;
}

// Detalhe por trás do card "Previsão de lucro" no Início - mostra cada
// pedido comprado (Shopee ou Mercado Livre) que ainda não completou, e há
// quanto tempo está parado nesse status, ordenado do mais antigo pro mais
// recente (o que o backend já devolve).
export function PendingOrdersModal({
  visible,
  onClose,
  token,
  shopId,
}: {
  visible: boolean;
  onClose: () => void;
  token: string | null;
  shopId: string | null; // null = "Todas as lojas"
}) {
  const Colors = useColors();
  const modal = useModalPresentation();
  const [orders, setOrders] = useState<PendingOrder[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!visible || !token) return;
    let cancelled = false;
    setLoading(true);
    const fetcher = shopId ? getPendingOrders(token, shopId) : getCombinedPendingOrders(token);
    fetcher
      .then((data) => {
        if (!cancelled) setOrders(data);
      })
      .catch(() => {
        if (!cancelled) setOrders([]);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [visible, token, shopId]);

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <View className={`flex-1 ${modal.overlayClassName} ${modal.overlayBgClassName}`}>
        <SafeAreaView
          edges={['bottom']}
          style={{ maxHeight: Dimensions.get('window').height * 0.85, ...modal.panelWidthStyle }}
          className={`${modal.panelClassName} bg-lucrei-bg`}>
          <View
            className="flex-row items-center justify-between gap-3 border-b px-5 py-4"
            style={{ borderColor: `${Colors.text}14` }}>
            <View className="flex-1">
              <Text className="font-display text-lg font-bold text-lucrei-text">Pedidos em processamento</Text>
              <Text className="mt-0.5 text-xs text-lucrei-textMuted">Comprados, ainda não concluídos</Text>
            </View>
            <Pressable
              onPress={onClose}
              hitSlop={8}
              className="h-9 w-9 items-center justify-center rounded-full border"
              style={{ borderColor: `${Colors.text}1F`, backgroundColor: `${Colors.surfaceAlt}99` }}>
              <Ionicons name="close" size={18} color={Colors.text} />
            </Pressable>
          </View>

          <ScrollView style={{ flexShrink: 1 }} contentContainerClassName="gap-2.5 p-5">
            {loading && (
              <View className="items-center py-8">
                <ActivityIndicator color={Colors.gold} />
              </View>
            )}
            {!loading && orders.length === 0 && (
              <View className="items-center gap-3 py-8">
                <View
                  className="h-16 w-16 items-center justify-center rounded-full"
                  style={{ backgroundColor: `${Colors.gold}1F` }}>
                  <Ionicons name="hourglass-outline" size={28} color={Colors.gold} />
                </View>
                <Text className="text-center text-sm leading-5 text-lucrei-textMuted">
                  Nenhum pedido em processamento no momento.
                </Text>
              </View>
            )}
            {!loading &&
              orders.map((order) => (
                // Superfície translúcida simples (sem BlurView) - a lista pode
                // ser longa e um blur por linha pesa na rolagem.
                <View
                  key={order.orderSn}
                  className="flex-row items-center gap-3 rounded-2xl border p-3.5"
                  style={{ borderColor: `${Colors.text}1F`, backgroundColor: `${Colors.surfaceAlt}99` }}>
                  <View
                    className="h-10 w-10 items-center justify-center rounded-xl border"
                    style={{ borderColor: `${Colors.text}14`, backgroundColor: `${Colors.surface}CC` }}>
                    <MarketplaceBadge provider={order.provider} size={20} />
                  </View>

                  <View className="flex-1">
                    <View className="flex-row items-center justify-between gap-2">
                      <Text className="flex-1 text-sm font-semibold text-lucrei-text" numberOfLines={1}>
                        {order.product ?? order.orderSn}
                      </Text>
                      <Text
                        className="text-sm font-bold"
                        style={{ color: order.estimatedProfit >= 0 ? Colors.success : Colors.danger }}>
                        ~{formatBRL(order.estimatedProfit)}
                      </Text>
                    </View>
                    <View className="mt-0.5 flex-row items-center justify-between gap-2">
                      {order.product ? (
                        <Text className="flex-1 text-xs text-lucrei-textMuted" numberOfLines={1}>
                          {order.orderSn}
                        </Text>
                      ) : (
                        <View className="flex-1" />
                      )}
                      <Text className="text-xs text-lucrei-textMuted">{formatElapsed(order.orderDate)}</Text>
                    </View>
                    <View className="mt-2 flex-row flex-wrap items-center gap-1.5">
                      <View
                        className="flex-row items-center gap-1.5 rounded-full px-2.5 py-1"
                        style={{ backgroundColor: `${Colors.text}0F` }}>
                        <View className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: Colors.textMuted }} />
                        <Text className="text-[11px] font-medium text-lucrei-textMuted">{statusLabel(order)}</Text>
                      </View>
                      {order.shopName && (
                        <View className="rounded-full px-2.5 py-1" style={{ backgroundColor: `${Colors.text}0F` }}>
                          <Text className="text-[11px] font-medium text-lucrei-textMuted" numberOfLines={1}>
                            {order.shopName}
                          </Text>
                        </View>
                      )}
                    </View>
                  </View>
                </View>
              ))}
          </ScrollView>
        </SafeAreaView>
      </View>
    </Modal>
  );
}
