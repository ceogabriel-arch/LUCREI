import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, View } from 'react-native';

import { Button } from '@/components/button';
import { GlassCard } from '@/components/glass-card';
import { PageHeader } from '@/components/page-header';
import { Reveal } from '@/components/reveal';
import { Screen } from '@/components/screen';
import { Text } from '@/components/text';
import { TextField } from '@/components/text-field';
import { marketplaceLabel } from '@/lib/marketplace';
import {
  ApiError,
  createAdminAnnouncement,
  deleteAdminAnnouncement,
  getAdminAnnouncements,
  getAdminMetrics,
  getAdminRewardClaims,
  getAdminSyncIssues,
  getAdminUsers,
  setAdminRewardClaimFulfilled,
  updateAdminAnnouncement,
  type AdminMetrics,
  type AdminRewardClaim,
  type AdminSyncIssue,
  type AdminUser,
  type Announcement,
  type AnnouncementInput,
} from '@/lib/api';
import { showAlert } from '@/lib/alert';
import { useAuth } from '@/lib/auth';
import { formatBRL } from '@/lib/format';
import { formatPhone } from '@/lib/phone';
import { webCapWidth } from '@/lib/responsive';
import { useHideTabBarWhile } from '@/lib/tab-bar-visibility';
import { useColors } from '@/lib/theme';

type Section = 'metrics' | 'users' | 'rewards' | 'sync' | 'announcements';

const SECTIONS: [Section, string][] = [
  ['metrics', 'Métricas'],
  ['users', 'Usuários'],
  ['rewards', 'Resgates'],
  ['sync', 'Sync'],
  ['announcements', 'Novidades'],
];

const dateFormatter = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });

// Número grande de destaque no topo das Métricas. gold = o destaque da tela
// (um só: o MRR).
function KpiTile({ label, value, gold = false }: { label: string; value: string; gold?: boolean }) {
  return (
    <GlassCard
      tone={gold ? 'gold' : 'neutral'}
      borderRadius={16}
      className="p-4"
      style={{ flexGrow: 1, flexBasis: 150 }}>
      <Text className="text-[10px] font-bold uppercase tracking-widest text-lucrei-textMuted" numberOfLines={1}>
        {label}
      </Text>
      <Text
        className={`mt-2 font-display text-2xl font-bold ${gold ? 'text-lucrei-gold' : 'text-lucrei-text'}`}
        numberOfLines={1}
        adjustsFontSizeToFit>
        {value}
      </Text>
    </GlassCard>
  );
}

// Linha de tabela (rótulo à esquerda, número em negrito à direita) com fio
// divisório em cima - menos na primeira.
function MetricRow({ label, value, first = false }: { label: string; value: string; first?: boolean }) {
  const Colors = useColors();
  return (
    <View
      className="flex-row items-center justify-between gap-3 py-3"
      style={first ? undefined : { borderTopWidth: 1, borderTopColor: `${Colors.text}14` }}>
      <Text className="flex-1 text-sm text-lucrei-textMuted">{label}</Text>
      <Text className="text-sm font-bold text-lucrei-text">{value}</Text>
    </View>
  );
}

// Pílula de status clicável (Enviado/Pendente, Ativo/Inativo): verde quando
// ligado, neutra quando não.
function StatusPill({ on, label, onPress }: { on: boolean; label: string; onPress: () => void }) {
  const Colors = useColors();
  const ink = on ? Colors.success : Colors.textMuted;
  return (
    <Pressable
      onPress={onPress}
      hitSlop={8}
      className="flex-row items-center gap-1.5 rounded-full border px-2.5 py-1"
      style={{
        borderColor: on ? `${Colors.success}66` : `${Colors.text}1F`,
        backgroundColor: on ? `${Colors.success}24` : `${Colors.surfaceAlt}99`,
      }}>
      <View className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: ink }} />
      <Text className="text-[11px] font-bold" style={{ color: ink }}>
        {label}
      </Text>
    </Pressable>
  );
}

const DAY_MS = 24 * 60 * 60 * 1000;
const shortDateFormatter = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit' });

function daysUntil(iso: string) {
  return Math.ceil((new Date(iso).getTime() - Date.now()) / DAY_MS);
}

