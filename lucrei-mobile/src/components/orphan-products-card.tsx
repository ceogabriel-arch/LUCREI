import Ionicons from '@expo/vector-icons/Ionicons';
import { useState } from 'react';
import { Pressable, View } from 'react-native';

import { Button } from '@/components/button';
import { CostField } from '@/components/cost-field';
import { GlassCard } from '@/components/glass-card';
import { Text, TextInput } from '@/components/text';
import { ApiError, saveProductCost, type OrphanProduct } from '@/lib/api';
import { showAlert } from '@/lib/alert';
import { parseCostInput } from '@/lib/cost-input';
import { useColors } from '@/lib/theme';

export type ShopOrphanProduct = OrphanProduct & { shopId: string; shopName?: string };

export function orphanKey(orphan: { shopId: string; shopeeItemId: string }) {
  return `${orphan.shopId}:${orphan.shopeeItemId}`;
}

function OrphanProductRow({
  orphan,
  value,
  nameValue,
  onChangeCost,
  onChangeName,
  onSave,
  saving,
  first,
}: {
  orphan: ShopOrphanProduct;
  value: string;
  nameValue: string;
  onChangeCost: (text: string) => void;
  onChangeName: (text: string) => void;
  onSave: () => void;
  saving: boolean;
  first: boolean;
}) {
  const Colors = useColors();
  const parsed = parseCostInput(value);
  const invalid = value.trim() !== '' && parsed === null;
  const canSave = (orphan.name ?? nameValue).trim().length > 0 && parsed !== null;
  return (
    <View
      className="gap-2.5 py-3"
      style={first ? undefined : { borderTopWidth: 1, borderTopColor: `${Colors.text}14` }}>
      {orphan.name ? (
        <Text className="text-sm font-semibold text-lucrei-text" numberOfLines={2}>
          {orphan.name}
        </Text>
      ) : (
        // itemName só existe em pedido sincronizado depois que o backend
        // passou a guardar isso - pedido antigo vem sem nome, então o
        // vendedor escreve um pra conseguir salvar (a API exige nome).
        <TextInput
          value={nameValue}
          onChangeText={onChangeName}
          placeholder="Escreva o nome do produto"
          placeholderTextColor={Colors.textMuted}
          className="rounded-xl border px-3 py-2.5 text-sm text-lucrei-text"
          style={{ borderColor: `${Colors.text}1F`, backgroundColor: `${Colors.surfaceAlt}99` }}
        />
      )}
      <Text className="-mt-1 text-xs text-lucrei-textMuted">
        {orphan.ordersAffected} {orphan.ordersAffected === 1 ? 'venda sem lucro calculado' : 'vendas sem lucro calculado'}
        {orphan.shopName ? ` · ${orphan.shopName}` : ''} · código {orphan.shopeeItemId}
      </Text>
      <View className="flex-row items-center gap-2">
        <CostField
          value={value}
          onChangeText={onChangeCost}
          status={invalid ? 'invalid' : 'missing'}
          width={140}
          accessibilityLabel={`Custo de ${orphan.name ?? 'produto sem nome'}`}
        />
        <Button
          label="Salvar"
          size="sm"
          fullWidth={false}
          style={{ alignSelf: 'center' }}
          onPress={onSave}
          disabled={!canSave}
          loading={saving}
        />
      </View>
      {invalid && <Text className="-mt-1 text-[11px] text-lucrei-danger">Valor inválido. Ex: 12,50</Text>}
    </View>
  );
}

// Produtos que saíram do catálogo do marketplace depois de já terem sido
// vendidos - a busca normal de Produtos só traz o catálogo atual, então
// esses itens nunca apareciam pra cadastrar custo, ficando "sem custo" pra
// sempre nos relatórios sem nenhum jeito de corrigir. Antes era uma aba
// separada ("Sem cadastro") que ninguém entendia; agora é um card que só
// aparece quando existe algum item assim, com a explicação numa frase.
// Cada item carrega a própria loja (shopId), então funciona também em
// "Todas as lojas" - mesmo saveProductCost de sempre, um por item.
export function OrphanProductsCard({
  token,
  orphans,
  onSaved,
}: {
  token: string;
  orphans: ShopOrphanProduct[];
  onSaved: (key: string) => void;
}) {
  const Colors = useColors();
  const [open, setOpen] = useState(false);
  // Fica aqui (e não em cada linha) pra o valor digitado sobreviver a
  // fechar/abrir o card.
  const [costEdits, setCostEdits] = useState<Record<string, string>>({});
  const [nameEdits, setNameEdits] = useState<Record<string, string>>({});
  const [savingKey, setSavingKey] = useState<string | null>(null);

  if (orphans.length === 0) return null;

  const salesAffected = orphans.reduce((sum, o) => sum + o.ordersAffected, 0);

  async function handleSave(orphan: ShopOrphanProduct) {
    const key = orphanKey(orphan);
    const name = (orphan.name ?? nameEdits[key] ?? '').trim();
    const parsed = parseCostInput(costEdits[key] ?? '');
    if (!name || parsed === null) return;

    setSavingKey(key);
    try {
      await saveProductCost(token, orphan.shopId, orphan.shopeeItemId, name, parsed);
      setCostEdits((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
      onSaved(key);
    } catch (err) {
      showAlert('Erro', err instanceof ApiError ? err.message : 'Não foi possível salvar o custo.');
    } finally {
      setSavingKey(null);
    }
  }

  return (
    <GlassCard className="mt-3 px-4" borderRadius={16}>
      <Pressable
        onPress={() => setOpen((o) => !o)}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        className="min-h-[56px] flex-row items-center gap-3 py-3">
        <View className="h-9 w-9 items-center justify-center rounded-full" style={{ backgroundColor: `${Colors.gold}1F` }}>
          <Ionicons name="archive-outline" size={17} color={Colors.gold} />
        </View>
        <View className="flex-1">
          <Text className="text-sm font-semibold text-lucrei-text">
            {orphans.length === 1
              ? '1 produto vendido não está mais anunciado'
              : `${orphans.length} produtos vendidos não estão mais anunciados`}
          </Text>
          <Text className="mt-0.5 text-xs text-lucrei-textMuted">
            {salesAffected === 1 ? '1 venda' : `${salesAffected} vendas`} sem lucro calculado
          </Text>
        </View>
        <Text className="text-xs font-bold text-lucrei-gold">{open ? 'Fechar' : 'Ver'}</Text>
        <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={16} color={Colors.gold} />
      </Pressable>

      {open && (
        <View className="pb-2">
          <Text className="text-xs leading-4 text-lucrei-textMuted">
            Você vendeu, mas o anúncio foi apagado — por isso não aparece na lista abaixo. Coloque o custo aqui pra
            essas vendas entrarem no seu lucro.
          </Text>
          <View className="mt-1">
            {orphans.map((orphan, index) => {
              const key = orphanKey(orphan);
              return (
                <OrphanProductRow
                  key={key}
                  orphan={orphan}
                  first={index === 0}
                  value={costEdits[key] ?? ''}
                  nameValue={nameEdits[key] ?? ''}
                  onChangeCost={(text) => setCostEdits((prev) => ({ ...prev, [key]: text }))}
                  onChangeName={(text) => setNameEdits((prev) => ({ ...prev, [key]: text }))}
                  onSave={() => handleSave(orphan)}
                  saving={savingKey === key}
                />
              );
            })}
          </View>
        </View>
      )}
    </GlassCard>
  );
}
