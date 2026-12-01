import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import {
  BackHandler,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  View,
} from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Text, TextInput } from '@/components/text';
import { Button } from '@/components/button';
import { GlassCard } from '@/components/glass-card';
import { MarketplaceBadge } from '@/components/marketplace-badge';
import { PageHeader, SectionTitle } from '@/components/page-header';
import { Reveal } from '@/components/reveal';
import { Screen } from '@/components/screen';
import { ToastBanner, useToast } from '@/components/toast';
import { ShopIfoodCommissionField } from '@/components/shop-ifood-commission-field';
import { ShopTaxRateField } from '@/components/shop-tax-rate-field';
import { marketplaceLabel } from '@/lib/marketplace';
import { API_URL, disconnectShop, getDailyGoalSuggestion, type AuthUser, type Shop } from '@/lib/api';
import { showAlert } from '@/lib/alert';
import { APPLE_FREE_TRIAL_LABEL } from '@/lib/apple-iap';
import { useAuth } from '@/lib/auth';
import { formatPhone, maskPhoneInput, normalizePhone, PHONE_INVALID_MESSAGE, PHONE_PLACEHOLDER, PHONE_REQUIRED } from '@/lib/phone';
import { fullscreenOverlayStyle, useIsDesktopWeb, useModalPresentation, webCapWidth } from '@/lib/responsive';
import { useSelectedShop } from '@/lib/selected-shop';
import { useHideTabBarWhile } from '@/lib/tab-bar-visibility';
import { useAppTheme, useColors, type ThemePreference } from '@/lib/theme';

const SUPPORT_EMAIL = 'suporte@lucreiapp.com';
// Formato wa.me: código do país (55) + DDD + número, só dígitos.
const SUPPORT_WHATSAPP = '5511968575255';

// Campo de formulário padrão dos modais desta tela (ver DESIGN.md): rótulo
// pequeno em caixa alta e input de vidro. Só aparência - cada campo continua
// com o próprio value/onChangeText.
const FIELD_LABEL_CLASS = 'mb-2 text-xs font-semibold uppercase tracking-wider text-lucrei-textMuted';
const FIELD_INPUT_CLASS = 'rounded-2xl border px-4 text-sm text-lucrei-text';
function fieldInputStyle(Colors: ReturnType<typeof useColors>) {
  return { height: 48, borderColor: `${Colors.text}1F`, backgroundColor: `${Colors.surfaceAlt}99` };
}

const FAQ_ITEMS: { question: string; answer: string }[] = [
  {
    question: 'Como o Lucrei calcula meu lucro?',
    answer:
      'Pegamos o valor de repasse real da Shopee (depois de frete, comissão e taxas) e descontamos o custo do produto que você cadastrou. Pedidos sem custo cadastrado aparecem separados, sem entrar no total, pra não inflar o número.',
  },
  {
    question: 'Por que um pedido está sem lucro calculado?',
    answer:
      'Provavelmente o produto daquele pedido ainda não tem custo cadastrado. Cadastre o custo em Produtos e o pedido é recalculado automaticamente.',
  },
  {
    question: 'Posso conectar mais de uma loja Shopee?',
    answer: 'Sim. Em Início, toque em "Conectar outra loja" e escolha entre suas lojas pelo seletor no topo da tela.',
  },
  // No iOS o teste grátis é a oferta introdutória da App Store (14 dias, só
  // no Start mensal, uma vez por Apple ID) e o cancelamento é pelo Ajustes -
  // o texto do teste próprio do Lucrei (15 dias, por loja) no iOS foi parte
  // da reprovação na App Review (guideline 3.1.2(c)).
  Platform.OS === 'ios'
    ? {
        question: `Como funciona o teste grátis de ${APPLE_FREE_TRIAL_LABEL}?`,
        answer: `O plano Start mensal inclui ${APPLE_FREE_TRIAL_LABEL} grátis para quem ainda não usou o teste nesse Apple ID. Ao fim do teste, a assinatura mensal é cobrada automaticamente na sua conta Apple, a menos que você cancele pelo menos 24 horas antes.`,
      }
    : {
        question: 'Como funciona o teste grátis de 15 dias?',
        answer:
          'O plano Start mensal inclui 15 dias grátis, um por loja. Depois do período de teste (ou se você já usou o teste com essa loja antes), a cobrança mensal começa a valer.',
      },
  Platform.OS === 'ios'
    ? {
        question: 'Como cancelo minha assinatura?',
        answer:
          'Assinaturas feitas pela App Store são canceladas no iPhone, em Ajustes > seu nome > Assinaturas. Você mantém acesso até o fim do período já pago.',
      }
    : {
        question: 'Como cancelo minha assinatura?',
        answer: 'Em Configurações, na seção do seu plano, toque em "Cancelar plano". Você mantém acesso até o fim do período já pago.',
      },
];