// Quanto falta pro plano expirar (pedido do Filipe, 01/12/2026) - ordem de
// prioridade: aviso de vencimento em andamento > teste grátis > fim do mês
// pago. Cores: dourado = atenção (aviso/perto de vencer), vermelho = vencido.
function PlanExpiryLine({ user }: { user: AdminUser }) {
  const Colors = useColors();
  let text: string;
  let color = Colors.textMuted;

  if (user.paymentDueAt && user.subscriptionStatus === 'active') {
    const d = daysUntil(user.paymentDueAt);
    text = `Mês vencido · prazo pra pagar até ${shortDateFormatter.format(new Date(user.paymentDueAt))} (${d <= 0 ? 'hoje' : `faltam ${d} dia(s)`})`;
    color = Colors.gold;
  } else if (user.subscriptionStatus === 'trialing' && user.trialEndsAt) {
    const d = daysUntil(user.trialEndsAt);
    text =
      d > 0
        ? `Teste grátis termina em ${d} dia(s) (${shortDateFormatter.format(new Date(user.trialEndsAt))})`
        : `Teste grátis terminou em ${shortDateFormatter.format(new Date(user.trialEndsAt))}`;
    color = d <= 3 ? Colors.gold : Colors.textMuted;
  } else if (user.paidUntil) {
    const d = daysUntil(user.paidUntil);
    const date = shortDateFormatter.format(new Date(user.paidUntil));
    if (d > 0) {
      text = `Plano pago até ${date} · expira em ${d} dia(s)`;
      color = d <= 3 ? Colors.gold : Colors.success;
    } else {
      text = `Mês pago venceu em ${date} (há ${Math.abs(d)} dia(s))`;
      color = Colors.danger;
    }
  } else if (user.subscriptionStatus === 'past_due') {
    text = 'Pagamento em atraso';
    color = Colors.danger;
  } else {
    text = 'Sem assinatura paga';
  }

  if (user.subscriptionStatus === 'past_due' && user.paidUntil) {
    text += ' · em atraso';
    color = Colors.danger;
  }

  return (
    <Text className="mt-1 text-xs font-semibold" style={{ color }}>
      {text}
    </Text>
  );
}

// Quadradinho com ícone à esquerda de cada linha de lista.
function RowIcon({ name, color }: { name: keyof typeof Ionicons.glyphMap; color: string }) {
  return (
    <View className="h-9 w-9 items-center justify-center rounded-xl" style={{ backgroundColor: `${color}1F` }}>
      <Ionicons name={name} size={17} color={color} />
    </View>
  );
}

