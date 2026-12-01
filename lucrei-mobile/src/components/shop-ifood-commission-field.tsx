import Ionicons from '@expo/vector-icons/Ionicons';
import { useState } from 'react';
import { ActivityIndicator, Pressable, Switch, View } from 'react-native';

import { Text, TextInput } from '@/components/text';
import { Button } from '@/components/button';
import { ToastBanner, useToast } from '@/components/toast';
import { updateShopIfoodCommission, updateShopIfoodDeliveryBySeller, type Shop } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useColors } from '@/lib/theme';

function formatRateInput(value: number) {
  return value.toFixed(2).replace('.', ',');
}

// Só aparece pra loja iFood (ver ShopRow em configuracoes.tsx) - diferente
// da Shopee/Mercado Livre, a iFood não manda a comissão dela no pedido, então
// precisa ser preenchida manualmente aqui pra entrar no cálculo de lucro.
export function ShopIfoodCommissionField({ shop, compact = false }: { shop: Shop; compact?: boolean }) {
  const { state } = useAuth();
  const Colors = useColors();
  const [rate, setRate] = useState(shop.ifoodCommissionPercent != null ? formatRateInput(shop.ifoodCommissionPercent) : '');
  const [saving, setSaving] = useState(false);
  const { toast, opacity, show } = useToast();

  const parsed = rate.trim() === '' ? null : Number(rate.replace(',', '.'));
  const invalid = parsed !== null && (Number.isNaN(parsed) || parsed < 0 || parsed > 100);
  const dirty = !invalid && parsed !== shop.ifoodCommissionPercent;

  const [deliveryBySeller, setDeliveryBySeller] = useState(shop.ifoodDeliveryBySeller);
  const [savingDelivery, setSavingDelivery] = useState(false);

  async function handleSave() {
    if (state.status !== 'authenticated') return;
    setSaving(true);
    try {
      await updateShopIfoodCommission(state.token, shop.id, parsed);
      show({ title: 'Comissão salva', message: 'Vale a partir da próxima sincronização.', tone: 'success' });
    } catch {
      show({ title: 'Não foi possível salvar', message: 'Tenta de novo em instantes.', tone: 'error' });
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleDelivery(value: boolean) {
    if (state.status !== 'authenticated') return;
    setDeliveryBySeller(value);
    setSavingDelivery(true);
    try {
      await updateShopIfoodDeliveryBySeller(state.token, shop.id, value);
      show({ title: 'Plano salvo', message: 'Vale a partir da próxima sincronização.', tone: 'success' });
    } catch {
      setDeliveryBySeller(!value);
      show({ title: 'Não foi possível salvar', message: 'Tenta de novo em instantes.', tone: 'error' });
    } finally {
      setSavingDelivery(false);
    }
  }

  if (compact) {
    return (
      <View>
        <ToastBanner toast={toast} opacity={opacity} />
        <View
          className="flex-row items-center gap-1.5 rounded-full border py-1 pl-3 pr-1.5"
          style={{ borderColor: `${Colors.text}1F`, backgroundColor: `${Colors.surfaceAlt}99` }}>
          <Text className="text-xs font-semibold text-lucrei-textMuted">Comissão iFood</Text>
          <TextInput
            value={rate}
            onChangeText={setRate}
            placeholder="0,00"
            placeholderTextColor={Colors.textMuted}
            keyboardType="decimal-pad"
            className="w-14 text-xs font-semibold text-lucrei-text"
          />
          <Text className="text-xs text-lucrei-textMuted">%</Text>
          <Pressable
            onPress={handleSave}
            disabled={!dirty || saving}
            className="h-6 w-6 items-center justify-center rounded-full bg-lucrei-gold"
            style={{ opacity: !dirty || saving ? 0.4 : 1 }}>
            {saving ? (
              <ActivityIndicator size="small" color={Colors.onGold} />
            ) : (
              <Ionicons name="checkmark" size={13} color={Colors.onGold} />
            )}
          </Pressable>
        </View>
        {invalid && <Text className="mt-1 text-[11px] text-lucrei-danger">Valor entre 0 e 100.</Text>}
      </View>
    );
  }

  return (
    <View className="mt-3.5 border-t pt-3.5" style={{ borderColor: `${Colors.text}14` }}>
      <ToastBanner toast={toast} opacity={opacity} />
      <Text className="mb-1 text-xs font-semibold text-lucrei-text">
        Comissão da iFood (%) - combinada no seu contrato, não vem no pedido
      </Text>
      <Text className="mb-2.5 text-[11px] leading-4 text-lucrei-textMuted">
        Vale só pra pedido sincronizado dali pra frente - não recalcula pedido antigo.
      </Text>
      <View className="flex-row items-center gap-2">
        <TextInput
          value={rate}
          onChangeText={setRate}
          placeholder="0,00"
          placeholderTextColor={Colors.textMuted}
          keyboardType="decimal-pad"
          className="flex-1 rounded-xl border px-3.5 text-sm text-lucrei-text"
          style={{ height: 38, borderColor: `${Colors.text}1F`, backgroundColor: `${Colors.surfaceAlt}99` }}
        />
        <Button
          label="Salvar"
          size="sm"
          fullWidth={false}
          onPress={handleSave}
          disabled={!dirty || saving}
          loading={saving}>
          <Ionicons name="checkmark" size={17} color={Colors.onGold} />
        </Button>
      </View>
      {invalid && <Text className="mt-1.5 text-[11px] text-lucrei-danger">Digite um valor entre 0 e 100, ou deixe em branco.</Text>}

      <View
        className="mt-3.5 flex-row items-center justify-between gap-3 border-t pt-3.5"
        style={{ borderColor: `${Colors.text}14` }}>
        <View className="flex-1">
          <Text className="text-xs font-semibold text-lucrei-text">Quem faz a entrega?</Text>
          <Text className="mt-0.5 text-[11px] leading-4 text-lucrei-textMuted">
            {deliveryBySeller ? 'Minha loja entrega (Plano Básico) - desconta a taxa de entrega do lucro.' : 'A iFood entrega (Plano Entrega) - sem custo de entrega pra mim.'}
          </Text>
        </View>
        <Switch
          value={deliveryBySeller}
          onValueChange={handleToggleDelivery}
          disabled={savingDelivery}
          trackColor={{ false: Colors.border, true: Colors.gold }}
          thumbColor={Colors.onGold}
        />
      </View>
    </View>
  );
}
