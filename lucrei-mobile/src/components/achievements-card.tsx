import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button } from '@/components/button';
import { Text } from '@/components/text';
import { claimReward, getClaimedRewardTiers, ApiError } from '@/lib/api';
import { showAlert } from '@/lib/alert';
import { useAuth } from '@/lib/auth';
import { GlassCard } from '@/components/glass-card';
import { TextField } from '@/components/text-field';
import { formatBRL } from '@/lib/format';
import { useModalPresentation } from '@/lib/responsive';
import { useColors } from '@/lib/theme';

type IconName = keyof typeof Ionicons.glyphMap;

type Tier = { threshold: number; reward: string; icon: IconName; note?: string };

const TIERS: Tier[] = [
  {
    threshold: 1_000,
    reward: 'Mentoria de alavancagem',
    icon: 'school',
    note: 'ou ser cliente Lucrei há 3 meses',
  },
  { threshold: 50_000, reward: 'Pulseira Lucrei', icon: 'gift' },
  { threshold: 100_000, reward: 'Caneca + boné Lucrei', icon: 'cafe' },
  { threshold: 200_000, reward: 'Placa Lucrei', icon: 'ribbon' },
  { threshold: 500_000, reward: 'Placa + podcast Lucrei + garrafa', icon: 'mic' },
  {
    threshold: 1_000_000,
    reward: 'Placa + viagem + moletom Lucrei (edição exclusiva "Faturamento ≠ Lucro")',
    icon: 'airplane',
  },
];

const MS_PER_MONTH = 1000 * 60 * 60 * 24 * 30;

function isUnlocked(index: number, totalProfit: number, monthsSinceSignup: number) {
  if (index === 0 && monthsSinceSignup >= 3) return true;
  return totalProfit >= TIERS[index].threshold;
}

function TierBadge({
  tier,
  unlocked,
  isNext,
  size = 30,
}: {
  tier: Tier;
  unlocked: boolean;
  isNext: boolean;
  size?: number;
}) {
  const Colors = useColors();
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: unlocked ? Colors.gold : `${Colors.text}0F`,
        // Bloqueado ganha um fio de vidro; o próximo patamar, o anel dourado.
        borderWidth: isNext ? 2 : unlocked ? 0 : 1,
        borderColor: isNext ? Colors.gold : `${Colors.text}1F`,
      }}>
      {unlocked && (
        <LinearGradient
          colors={[Colors.goldBright, Colors.gold, Colors.goldDeep]}
          locations={[0, 0.45, 1]}
          start={{ x: 0.2, y: 0 }}
          end={{ x: 0.8, y: 1 }}
          style={[StyleSheet.absoluteFill, { borderRadius: size / 2 }]}
          pointerEvents="none"
        />
      )}
      <Ionicons
        name={unlocked ? tier.icon : 'lock-closed'}
        size={size * 0.48}
        color={unlocked ? Colors.onGold : Colors.textMuted}
      />
      {unlocked && (
        <View
          className="absolute -bottom-0.5 -right-0.5 items-center justify-center rounded-full"
          style={{ width: 14, height: 14, backgroundColor: Colors.success, borderWidth: 1.5, borderColor: Colors.bg }}>
          <Ionicons name="checkmark" size={9} color="#FFFFFF" />
        </View>
      )}
    </View>
  );
}

function TierListItem({
  tier,
  unlocked,
  isNext,
  claimed,
  onClaim,
}: {
  tier: Tier;
  unlocked: boolean;
  isNext: boolean;
  claimed: boolean;
  onClaim: () => void;
}) {
  const Colors = useColors();
  return (
    <View
      className="rounded-2xl border p-4"
      style={{
        borderColor: isNext ? `${Colors.gold}99` : `${Colors.text}1F`,
        backgroundColor: unlocked ? `${Colors.gold}14` : `${Colors.surfaceAlt}99`,
      }}>
      <View className="flex-row items-center gap-3">
        <TierBadge tier={tier} unlocked={unlocked} isNext={isNext} size={40} />
        <View className="flex-1">
          <Text className="text-sm font-bold text-lucrei-text">
            {formatBRL(tier.threshold)} de lucro{tier.note ? ` ${tier.note}` : ''}
          </Text>
          <Text className="mt-0.5 text-xs leading-4 text-lucrei-textMuted">{tier.reward}</Text>
        </View>
      </View>
      {/* Já resgatado vira só um selo (antes era o mesmo botão, desabilitado
          e transparente - mesmo efeito, sem ação nenhuma). */}
      {unlocked &&
        (claimed ? (
          <View className="mt-3 flex-row items-center justify-center gap-1.5 py-2">
            <Ionicons name="checkmark-circle" size={14} color={Colors.success} />
            <Text className="text-xs font-semibold" style={{ color: Colors.success }}>
              Resgate enviado
            </Text>
          </View>
        ) : (
          <Button label="Resgatar recompensa" size="sm" onPress={onClaim} className="mt-3" />
        ))}
    </View>
  );
}