function HelpSection() {
  const Colors = useColors();
  const { state } = useAuth();
  const [openFaq, setOpenFaq] = useState<number | null>(null);

  function openWhatsApp() {
    const email = state.status === 'authenticated' ? state.user.email : '';
    // E-mail da conta já vai na mensagem pra identificar quem é na hora, sem
    // precisar perguntar - mesma ideia que já valeu pra pergunta sobre o
    // link de WhatsApp lá atrás.
    const text = `Olá! Preciso de ajuda no Lucrei.${email ? ` Minha conta: ${email}` : ''}`;
    Linking.openURL(`https://wa.me/${SUPPORT_WHATSAPP}?text=${encodeURIComponent(text)}`);
  }

  return (
    <View>
      <Text className="mb-4 text-sm leading-5 text-lucrei-textMuted">
        Dúvidas mais comuns. Se não encontrar o que precisa, fale direto com a gente.
      </Text>
      <GlassCard borderRadius={16}>
        {FAQ_ITEMS.map((item, index) => {
          const open = openFaq === index;
          return (
            <Pressable
              key={item.question}
              onPress={() => setOpenFaq(open ? null : index)}
              className="px-4 py-3.5"
              style={index > 0 ? { borderTopWidth: 1, borderTopColor: `${Colors.text}14` } : undefined}>
              <View className="flex-row items-center justify-between gap-3">
                <Text className={`flex-1 text-sm leading-5 text-lucrei-text ${open ? 'font-bold' : 'font-semibold'}`}>
                  {item.question}
                </Text>
                <View
                  className="h-7 w-7 items-center justify-center rounded-full"
                  style={{ backgroundColor: open ? `${Colors.gold}26` : `${Colors.surfaceAlt}99` }}>
                  <Ionicons
                    name={open ? 'chevron-up' : 'chevron-down'}
                    size={15}
                    color={open ? Colors.gold : Colors.textMuted}
                  />
                </View>
              </View>
              {open && <Text className="mt-2.5 text-[13px] leading-5 text-lucrei-textMuted">{item.answer}</Text>}
            </Pressable>
          );
        })}
      </GlassCard>
      <Button label="Falar no WhatsApp" icon="logo-whatsapp" onPress={openWhatsApp} className="mt-5" />
      <Button
        label="Ou por e-mail"
        icon="mail-outline"
        variant="secondary"
        onPress={() => Linking.openURL(`mailto:${SUPPORT_EMAIL}`)}
        className="mt-2.5"
      />
    </View>
  );
}

const dateFormatter = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });

const STATUS_LABEL: Record<AuthUser['subscriptionStatus'], string> = {
  trialing: 'Em teste',
  active: 'Ativo',
  past_due: 'Pagamento pendente',
  canceled: 'Cancelado',
};

type MenuKey = 'name' | 'phone' | 'password' | 'shops' | 'dailyGoal' | 'help' | 'deleteAccount' | null;