// Mesmo form serve pra criar e editar - "editing" presente muda o texto do
// botão e reseta os campos quando o alvo muda (ex: trocar de "Editar" num
// card pra outro sem fechar o form antes).
function AnnouncementForm({
  editing,
  onSubmit,
  onCancel,
}: {
  editing: Announcement | null;
  onSubmit: (input: AnnouncementInput) => Promise<void>;
  onCancel: () => void;
}) {
  const [title, setTitle] = useState(editing?.title ?? '');
  const [body, setBody] = useState(editing?.body ?? '');
  const [imageUrl, setImageUrl] = useState(editing?.imageUrl ?? '');
  const [linkUrl, setLinkUrl] = useState(editing?.linkUrl ?? '');
  const [position, setPosition] = useState(String(editing?.position ?? 0));
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    setTitle(editing?.title ?? '');
    setBody(editing?.body ?? '');
    setImageUrl(editing?.imageUrl ?? '');
    setLinkUrl(editing?.linkUrl ?? '');
    setPosition(String(editing?.position ?? 0));
  }, [editing]);

  const canSubmit = title.trim().length > 0 && body.trim().length > 0;

  async function handleSubmit() {
    if (!canSubmit) return;
    setSubmitting(true);
    try {
      await onSubmit({
        title: title.trim(),
        body: body.trim(),
        imageUrl: imageUrl.trim() || null,
        linkUrl: linkUrl.trim() || null,
        position: Number(position) || 0,
      });
      if (!editing) {
        setTitle('');
        setBody('');
        setImageUrl('');
        setLinkUrl('');
        setPosition('0');
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <GlassCard className="p-4" borderRadius={16}>
      <Text className="mb-3 font-display text-base font-bold text-lucrei-text">
        {editing ? 'Editar aviso' : 'Novo aviso'}
      </Text>
      <TextField label="Título" value={title} onChangeText={setTitle} compact />
      <TextField label="Texto" value={body} onChangeText={setBody} multiline numberOfLines={3} compact />
      <TextField label="Imagem (URL, opcional)" value={imageUrl} onChangeText={setImageUrl} compact />
      <TextField label="Link (URL, opcional)" value={linkUrl} onChangeText={setLinkUrl} compact />
      <TextField label="Posição" value={position} onChangeText={setPosition} keyboardType="numeric" compact />
      <View className="mt-1 flex-row gap-2">
        <Button
          label={editing ? 'Salvar' : 'Adicionar'}
          onPress={handleSubmit}
          disabled={!canSubmit || submitting}
          loading={submitting}
          className="flex-1"
        />
        {editing && <Button label="Cancelar" onPress={onCancel} variant="secondary" fullWidth={false} />}
      </View>
    </GlassCard>
  );
}

// Rota solta (não aparece na barra de navegação - ver app-tabs.tsx) só pra
// quem o backend reconhece via ADMIN_EMAILS. O app nem tenta esconder isso
// com base em quem está logado - a segurança de verdade é a checagem no
// servidor; aqui só trata o 403 de forma amigável em vez de tela quebrada.
export default function AdminScreen() {
  const { state } = useAuth();
  const Colors = useColors();
  const token = state.status === 'authenticated' ? state.token : null;
  const [section, setSection] = useState<Section>('metrics');
  const [loading, setLoading] = useState(true);
  const [forbidden, setForbidden] = useState(false);
  const [metrics, setMetrics] = useState<AdminMetrics | null>(null);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [claims, setClaims] = useState<AdminRewardClaim[]>([]);
  const [issues, setIssues] = useState<AdminSyncIssue[]>([]);
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [editingAnnouncement, setEditingAnnouncement] = useState<Announcement | null>(null);

  useHideTabBarWhile(true);

  useEffect(() => {
    if (!token) return;
    setLoading(true);
    setForbidden(false);
    Promise.all([
      getAdminMetrics(token),
      getAdminUsers(token),
      getAdminRewardClaims(token),
      getAdminSyncIssues(token),
      getAdminAnnouncements(token),
    ])
      .then(([m, u, c, i, a]) => {
        setMetrics(m);
        setUsers(u);
        setClaims(c);
        setIssues(i);
        setAnnouncements(a);
      })
      .catch(() => setForbidden(true))
      .finally(() => setLoading(false));
  }, [token]);

  function reportAnnouncementError(err: unknown) {
    showAlert('Não deu certo', err instanceof ApiError ? err.message : 'Algo deu errado. Tente novamente.');
  }

  async function handleCreateAnnouncement(input: AnnouncementInput) {
    if (!token) return;
    try {
      const created = await createAdminAnnouncement(token, input);
      setAnnouncements((prev) => [...prev, created].sort((a, b) => a.position - b.position));
    } catch (err) {
      reportAnnouncementError(err);
    }
  }

  async function handleUpdateAnnouncement(id: string, input: Partial<AnnouncementInput>) {
    if (!token) return;
    try {
      const updated = await updateAdminAnnouncement(token, id, input);
      setAnnouncements((prev) => prev.map((a) => (a.id === id ? updated : a)).sort((a, b) => a.position - b.position));
      setEditingAnnouncement(null);
    } catch (err) {
      reportAnnouncementError(err);
    }
  }

  async function handleToggleAnnouncementActive(announcement: Announcement) {
    if (!token) return;
    const next = !announcement.active;
    setAnnouncements((prev) => prev.map((a) => (a.id === announcement.id ? { ...a, active: next } : a)));
    try {
      await updateAdminAnnouncement(token, announcement.id, { active: next });
    } catch (err) {
      setAnnouncements((prev) => prev.map((a) => (a.id === announcement.id ? announcement : a)));
      reportAnnouncementError(err);
    }
  }

  async function handleDeleteAnnouncement(id: string) {
    if (!token) return;
    const prev = announcements;
    setAnnouncements((p) => p.filter((a) => a.id !== id));
    try {
      await deleteAdminAnnouncement(token, id);
    } catch (err) {
      setAnnouncements(prev);
      reportAnnouncementError(err);
    }
  }

  async function toggleFulfilled(claim: AdminRewardClaim) {
    if (!token) return;
    const next = !claim.fulfilledAt;
    const nowIso = new Date().toISOString();
    setClaims((prev) => prev.map((c) => (c.id === claim.id ? { ...c, fulfilledAt: next ? nowIso : null } : c)));
    try {
      await setAdminRewardClaimFulfilled(token, claim.id, next);
    } catch {
      setClaims((prev) => prev.map((c) => (c.id === claim.id ? claim : c)));
    }
  }

  if (!token) {
    return (
      <Screen>
        <Text className="text-sm text-lucrei-textMuted">Faça login pra continuar.</Text>
      </Screen>
    );
  }

  if (forbidden) {
    return (
      <Screen>
        <View className="flex-1 items-center justify-center pb-16">
          <View
            className="h-20 w-20 items-center justify-center rounded-full"
            style={{ backgroundColor: `${Colors.gold}1F`, borderWidth: 1, borderColor: `${Colors.gold}40` }}>
            <Ionicons name="lock-closed-outline" size={32} color={Colors.gold} />
          </View>
          <Text className="mt-5 font-display text-xl font-bold text-lucrei-text">Sem acesso</Text>
          <Text className="mt-2 text-center text-sm text-lucrei-textMuted">Essa conta não tem permissão de admin.</Text>
        </View>
      </Screen>
    );
  }

  const hairline = `${Colors.text}14`;
  const metricRows = metrics
    ? [
        ...metrics.usersByStatus.map((s) => ({ key: `status-${s.status}`, label: `Contas: ${s.status}`, value: String(s.count) })),
        ...metrics.shopsByProvider.map((s) => ({ key: `provider-${s.provider}`, label: `Lojas: ${s.provider}`, value: String(s.count) })),
      ]
    : [];

  return (
    <Screen>
      <PageHeader title="Admin" />

      <View
        className="mt-4 flex-row flex-wrap gap-1 self-start rounded-2xl border p-1.5"
        style={{ borderColor: `${Colors.text}1F`, backgroundColor: `${Colors.surfaceAlt}99` }}>
        {SECTIONS.map(([key, label]) => (
          <Pressable
            key={key}
            onPress={() => setSection(key)}
            className="rounded-xl px-3.5 py-2"
            style={{ backgroundColor: section === key ? Colors.gold : 'transparent' }}>
            <Text
              className={`text-xs ${section === key ? 'font-bold' : 'font-medium'}`}
              style={{ color: section === key ? Colors.onGold : Colors.textMuted }}>
              {label}
            </Text>
          </Pressable>
        ))}
      </View>

      {loading ? (
        <View className="mt-10 items-center">
          <ActivityIndicator color={Colors.gold} />
        </View>
      ) : (
        <ScrollView className="mt-5" contentContainerClassName="gap-2.5 pb-10" contentContainerStyle={webCapWidth()}>
          {/* key={section}: a entrada suave toca de novo a cada troca de aba. */}
          <Reveal key={section}>
          <View className="gap-2.5">
          {section === 'metrics' && metrics && (
            <>
              <View className="flex-row flex-wrap gap-2.5">
                <KpiTile label="Total de contas" value={String(metrics.totalUsers)} />
                <KpiTile label="Assinaturas ativas" value={String(metrics.activeSubscriptions)} />
                <KpiTile label="MRR estimado" value={formatBRL(metrics.mrrEstimate)} gold />
              </View>
              {metricRows.length > 0 && (
                <GlassCard className="px-4 py-1" borderRadius={16}>
                  {metricRows.map((row, index) => (
                    <MetricRow key={row.key} label={row.label} value={row.value} first={index === 0} />
                  ))}
                </GlassCard>
              )}
            </>
          )}

          {section === 'users' &&
            (users.length === 0 ? (
              <Text className="text-sm text-lucrei-textMuted">Nenhuma conta.</Text>
            ) : (
              <GlassCard borderRadius={16}>
                {users.map((u, index) => (
                  <View
                    key={u.id}
                    className="flex-row items-start gap-3 px-4 py-3"
                    style={index === 0 ? undefined : { borderTopWidth: 1, borderTopColor: hairline }}>
                    <RowIcon name="person-outline" color={Colors.gold} />
                    <View className="flex-1">
                      <Text className="text-sm font-semibold text-lucrei-text">{u.email}</Text>
                      <Text className="mt-1 text-xs text-lucrei-textMuted">
                        {u.name ?? '(sem nome)'} · {u.subscriptionStatus} · {u.planName ?? 'sem plano'} · {u.shopsCount} loja(s)
                      </Text>
                      <Text className="mt-1 text-xs text-lucrei-textMuted" selectable>
                        WhatsApp: {u.phone ? formatPhone(u.phone) : '—'}
                      </Text>
                      <PlanExpiryLine user={u} />
                      <Text className="mt-1 text-[11px] text-lucrei-textMuted">
                        entrou em {dateFormatter.format(new Date(u.createdAt))}
                      </Text>
                    </View>
                  </View>
                ))}
              </GlassCard>
            ))}

          {section === 'rewards' &&
            (claims.length === 0 ? (
              <Text className="text-sm text-lucrei-textMuted">Nenhum resgate.</Text>
            ) : (
              <GlassCard borderRadius={16}>
                {claims.map((c, index) => (
                  <View
                    key={c.id}
                    className="flex-row items-start gap-3 px-4 py-3"
                    style={index === 0 ? undefined : { borderTopWidth: 1, borderTopColor: hairline }}>
                    <RowIcon name="gift-outline" color={Colors.gold} />
                    <View className="flex-1">
                      <View className="flex-row items-center justify-between gap-2">
                        <Text className="flex-1 text-sm font-semibold text-lucrei-text">
                          {formatBRL(c.tierThreshold)} · {c.userEmail}
                        </Text>
                        <StatusPill
                          on={Boolean(c.fulfilledAt)}
                          label={c.fulfilledAt ? 'Enviado' : 'Pendente'}
                          onPress={() => toggleFulfilled(c)}
                        />
                      </View>
                      <Text className="mt-1 text-xs text-lucrei-textMuted">{c.fullName} · {c.phone ?? 'sem telefone'}</Text>
                      <Text className="mt-1 text-xs text-lucrei-textMuted">
                        {c.addressLine}, {c.city} - {c.state}, {c.zipCode}
                      </Text>
                    </View>
                  </View>
                ))}
              </GlassCard>
            ))}

          {section === 'sync' &&
            (issues.length === 0 ? (
              <Text className="text-sm text-lucrei-textMuted">Nenhum problema de sincronização agora.</Text>
            ) : (
              <GlassCard borderRadius={16} style={{ borderColor: `${Colors.danger}80` }}>
                {issues.map((i, index) => (
                  <View
                    key={i.shopId}
                    className="flex-row items-start gap-3 px-4 py-3"
                    style={index === 0 ? undefined : { borderTopWidth: 1, borderTopColor: `${Colors.danger}33` }}>
                    <RowIcon name="alert-circle-outline" color={Colors.danger} />
                    <View className="flex-1">
                      <Text className="text-sm font-semibold text-lucrei-text">
                        {i.shopName} ({marketplaceLabel(i.provider)}) · {i.userEmail}
                      </Text>
                      <Text className="mt-1 text-xs text-lucrei-textMuted">
                        sync: {i.syncStatus ?? '—'}
                        {i.syncError ? ` (${i.syncError})` : ''}
                      </Text>
                      <Text className="mt-1 text-xs text-lucrei-textMuted">
                        backfill: {i.historyBackfillStatus ?? '—'}
                        {i.historyBackfillError ? ` (${i.historyBackfillError})` : ''}
                      </Text>
                    </View>
                  </View>
                ))}
              </GlassCard>
            ))}

          {section === 'announcements' && (
            <>
              <AnnouncementForm
                editing={editingAnnouncement}
                onCancel={() => setEditingAnnouncement(null)}
                onSubmit={(input) =>
                  editingAnnouncement
                    ? handleUpdateAnnouncement(editingAnnouncement.id, input)
                    : handleCreateAnnouncement(input)
                }
              />
              {announcements.length === 0 ? (
                <Text className="text-sm text-lucrei-textMuted">Nenhum aviso cadastrado.</Text>
              ) : (
                <GlassCard borderRadius={16}>
                  {announcements.map((a, index) => (
                    <View
                      key={a.id}
                      className="px-4 py-3.5"
                      style={index === 0 ? undefined : { borderTopWidth: 1, borderTopColor: hairline }}>
                      <View className="flex-row items-start justify-between gap-2">
                        <Text className="flex-1 text-sm font-semibold text-lucrei-text">
                          {a.position} · {a.title}
                        </Text>
                        <StatusPill
                          on={a.active}
                          label={a.active ? 'Ativo' : 'Inativo'}
                          onPress={() => handleToggleAnnouncementActive(a)}
                        />
                      </View>
                      <Text className="mt-1 text-xs leading-4 text-lucrei-textMuted">{a.body}</Text>
                      <View className="mt-3 flex-row gap-2">
                        <Button
                          label="Editar"
                          onPress={() => setEditingAnnouncement(a)}
                          variant="outline"
                          size="sm"
                          icon="create-outline"
                          fullWidth={false}
                        />
                        <Button
                          label="Excluir"
                          onPress={() => handleDeleteAnnouncement(a.id)}
                          variant="danger"
                          size="sm"
                          icon="trash-outline"
                          fullWidth={false}
                        />
                      </View>
                    </View>
                  ))}
                </GlassCard>
              )}
            </>
          )}
          </View>
          </Reveal>
        </ScrollView>
      )}
    </Screen>
  );
}