type ClaimFormState = {
  fullName: string;
  phone: string;
  addressLine: string;
  city: string;
  state: string;
  zipCode: string;
};

const EMPTY_CLAIM_FORM: ClaimFormState = {
  fullName: '',
  phone: '',
  addressLine: '',
  city: '',
  state: '',
  zipCode: '',
};

function ClaimFormModal({
  tier,
  onClose,
  onSubmitted,
}: {
  tier: Tier | null;
  onClose: () => void;
  onSubmitted: (threshold: number) => void;
}) {
  const { state: authState } = useAuth();
  const Colors = useColors();
  const modal = useModalPresentation();
  const [form, setForm] = useState<ClaimFormState>(EMPTY_CLAIM_FORM);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (tier) setForm(EMPTY_CLAIM_FORM);
  }, [tier]);

  const canSubmit =
    form.fullName.trim().length > 0 &&
    form.addressLine.trim().length > 0 &&
    form.city.trim().length > 0 &&
    form.state.trim().length > 0 &&
    form.zipCode.trim().length > 0;

  async function handleSubmit() {
    if (!tier || authState.status !== 'authenticated' || !canSubmit) return;
    setSubmitting(true);
    try {
      await claimReward(authState.token, {
        tierThreshold: tier.threshold,
        fullName: form.fullName.trim(),
        phone: form.phone.trim() || undefined,
        addressLine: form.addressLine.trim(),
        city: form.city.trim(),
        state: form.state.trim(),
        zipCode: form.zipCode.trim(),
      });
      onSubmitted(tier.threshold);
      onClose();
      showAlert('Resgate enviado!', 'Recebemos seu pedido. Nosso time entra em contato pra combinar o envio.');
    } catch (err) {
      showAlert('Não foi possível enviar', err instanceof ApiError ? err.message : 'Tenta de novo em instantes.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal visible={tier != null} animationType="slide" transparent onRequestClose={onClose}>
      <View className={`flex-1 ${modal.overlayClassName} ${modal.overlayBgClassName}`}>
        <SafeAreaView
          edges={['bottom']}
          style={{ maxHeight: '90%', ...modal.panelWidthStyle }}
          className={`${modal.panelClassName} bg-lucrei-bg`}>
          <View
            className="flex-row items-center justify-between gap-3 border-b px-5 py-4"
            style={{ borderColor: `${Colors.text}14` }}>
            <View className="flex-1">
              <Text className="font-display text-lg font-bold text-lucrei-text">Resgatar recompensa</Text>
              {tier && <Text className="mt-0.5 text-xs leading-4 text-lucrei-textMuted">{tier.reward}</Text>}
            </View>
            <Pressable
              onPress={onClose}
              hitSlop={8}
              className="h-9 w-9 items-center justify-center rounded-full border"
              style={{ borderColor: `${Colors.text}1F`, backgroundColor: `${Colors.surfaceAlt}99` }}>
              <Ionicons name="close" size={18} color={Colors.text} />
            </Pressable>
          </View>
          <ScrollView style={{ flexShrink: 1 }} contentContainerClassName="p-5">
            <Text className="mb-4 text-xs leading-5 text-lucrei-textMuted">
              Preenche o endereço pra onde a gente manda sua recompensa. Nosso time entra em contato pra combinar
              os detalhes do envio.
            </Text>
            <TextField label="Nome completo" value={form.fullName} onChangeText={(v) => setForm((f) => ({ ...f, fullName: v }))} />
            <TextField
              label="Telefone (opcional)"
              value={form.phone}
              onChangeText={(v) => setForm((f) => ({ ...f, phone: v }))}
              keyboardType="phone-pad"
            />
            <TextField
              label="Endereço (rua, número, complemento)"
              value={form.addressLine}
              onChangeText={(v) => setForm((f) => ({ ...f, addressLine: v }))}
            />
            <View className="flex-row gap-3">
              <View className="flex-1">
                <TextField label="Cidade" value={form.city} onChangeText={(v) => setForm((f) => ({ ...f, city: v }))} />
              </View>
              <View style={{ width: 90 }}>
                <TextField
                  label="UF"
                  value={form.state}
                  onChangeText={(v) => setForm((f) => ({ ...f, state: v.toUpperCase().slice(0, 2) }))}
                  autoCapitalize="characters"
                  maxLength={2}
                />
              </View>
            </View>
            <TextField
              label="CEP"
              value={form.zipCode}
              onChangeText={(v) => setForm((f) => ({ ...f, zipCode: v }))}
              keyboardType="number-pad"
            />
            <Button
              label="Enviar resgate"
              onPress={handleSubmit}
              disabled={!canSubmit || submitting}
              loading={submitting}
              className="mt-2"
            />
          </ScrollView>
        </SafeAreaView>
      </View>
    </Modal>
  );
}

export function AchievementsCard({
  totalProfit,
  accountCreatedAt,
  compact = false,
}: {
  totalProfit: number;
  accountCreatedAt: string;
  // Versão mais estreita pra caber na barra lateral do desktop (240px, bem
  // menos que a largura do conteúdo da tela Início) - badge menor e sem o
  // texto "Lucrei" no título, senão os 6 círculos não cabem numa linha só.
  compact?: boolean;
}) {
  const { state: authState } = useAuth();
  const Colors = useColors();
  const modal = useModalPresentation();
  const [expanded, setExpanded] = useState(false);
  const [claimedTiers, setClaimedTiers] = useState<number[]>([]);
  const [claimingTier, setClaimingTier] = useState<Tier | null>(null);
  const monthsSinceSignup = (Date.now() - new Date(accountCreatedAt).getTime()) / MS_PER_MONTH;
  // Token em vez do objeto "authState" inteiro: refreshUser() troca "state"
  // por um objeto novo a cada chamada (mesmo com os mesmos dados) - depender
  // dele aqui refazia essa busca de novo toda vez que a tela Início ganhava
  // foco, mesmo sem o login ter mudado.
  const token = authState.status === 'authenticated' ? authState.token : null;

  useEffect(() => {
    if (!token) return;
    getClaimedRewardTiers(token)
      .then((r) => setClaimedTiers(r.claimedTiers))
      .catch(() => {});
  }, [token]);

  const unlockedFlags = TIERS.map((_, i) => isUnlocked(i, totalProfit, monthsSinceSignup));
  const currentIndex = unlockedFlags.lastIndexOf(true);
  const nextIndex = currentIndex + 1;
  const nextTier = nextIndex < TIERS.length ? TIERS[nextIndex] : null;

  const prevThreshold = currentIndex >= 0 ? TIERS[currentIndex].threshold : 0;
  const progress = nextTier
    ? Math.min(Math.max(totalProfit - prevThreshold, 0) / (nextTier.threshold - prevThreshold), 1)
    : 1;

  return (
    <>
      <GlassCard onPress={() => setExpanded(true)} className={compact ? '' : 'mt-4'} borderRadius={compact ? 16 : 24}>
        <View className={compact ? 'p-3' : 'p-4'}>
          <View className="flex-row items-center justify-between">
            <View className="flex-row items-center gap-2.5">
              <View
                className={`items-center justify-center rounded-full border ${compact ? 'h-7 w-7' : 'h-9 w-9'}`}
                style={{ backgroundColor: `${Colors.gold}1F`, borderColor: `${Colors.gold}40` }}>
                <Ionicons name="trophy" size={compact ? 13 : 16} color={Colors.gold} />
              </View>
              <Text className={`font-bold text-lucrei-text ${compact ? 'text-sm' : 'font-display text-base'}`}>
                {compact ? 'Conquistas' : 'Conquistas Lucrei'}
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={16} color={Colors.textMuted} />
          </View>

          <View className="mt-4 flex-row items-center justify-between">
            {TIERS.map((tier, i) => (
              <TierBadge
                key={tier.threshold}
                tier={tier}
                unlocked={unlockedFlags[i]}
                isNext={i === nextIndex}
                size={compact ? 22 : 30}
              />
            ))}
          </View>

          {nextTier ? (
            <>
              <View className="mt-4 flex-row items-center gap-2">
                <Ionicons name={nextTier.icon} size={14} color={Colors.gold} />
                <Text className="flex-1 text-sm font-semibold text-lucrei-text" numberOfLines={compact ? 2 : 1}>
                  {nextTier.reward}
                </Text>
              </View>
              <View className="mt-2.5 h-2 overflow-hidden rounded-full" style={{ backgroundColor: `${Colors.text}14` }}>
                <LinearGradient
                  colors={[Colors.goldDeep, Colors.gold, Colors.goldBright]}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 0 }}
                  style={{ width: `${progress * 100}%`, height: '100%', borderRadius: 999 }}
                />
              </View>
              <Text className="mt-2 text-xs text-lucrei-textMuted">
                Faltam <Text style={{ color: Colors.gold, fontWeight: '600' }}>{formatBRL(Math.max(nextTier.threshold - totalProfit, 0))}</Text> de lucro
              </Text>
            </>
          ) : (
            <Text className="mt-4 text-sm font-semibold" style={{ color: Colors.gold }}>
              Você desbloqueou todas as recompensas!
            </Text>
          )}
        </View>
      </GlassCard>

      <Modal visible={expanded} animationType="slide" transparent onRequestClose={() => setExpanded(false)}>
        <View className={`flex-1 ${modal.overlayClassName} ${modal.overlayBgClassName}`}>
          <SafeAreaView edges={['bottom']} style={{ maxHeight: '85%', ...modal.panelWidthStyle }} className={`${modal.panelClassName} bg-lucrei-bg`}>
            <View
              className="flex-row items-center justify-between border-b px-5 py-4"
              style={{ borderColor: `${Colors.text}14` }}>
              <Text className="font-display text-lg font-bold text-lucrei-text">Conquistas Lucrei</Text>
              <Pressable
                onPress={() => setExpanded(false)}
                hitSlop={8}
                className="h-9 w-9 items-center justify-center rounded-full border"
                style={{ borderColor: `${Colors.text}1F`, backgroundColor: `${Colors.surfaceAlt}99` }}>
                <Ionicons name="close" size={18} color={Colors.text} />
              </Pressable>
            </View>
            <ScrollView style={{ flexShrink: 1 }} contentContainerClassName="gap-2.5 p-5">
              <Text className="mb-1 text-xs text-lucrei-textMuted">
                Lucro acumulado até agora: <Text style={{ color: Colors.gold, fontWeight: '700' }}>{formatBRL(totalProfit)}</Text>
              </Text>
              <View
                className="mb-1 flex-row items-start gap-2.5 rounded-2xl border p-3.5"
                style={{ borderColor: `${Colors.text}14`, backgroundColor: `${Colors.surfaceAlt}99` }}>
                <Ionicons name="information-circle" size={16} color={Colors.textMuted} />
                <Text className="flex-1 text-xs leading-5 text-lucrei-textMuted">
                  Só contam pedidos feitos depois que você conectou a loja no Lucrei, e só depois que o pedido fica
                  "Concluído" no marketplace (é quando o lucro fica confirmado de verdade).
                </Text>
              </View>
              <View
                className="mb-1 flex-row items-start gap-2.5 rounded-2xl border p-3.5"
                style={{ borderColor: `${Colors.text}14`, backgroundColor: `${Colors.surfaceAlt}99` }}>
                <Ionicons name="information-circle" size={16} color={Colors.textMuted} />
                <Text className="flex-1 text-xs leading-5 text-lucrei-textMuted">
                  Se a sincronização travar por limite do plano, seu lucro para de contar pras conquistas depois de
                  7 dias, até você fazer upgrade.
                </Text>
              </View>
              {TIERS.map((tier, i) => (
                <TierListItem
                  key={tier.threshold}
                  tier={tier}
                  unlocked={unlockedFlags[i]}
                  isNext={i === nextIndex}
                  claimed={claimedTiers.includes(tier.threshold)}
                  onClaim={() => setClaimingTier(tier)}
                />
              ))}
            </ScrollView>
          </SafeAreaView>
        </View>
      </Modal>

      <ClaimFormModal
        tier={claimingTier}
        onClose={() => setClaimingTier(null)}
        onSubmitted={(threshold) => setClaimedTiers((prev) => [...prev, threshold])}
      />
    </>
  );
}