function PlanSection({ user }: { user: AuthUser }) {
  const router = useRouter();
  const { cancelPlan } = useAuth();
  const Colors = useColors();
  const [canceling, setCanceling] = useState(false);

  const isCanceled = user.subscriptionStatus === 'canceled';
  const isTrialing = user.subscriptionStatus === 'trialing';

  function confirmCancel() {
    // Cancelar durante o teste é diferente de cancelar um plano pago: o
    // teste é só uma vez por loja pra sempre (regra pra impedir reiniciar
    // teste trocando de conta), então encerrar cedo é uma decisão
    // permanente sem nenhum benefício - a mensagem genérica de "pode
    // assinar de novo quando quiser" escondia isso.
    showAlert(
      isTrialing ? 'Encerrar o teste grátis?' : 'Cancelar plano?',
      isTrialing
        ? 'Você perde o acesso na hora, antes do fim previsto do teste. Como o teste grátis vale só uma vez por loja, depois de encerrado você não pode testar de novo - só assinar direto.'
        : 'Você perde acesso aos recursos do plano ao final do período atual. Você pode assinar novamente quando quiser.',
      [
        { text: 'Voltar', style: 'cancel' },
        { text: isTrialing ? 'Encerrar teste' : 'Cancelar plano', style: 'destructive', onPress: handleCancel },
      ]
    );
  }

  async function handleCancel() {
    setCanceling(true);
    const result = await cancelPlan();
    setCanceling(false);
    if (!result.ok) {
      showAlert('Erro', result.message);
    }
  }

  // Cor do selo de status: verde = em dia, vermelho = pagamento pendente;
  // teste e cancelado ficam neutros (dourado nunca é cor de status).
  const statusColor =
    user.subscriptionStatus === 'active'
      ? Colors.success
      : user.subscriptionStatus === 'past_due'
        ? Colors.danger
        : Colors.textMuted;
  const upgradeLabel = user.plan ? 'Fazer upgrade' : 'Ver planos';
  const cancelLabel = isTrialing ? 'Encerrar teste' : 'Cancelar plano';

  return (
    <GlassCard className="mt-3 p-5" tone="gold">
      <View className="flex-row items-center gap-3">
        <View
          className="h-11 w-11 items-center justify-center rounded-2xl"
          style={{ backgroundColor: `${Colors.gold}26` }}>
          <Ionicons name="diamond-outline" size={20} color={Colors.gold} />
        </View>
        <View className="flex-1">
          <Text className="font-display text-lg font-bold leading-6 text-lucrei-text">
            {user.plan ? `Plano ${user.plan.name}` : 'Nenhum plano ativo'}
          </Text>
          {user.subscriptionStatus === 'trialing' && user.trialEndsAt && (
            <Text className="mt-0.5 text-xs text-lucrei-textMuted">
              Teste grátis até {dateFormatter.format(new Date(user.trialEndsAt))}
            </Text>
          )}
        </View>
        <View
          className="flex-row items-center gap-1.5 rounded-full px-2.5 py-1"
          style={{ backgroundColor: `${statusColor}24` }}>
          <View className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: statusColor }} />
          <Text className="text-[11px] font-bold" style={{ color: statusColor }}>
            {STATUS_LABEL[user.subscriptionStatus]}
          </Text>
        </View>
      </View>

      {/* Rótulos como filho do Button (sem numberOfLines): em tela estreita
          os dois botões lado a lado ficam apertados, e quebrar em duas
          linhas é melhor que cortar o texto com "...". */}
      <View className="mt-4 flex-row gap-2.5">
        <Button label={upgradeLabel} onPress={() => router.push('/planos')} className="flex-1">
          <Text className="shrink text-center text-sm font-bold leading-[18px]" style={{ color: Colors.onGold }}>
            {upgradeLabel}
          </Text>
        </Button>
        {user.plan && !isCanceled && (
          <Button
            label={cancelLabel}
            variant="danger"
            onPress={confirmCancel}
            disabled={canceling}
            loading={canceling}
            className="flex-1">
            <Text className="shrink text-center text-sm font-bold leading-[18px]" style={{ color: Colors.danger }}>
              {cancelLabel}
            </Text>
          </Button>
        )}
      </View>
    </GlassCard>
  );
}

function SettingsModal({
  title,
  visible,
  onClose,
  children,
  desktopMaxWidth,
}: {
  title: string;
  visible: boolean;
  onClose: () => void;
  children: React.ReactNode;
  // Sobrepõe a largura padrão (480px) no desktop web - "Lojas conectadas"
  // cresce em lista (mais lojas, mais marketplaces) e ficava apertada
  // demais nessa largura fixa pensada pra formulários curtos (nome, senha).
  desktopMaxWidth?: number;
}) {
  const Colors = useColors();
  // Diálogo centralizado sempre, mesmo em celular - bottom sheet ficava
  // colado embaixo e cortado pela altura da tela pra formulário curto
  // (reportado ao vivo com print, "Alterar nome" cortado).
  const modal = useModalPresentation(true);
  const panelWidthStyle =
    modal.isDesktop && desktopMaxWidth ? { ...modal.panelWidthStyle, maxWidth: desktopMaxWidth } : modal.panelWidthStyle;

  // Um <Modal> nativo é uma janela Android separada que não participa do
  // resize da Activity quando o teclado abre - por isso KeyboardAvoidingView
  // não tinha efeito nenhum aqui dentro. Renderiza como overlay normal na
  // própria árvore da tela em vez disso, herdando o resize nativo que já
  // funciona no resto do app.
  useEffect(() => {
    if (!visible || Platform.OS !== 'android') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onClose();
      return true;
    });
    return () => sub.remove();
  }, [visible, onClose]);

  if (!visible) return null;

  return (
    <View style={fullscreenOverlayStyle} className={`${modal.overlayClassName} ${modal.overlayBgClassName}`}>
      {/* No desktop web, o overlay centraliza com "items-center justify-center" -
          sem largura própria aqui, o KeyboardAvoidingView (um View comum na
          web) encolhia pro conteúdo mínimo ANTES do SafeAreaView de dentro
          conseguir aplicar "width: 100%" (100% de uma caixa já encolhida,
          não da tela) - por isso os modais de formulário curto (nome, senha)
          apareciam bem mais estreitos que os 480px esperados, com campo
          cortado e scroll interno desnecessário. */}
      {/* No desktop o container precisa ter altura total, senão o maxHeight
          em % do painel não tem base e o modal fica espremido num bloco
          pequeno com scroll interno (o que aparecia como caixa cortada). */}
      <KeyboardAvoidingView
        behavior="padding"
        style={modal.isDesktop ? { ...panelWidthStyle, height: '100%', justifyContent: 'center' } : panelWidthStyle}>
        <SafeAreaView edges={['bottom']} style={{ maxHeight: '85%', ...panelWidthStyle }} className={`${modal.panelClassName} bg-lucrei-bg`}>
          <View
            className="flex-row items-center justify-between gap-3 border-b px-5 py-4"
            style={{ borderColor: `${Colors.text}14` }}>
            <Text className="flex-1 font-display text-lg font-bold text-lucrei-text">{title}</Text>
            <Pressable
              onPress={onClose}
              hitSlop={8}
              className="h-9 w-9 items-center justify-center rounded-full border"
              style={{ borderColor: `${Colors.text}1F`, backgroundColor: `${Colors.surfaceAlt}99` }}>
              <Ionicons name="close" size={18} color={Colors.text} />
            </Pressable>
          </View>
          <ScrollView style={{ flexShrink: 1 }} contentContainerClassName="p-5">
            {children}
          </ScrollView>
        </SafeAreaView>
      </KeyboardAvoidingView>
    </View>
  );
}

// Linha de menu dentro de um GlassCard de grupo. `last` tira a divisória da
// última linha do grupo.
function MenuRow({
  icon,
  label,
  onPress,
  value,
  last = false,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
  // Valor atual mostrado à direita (ex: o WhatsApp salvo).
  value?: string;
  last?: boolean;
}) {
  const Colors = useColors();
  return (
    <Pressable
      onPress={onPress}
      className="flex-row items-center gap-3 px-4"
      style={{ minHeight: 60, borderBottomWidth: last ? 0 : 1, borderBottomColor: `${Colors.text}14` }}>
      <View
        className="h-9 w-9 items-center justify-center rounded-xl"
        style={{ backgroundColor: `${Colors.gold}1F` }}>
        <Ionicons name={icon} size={17} color={Colors.gold} />
      </View>
      <Text className="flex-1 text-sm font-semibold text-lucrei-text">{label}</Text>
      {value ? (
        <Text className="text-sm text-lucrei-textMuted" numberOfLines={1}>
          {value}
        </Text>
      ) : null}
      <Ionicons name="chevron-forward" size={16} color={Colors.textMuted} />
    </Pressable>
  );
}

function NameField() {
  const { state, updateName } = useAuth();
  const Colors = useColors();
  const currentName = state.status === 'authenticated' ? state.user.name : '';
  const [name, setName] = useState(currentName);
  const [saving, setSaving] = useState(false);
  const { toast, opacity, show } = useToast();

  const dirty = name.trim() !== currentName && name.trim().length > 0;

  async function handleSave() {
    setSaving(true);
    const result = await updateName(name.trim());
    setSaving(false);
    if (result.ok) {
      show({ title: 'Nome atualizado', message: 'Seu nome foi salvo com sucesso.', tone: 'success' });
    } else {
      show({ title: 'Não foi possível salvar', message: result.message, tone: 'error' });
    }
  }

  return (
    <View>
      <ToastBanner toast={toast} opacity={opacity} />
      <Text className={FIELD_LABEL_CLASS}>Nome</Text>
      <View className="flex-row items-center gap-2">
        <TextInput
          value={name}
          onChangeText={setName}
          className={`flex-1 ${FIELD_INPUT_CLASS}`}
          style={fieldInputStyle(Colors)}
        />
        <Button label="Salvar" fullWidth={false} onPress={handleSave} disabled={!dirty || saving} loading={saving}>
          <Ionicons name="checkmark" size={20} color={Colors.onGold} />
        </Button>
      </View>
      {state.status === 'authenticated' && (
        <Text className="mt-3 text-xs text-lucrei-textMuted">{state.user.email}</Text>
      )}
    </View>
  );
}

// WhatsApp da conta - obrigatório na web/Android (o PhoneRequiredGate já
// garante que existe), opcional no iOS (ver PHONE_REQUIRED), onde dá pra
// salvar vazio pra apagar.
function PhoneField() {
  const { state, updatePhone } = useAuth();
  const Colors = useColors();
  const currentPhone = state.status === 'authenticated' ? state.user.phone : null;
  const [phone, setPhone] = useState(formatPhone(currentPhone));
  const [saving, setSaving] = useState(false);
  const { toast, opacity, show } = useToast();

  const normalized = normalizePhone(phone);
  const clearing = !PHONE_REQUIRED && phone.trim() === '';
  const invalid = phone.trim() !== '' && !normalized;
  const dirty = clearing ? currentPhone !== null : normalized !== null && normalized !== currentPhone;

  async function handleSave() {
    setSaving(true);
    const result = await updatePhone(clearing ? null : normalized);
    setSaving(false);
    if (result.ok) {
      show({ title: 'WhatsApp atualizado', message: 'Seu número foi salvo com sucesso.', tone: 'success' });
    } else {
      show({ title: 'Não foi possível salvar', message: result.message, tone: 'error' });
    }
  }

  return (
    <View>
      <ToastBanner toast={toast} opacity={opacity} />
      <Text className={FIELD_LABEL_CLASS}>{PHONE_REQUIRED ? 'WhatsApp' : 'WhatsApp (opcional)'}</Text>
      <View className="flex-row items-center gap-2">
        <TextInput
          value={phone}
          onChangeText={(text) => setPhone(maskPhoneInput(text))}
          placeholder={PHONE_PLACEHOLDER}
          placeholderTextColor={`${Colors.textMuted}B3`}
          keyboardType="phone-pad"
          autoComplete="tel"
          textContentType="telephoneNumber"
          className={`flex-1 ${FIELD_INPUT_CLASS}`}
          style={fieldInputStyle(Colors)}
        />
        <Button label="Salvar" fullWidth={false} onPress={handleSave} disabled={!dirty || saving} loading={saving}>
          <Ionicons name="checkmark" size={20} color={Colors.onGold} />
        </Button>
      </View>
      {invalid ? <Text className="mt-2 text-xs text-lucrei-danger">{PHONE_INVALID_MESSAGE}</Text> : null}
      <Text className="mt-3 text-xs text-lucrei-textMuted">Usado só para avisos de pagamento e da sua conta.</Text>
    </View>
  );
}

// Formata com vírgula (padrão BR) só pra exibir/editar - a comparação e o
// envio pro backend usam Number com ponto (ver handleSave).
function formatGoalInput(value: number) {
  return value.toFixed(2).replace('.', ',');
}

function DailyGoalField() {
  const { state, updateDailyGoal } = useAuth();
  const Colors = useColors();
  const currentGoal = state.status === 'authenticated' ? state.user.dailyProfitGoal : null;
  const [goal, setGoal] = useState(currentGoal != null ? formatGoalInput(currentGoal) : '');
  const [saving, setSaving] = useState(false);
  const [loadingSuggestion, setLoadingSuggestion] = useState(currentGoal == null);
  const { toast, opacity, show } = useToast();

  // Só busca sugestão se a pessoa nunca configurou uma meta - uma meta já
  // definida não deve ser sobrescrita por um palpite calculado.
  useEffect(() => {
    if (currentGoal != null || state.status !== 'authenticated') return;
    let cancelled = false;
    getDailyGoalSuggestion(state.token)
      .then(({ suggestion }) => {
        if (!cancelled && suggestion > 0) setGoal(formatGoalInput(suggestion));
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingSuggestion(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const parsed = goal.trim() === '' ? null : Number(goal.replace(',', '.'));
  const invalid = parsed !== null && (Number.isNaN(parsed) || parsed < 0);
  const dirty = !invalid && parsed !== currentGoal;

  async function handleSave() {
    setSaving(true);
    const result = await updateDailyGoal(parsed);
    setSaving(false);
    if (result.ok) {
      show({ title: 'Meta salva', message: 'Sua meta diária de lucro foi atualizada.', tone: 'success' });
    } else {
      show({ title: 'Não foi possível salvar', message: result.message, tone: 'error' });
    }
  }

  return (
    <View>
      <ToastBanner toast={toast} opacity={opacity} />
      <Text className="mb-3 text-sm leading-5 text-lucrei-textMuted">
        Quando o lucro do dia (somando todas as suas lojas) bater esse valor, você recebe uma notificação. Deixe em
        branco pra desligar.
      </Text>
      <Text className={FIELD_LABEL_CLASS}>Meta diária de lucro (R$)</Text>
      <View className="flex-row items-center gap-2">
        <TextInput
          value={goal}
          onChangeText={setGoal}
          placeholder={loadingSuggestion ? 'Calculando sugestão...' : '0,00'}
          placeholderTextColor={Colors.textMuted}
          keyboardType="decimal-pad"
          editable={!loadingSuggestion}
          className={`flex-1 ${FIELD_INPUT_CLASS}`}
          style={fieldInputStyle(Colors)}
        />
        <Button
          label="Salvar"
          fullWidth={false}
          onPress={handleSave}
          disabled={!dirty || saving || loadingSuggestion}
          loading={saving}>
          <Ionicons name="checkmark" size={20} color={Colors.onGold} />
        </Button>
      </View>
      {invalid && <Text className="mt-2 text-xs text-lucrei-danger">Digite um valor válido ou deixe em branco.</Text>}
    </View>
  );
}

function PasswordSection() {
  const { state, changePassword } = useAuth();
  const Colors = useColors();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const { toast, opacity, show } = useToast();
  // Conta criada via Google sem senha de verdade nunca definida - não tem
  // "senha atual" pra pedir aqui (ver User.hasPassword no backend).
  const needsCurrentPassword = state.status === 'authenticated' ? state.user.hasPassword : true;

  const canSave =
    (!needsCurrentPassword || currentPassword.length > 0) && newPassword.length >= 6 && newPassword === confirmPassword;

  async function handleSave() {
    if (state.status !== 'authenticated') return;
    if (newPassword !== confirmPassword) {
      show({ title: 'Senhas não conferem', message: 'A nova senha e a confirmação precisam ser iguais.', tone: 'error' });
      return;
    }
    setSaving(true);
    const result = await changePassword(needsCurrentPassword ? currentPassword : undefined, newPassword);
    setSaving(false);
    if (result.ok) {
      show({ title: 'Senha alterada', message: 'Sua senha foi atualizada com sucesso.', tone: 'success' });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
    } else {
      show({ title: 'Não foi possível trocar a senha', message: result.message, tone: 'error' });
    }
  }

  return (
    <View>
      <ToastBanner toast={toast} opacity={opacity} />
      {needsCurrentPassword ? (
        <TextInput
          value={currentPassword}
          onChangeText={setCurrentPassword}
          placeholder="Senha atual"
          placeholderTextColor={Colors.textMuted}
          secureTextEntry
          className={`mb-2.5 ${FIELD_INPUT_CLASS}`}
          style={fieldInputStyle(Colors)}
        />
      ) : (
        <Text className="mb-3 text-[13px] leading-5 text-lucrei-textMuted">
          Sua conta usa login com Google e ainda não tem senha - defina uma abaixo.
        </Text>
      )}
      <TextInput
        value={newPassword}
        onChangeText={setNewPassword}
        placeholder="Nova senha (mín. 6 caracteres)"
        placeholderTextColor={Colors.textMuted}
        secureTextEntry
        className={`mb-2.5 ${FIELD_INPUT_CLASS}`}
        style={fieldInputStyle(Colors)}
      />
      <TextInput
        value={confirmPassword}
        onChangeText={setConfirmPassword}
        placeholder="Confirmar nova senha"
        placeholderTextColor={Colors.textMuted}
        secureTextEntry
        className={`mb-4 ${FIELD_INPUT_CLASS}`}
        style={fieldInputStyle(Colors)}
      />
      <Button label="Salvar nova senha" onPress={handleSave} disabled={!canSave || saving} loading={saving} />
    </View>
  );
}

function ShopRow({ shop, onDisconnected }: { shop: Shop; onDisconnected: () => void }) {
  const { state } = useAuth();
  const Colors = useColors();
  const [disconnecting, setDisconnecting] = useState(false);
  const active = shop.status === 'active';

  function confirmDisconnect() {
    showAlert(
      'Desconectar loja?',
      `Você pode reconectar "${shop.shopName}" a qualquer momento. Seus pedidos e produtos ficam guardados.`,
      [
        { text: 'Cancelar', style: 'cancel' },
        { text: 'Desconectar', style: 'destructive', onPress: handleDisconnect },
      ]
    );
  }

  async function handleDisconnect() {
    if (state.status !== 'authenticated') return;
    setDisconnecting(true);
    try {
      await disconnectShop(state.token, shop.id);
      onDisconnected();
    } catch {
      showAlert('Erro', 'Não foi possível desconectar a loja agora.');
    } finally {
      setDisconnecting(false);
    }
  }

  return (
    <GlassCard className="p-4" borderRadius={16}>
      <View className="flex-row items-center justify-between gap-3">
        <View className="flex-1 flex-row items-center gap-3">
          <MarketplaceBadge provider={shop.provider} size={28} />
          <View className="flex-1">
            <Text className="text-sm font-semibold text-lucrei-text" numberOfLines={1}>
              {shop.shopName}
            </Text>
            <Text className="mt-0.5 text-[11px] text-lucrei-textMuted">{marketplaceLabel(shop.provider)}</Text>
          </View>
        </View>
        <View
          className="flex-row items-center gap-1.5 rounded-full px-2.5 py-1"
          style={{ backgroundColor: active ? `${Colors.success}24` : `${Colors.textMuted}24` }}>
          <View
            className="h-1.5 w-1.5 rounded-full"
            style={{ backgroundColor: active ? Colors.success : Colors.textMuted }}
          />
          <Text className="text-[11px] font-bold" style={{ color: active ? Colors.success : Colors.textMuted }}>
            {active ? 'Ativa' : 'Desconectada'}
          </Text>
        </View>
      </View>

      {!active && (
        <Text className="mt-3 text-xs leading-[18px] text-lucrei-textMuted">
          Desconectada em {shop.disconnectedAt ? dateFormatter.format(new Date(shop.disconnectedAt)) : '—'}. Seus
          dados ficam guardados — conecte de novo na tela Início quando quiser.
        </Text>
      )}

      {active && <ShopTaxRateField shop={shop} />}
      {active && shop.provider === 'ifood' && <ShopIfoodCommissionField shop={shop} />}

      {active && (
        <View className="mt-3.5 flex-row justify-end border-t pt-3.5" style={{ borderColor: `${Colors.text}14` }}>
          <Button
            label="Desconectar"
            variant="danger"
            size="sm"
            fullWidth={false}
            onPress={confirmDisconnect}
            disabled={disconnecting}
            loading={disconnecting}
          />
        </View>
      )}
    </GlassCard>
  );
}

function ShopsList() {
  const { shops, refresh } = useSelectedShop();
  return shops.length === 0 ? (
    <Text className="text-sm text-lucrei-textMuted">Nenhuma loja conectada ainda.</Text>
  ) : (
    <View className="gap-3">
      {shops.map((shop) => (
        <ShopRow key={shop.id} shop={shop} onDisconnected={refresh} />
      ))}
    </View>
  );
}

function DeleteAccountSection() {
  const { state, deleteAccount } = useAuth();
  const Colors = useColors();
  const [password, setPassword] = useState('');
  const [deleting, setDeleting] = useState(false);
  const { toast, opacity, show } = useToast();
  // Conta criada via Google sem senha de verdade nunca definida - não tem
  // "senha atual" pra pedir aqui (ver User.hasPassword no backend).
  const needsPassword = state.status === 'authenticated' ? state.user.hasPassword : true;

  function confirmDelete() {
    showAlert(
      'Excluir sua conta?',
      'Isso apaga permanentemente sua conta, lojas conectadas, pedidos e produtos. Não tem como desfazer.',
      [
        { text: 'Cancelar', style: 'cancel' },
        { text: 'Excluir permanentemente', style: 'destructive', onPress: handleDelete },
      ]
    );
  }

  async function handleDelete() {
    setDeleting(true);
    const result = await deleteAccount(needsPassword ? password : undefined);
    setDeleting(false);
    if (!result.ok) {
      show({ title: 'Não foi possível excluir', message: result.message, tone: 'error' });
    }
  }

  return (
    <View>
      <ToastBanner toast={toast} opacity={opacity} />
      <Text className="mb-4 text-sm leading-5 text-lucrei-textMuted">
        Essa ação é permanente. Todos os seus dados — lojas conectadas, pedidos, produtos e assinatura — serão
        apagados e não podem ser recuperados.
      </Text>
      {needsPassword && (
        <>
          <Text className={FIELD_LABEL_CLASS}>Confirme sua senha</Text>
          <TextInput
            value={password}
            onChangeText={setPassword}
            placeholder="Sua senha"
            placeholderTextColor={Colors.textMuted}
            secureTextEntry
            className={`mb-4 ${FIELD_INPUT_CLASS}`}
            style={fieldInputStyle(Colors)}
          />
        </>
      )}
      <Button
        label="Excluir conta permanentemente"
        variant="danger"
        icon="trash-outline"
        onPress={confirmDelete}
        disabled={(needsPassword && password.length === 0) || deleting}
        loading={deleting}
      />
    </View>
  );
}

const APPEARANCE_OPTIONS: { key: ThemePreference; label: string }[] = [
  { key: 'light', label: 'Claro' },
  { key: 'dark', label: 'Escuro' },
];

function AppearanceSection() {
  const { preference, setPreference } = useAppTheme();
  const Colors = useColors();

  return (
    <GlassCard className="mt-3 px-4 py-3">
      <View className="flex-row items-center gap-3">
        <View
          className="h-9 w-9 items-center justify-center rounded-xl"
          style={{ backgroundColor: `${Colors.gold}1F` }}>
          <Ionicons name="contrast-outline" size={17} color={Colors.gold} />
        </View>
        <Text className="flex-1 text-sm font-semibold text-lucrei-text">Aparência</Text>
        <View
          className="flex-row rounded-2xl border p-1"
          style={{ borderColor: `${Colors.text}1F`, backgroundColor: `${Colors.surfaceAlt}99` }}>
          {APPEARANCE_OPTIONS.map((option) => {
            const active = option.key === preference;
            return (
              <Pressable
                key={option.key}
                onPress={() => setPreference(option.key)}
                className="items-center justify-center rounded-xl px-4"
                style={{ minHeight: 36, backgroundColor: active ? Colors.gold : 'transparent' }}>
                <Text
                  className={`text-xs ${active ? 'font-bold' : 'font-semibold'}`}
                  style={{ color: active ? Colors.onGold : Colors.textMuted }}>
                  {option.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>
    </GlassCard>
  );
}

export default function ConfiguracoesScreen() {
  const { state, logout } = useAuth();
  const Colors = useColors();
  const user = state.status === 'authenticated' ? state.user : null;
  const [openMenu, setOpenMenu] = useState<MenuKey>(null);
  const isDesktop = useIsDesktopWeb();
  useHideTabBarWhile(openMenu !== null);

  return (
    <>
      <Screen>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerClassName="pb-8" contentContainerStyle={webCapWidth()}>
        <PageHeader title="Configurações" subtitle="Gerencie seu perfil, senha e lojas conectadas." />

        {user && (
          <Reveal className="mt-6">
            <GlassCard className="p-4">
              <View className="flex-row items-center gap-3.5">
                <View
                  className="h-12 w-12 items-center justify-center rounded-full border"
                  style={{ borderColor: `${Colors.gold}59`, backgroundColor: `${Colors.gold}1F` }}>
                  <Ionicons name="person" size={20} color={Colors.gold} />
                </View>
                <View className="flex-1">
                  <Text className="font-display text-lg font-bold leading-6 text-lucrei-text" numberOfLines={1}>
                    {user.name}
                  </Text>
                  <Text className="mt-0.5 text-sm text-lucrei-textMuted" numberOfLines={1}>
                    {user.email}
                  </Text>
                </View>
              </View>
            </GlassCard>
          </Reveal>
        )}

        {user && (
          <Reveal delay={60} className="mt-7">
            <SectionTitle>Plano</SectionTitle>
            <PlanSection user={user} />
          </Reveal>
        )}

        <Reveal delay={120} className="mt-7">
          <SectionTitle>Conta</SectionTitle>
          <GlassCard className="mt-3">
            <MenuRow icon="person-outline" label="Alterar nome" onPress={() => setOpenMenu('name')} />
            <MenuRow
              icon="logo-whatsapp"
              label="WhatsApp"
              value={user?.phone ? formatPhone(user.phone) : PHONE_REQUIRED ? undefined : 'Opcional'}
              onPress={() => setOpenMenu('phone')}
            />
            <MenuRow icon="lock-closed-outline" label="Alterar senha" onPress={() => setOpenMenu('password')} last />
          </GlassCard>
        </Reveal>

        <Reveal delay={180} className="mt-7">
          <SectionTitle>Lojas e metas</SectionTitle>
          <GlassCard className="mt-3">
            <MenuRow icon="storefront-outline" label="Lojas conectadas" onPress={() => setOpenMenu('shops')} />
            <MenuRow icon="trophy-outline" label="Meta diária de lucro" onPress={() => setOpenMenu('dailyGoal')} last />
          </GlassCard>
        </Reveal>

        <Reveal delay={240} className="mt-7">
          <SectionTitle>Preferências</SectionTitle>
          <AppearanceSection />
        </Reveal>

        <Reveal delay={300} className="mt-7">
          <SectionTitle>Suporte e legal</SectionTitle>
          <GlassCard className="mt-3">
            <MenuRow icon="help-circle-outline" label="Ajuda" onPress={() => setOpenMenu('help')} />
            <MenuRow icon="document-text-outline" label="Termos de uso" onPress={() => Linking.openURL(`${API_URL}/termos`)} />
            <MenuRow
              icon="shield-checkmark-outline"
              label="Política de privacidade"
              onPress={() => Linking.openURL(`${API_URL}/privacidade`)}
              last
            />
          </GlassCard>
        </Reveal>

        {/* No desktop largo, sair da conta já mora fixo no rodapé do menu
            lateral - manter aqui também seria duplicado. */}
        {!isDesktop && (
          <Button
            label="Sair da conta"
            variant="danger"
            size="lg"
            icon="log-out-outline"
            onPress={logout}
            className="mt-8"
          />
        )}

        <Pressable onPress={() => setOpenMenu('deleteAccount')} className={`${isDesktop ? 'mt-6' : 'mt-4'} items-center py-2.5`}>
          <Text className="text-xs font-semibold text-lucrei-danger">Excluir conta</Text>
        </Pressable>
      </ScrollView>
      </Screen>

      <SettingsModal title="Alterar nome" visible={openMenu === 'name'} onClose={() => setOpenMenu(null)}>
        <NameField />
      </SettingsModal>

      <SettingsModal title="WhatsApp" visible={openMenu === 'phone'} onClose={() => setOpenMenu(null)}>
        <PhoneField />
      </SettingsModal>

      <SettingsModal title="Alterar senha" visible={openMenu === 'password'} onClose={() => setOpenMenu(null)}>
        <PasswordSection />
      </SettingsModal>

      <SettingsModal
        title="Lojas conectadas"
        visible={openMenu === 'shops'}
        onClose={() => setOpenMenu(null)}
        desktopMaxWidth={640}>
        <ShopsList />
      </SettingsModal>

      <SettingsModal title="Meta diária de lucro" visible={openMenu === 'dailyGoal'} onClose={() => setOpenMenu(null)}>
        <DailyGoalField />
      </SettingsModal>

      <SettingsModal title="Ajuda" visible={openMenu === 'help'} onClose={() => setOpenMenu(null)}>
        <HelpSection />
      </SettingsModal>

      <SettingsModal title="Excluir conta" visible={openMenu === 'deleteAccount'} onClose={() => setOpenMenu(null)}>
        <DeleteAccountSection />
      </SettingsModal>
    </>
  );
}
