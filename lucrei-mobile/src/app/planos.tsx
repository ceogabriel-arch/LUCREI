import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { LinearGradient } from 'expo-linear-gradient';
import { ActivityIndicator, Linking, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import * as WebBrowser from 'expo-web-browser';

import { Text, TextInput } from '@/components/text';
import { AppleIapController, type AppleIapHandle } from '@/components/apple-iap-controller';
import { Button } from '@/components/button';
import { GlassCard } from '@/components/glass-card';
import { PageHeader } from '@/components/page-header';
import { Reveal } from '@/components/reveal';
import { Screen } from '@/components/screen';
import {
  API_URL,
  getCheckoutUrl,
  getPlans,
  getUpgradePreview,
  validateCoupon,
  ApiError,
  type BillingPeriod,
  type CouponPreview,
  type Plan,
} from '@/lib/api';
import { showAlert } from '@/lib/alert';
import { APPLE_FREE_TRIAL_LABEL, type AppleCatalog } from '@/lib/apple-iap';
import { useAuth } from '@/lib/auth';
import { formatBRL } from '@/lib/format';
import { webCapWidth } from '@/lib/responsive';
import { useColors } from '@/lib/theme';

type LoadState = 'loading' | 'ready' | 'error';

const SUPPORT_EMAIL = 'suporte@lucreiapp.com';

function formatSalesLimit(limit: number | null) {
  return limit === null ? 'Sob consulta' : `${limit.toLocaleString('pt-BR')}/mês`;
}

function formatIntegrationsLimit(limit: number | null) {
  if (limit === null) return 'Ilimitadas';
  return limit === 1 ? '1 integração' : `${limit} integrações`;
}

// No navegador, window.open() só é aceito sem bloqueio de pop-up quando
// chamado DIRETO dentro do gesto de clique - uma chamada de rede no meio
// (criar o link de pagamento na HyperCash) é o suficiente pra passar da
// janela que o navegador aceita como "ainda é o clique do usuário", e o
// pop-up é bloqueado silenciosamente (reportado ao vivo: funcionava em
// "Ver fatura", que só lê do nosso banco, mas não em "Assinar", que espera
// a HyperCash responder). Abre uma aba em branco JÁ no clique (ainda síncrono,
// sem bloqueio) e só troca a URL dela depois que o link estiver pronto.
// Fica em branco por alguns segundos (tempo da HyperCash criar o link) sem
// isso - parece que travou/quebrou. Uma tela de carregamento simples (sem
// depender de nenhum bundle, é HTML puro escrito direto na aba nova) deixa
// claro que algo está acontecendo.
const PENDING_TAB_HTML = `<!doctype html><html><head><meta charset="utf-8"><title>Lucrei</title>
<style>
  body { margin:0; height:100vh; display:flex; align-items:center; justify-content:center; flex-direction:column; gap:16px; background:#0A0A0B; font-family:system-ui,-apple-system,sans-serif; }
  .spinner { width:32px; height:32px; border:3px solid rgba(245,197,24,0.25); border-top-color:#F5C518; border-radius:50%; animation:spin 0.8s linear infinite; }
  p { color:#9B9BA1; font-size:14px; }
  @keyframes spin { to { transform:rotate(360deg); } }
</style></head>
<body><div class="spinner"></div><p>Preparando pagamento…</p></body></html>`;

function openPendingTab(): Window | null {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return null;
  try {
    const tab = window.open('', '_blank');
    tab?.document.write(PENDING_TAB_HTML);
    return tab;
  } catch {
    return null;
  }
}

function resolvePendingTab(pendingTab: Window | null, url: string | null) {
  if (!url) {
    pendingTab?.close();
    return;
  }
  if (pendingTab && !pendingTab.closed) {
    pendingTab.location.href = url;
  } else {
    WebBrowser.openBrowserAsync(url);
  }
}

function PlanCard({
  plan,
  appliedCoupon,
  upgradeAmount,
  onApplePurchase,
  applePurchasing,
  appleCatalog,
}: {
  plan: Plan;
  appliedCoupon: CouponPreview | null;
  upgradeAmount: number | null;
  onApplePurchase: (plan: Plan) => void;
  applePurchasing: boolean;
  appleCatalog: AppleCatalog | null;
}) {
  const { state, selectPlan } = useAuth();
  const Colors = useColors();
  const [saving, setSaving] = useState(false);
  const [checkingInvoice, setCheckingInvoice] = useState(false);
  const busy = saving || applePurchasing;
  const user = state.status === 'authenticated' ? state.user : null;
  // A Apple proíbe qualquer mecanismo de desconto fora do IAP deles
  // (Guideline 3.1.1) - cupom só vale fora do iOS (cobrança HyperCash via
  // site/Android). No iOS o preço mostrado é sempre o cheio, mesmo que a
  // conta já tenha um cupom pendente de uma assinatura anterior pelo site.
  const effectivePercentOff =
    Platform.OS === 'ios' ? null : (appliedCoupon?.percentOff ?? user?.pendingCouponPercentOff ?? null);
  const isCustomPricing = plan.priceCurrent === null;

  const isCurrent = user?.plan?.key === plan.key && user.subscriptionStatus !== 'canceled';
  // Quem está em teste grátis no plano atual pode decidir pagar antes do
  // prazo acabar - pedido ao vivo: "o cliente tem que poder sair do teste
  // de graça por conta própria". O backend só encerra o teste de verdade
  // quando o pagamento confirma (não quando clica), então mantém os botões
  // ativos aqui também - só trava quando já é pagamento de verdade
  // (active/past_due) no plano atual, que aí não tem o que fazer.
  const isCurrentAndTrialing = isCurrent && user?.subscriptionStatus === 'trialing';
  // Pagamento em atraso no plano atual (só site/Android - no iOS quem cobra
  // é a App Store): o botão do próprio plano vira "Pagar plano atual" e
  // funciona. Achado ao vivo (08/12/2026): a cliente em atraso tinha clicado
  // em "Fazer upgrade" no Pro, o único link de pagamento passou a ser o do
  // Pro, e o card do Start ficava travado em "Plano atual" - não tinha como
  // voltar a pagar o próprio plano. O backend (/plans/select) já cuida do
  // resto: mesmo plano reaproveita o link; com troca pendente pra outro
  // plano, cancela ela e gera o link do plano atual.
  const isCurrentAndPastDue = isCurrent && user?.subscriptionStatus === 'past_due' && Platform.OS !== 'ios';

  // No iOS toda assinatura é uma compra da App Store (guideline 3.1.1), e o
  // único teste grátis que existe ali é a oferta introdutória da Apple -
  // configurada SÓ no Start mensal, e só pra Apple ID que ainda não usou.
  // Mencionar o teste próprio do Lucrei (15 dias, sem cobrança da Apple) no
  // iOS foi o que reprovou o app na App Review (guideline 3.1.2(c)): o app
  // prometia um teste que as assinaturas da App Store não tinham. Preço
  // também vem da App Store quando disponível, pra bater com a tela de
  // compra da Apple.
  const isIos = Platform.OS === 'ios';
  const applePrice = isIos ? (appleCatalog?.prices[plan.key] ?? null) : null;
  const appleFreeTrial = isIos && (appleCatalog?.freeTrialPlanKeys.includes(plan.key) ?? false);

  const actionLabel = isIos
    ? isCurrent && !isCurrentAndTrialing
      ? 'Plano atual'
      : appleFreeTrial
        ? `Testar ${APPLE_FREE_TRIAL_LABEL} grátis`
        : isCurrentAndTrialing
          ? 'Assinar agora'
          : user?.plan?.key === plan.key
            ? 'Reativar plano'
            : user?.plan
              ? 'Fazer upgrade'
              : 'Assinar agora'
    : isCurrentAndTrialing
      ? 'Pagar agora e sair do teste grátis'
      : isCurrentAndPastDue
        ? 'Pagar plano atual'
      : isCurrent
        ? 'Plano atual'
        : user?.plan?.key === plan.key
          ? 'Reativar plano'
          : user?.plan
            ? 'Fazer upgrade'
            : plan.trialEligible
              ? 'Testar 15 dias grátis'
              : 'Assinar agora';
  const periodSuffix = plan.billingPeriod === 'annual' ? '/ano' : '/mês';

  async function doSubscribe() {
    const pendingTab = openPendingTab();
    setSaving(true);
    const result = await selectPlan(plan.key, appliedCoupon?.code);
    setSaving(false);
    if (result.ok) {
      // checkoutUrl presente = tem cobrança de verdade acontecendo agora
      // (assinatura nova sem teste, ou pagando pra sair do teste antes do
      // prazo) - "teste grátis começou" só é verdade quando NENHUM link de
      // pagamento foi gerado. Antes isso olhava pro trialEndsAt, que
      // continua preenchido mesmo pagando (status só vira 'active' depois
      // do webhook confirmar), e mostrava a mensagem errada pra quem
      // estava saindo do teste pra pagar.
      // upgradeAmount só vem preenchido no upgrade no meio do ciclo
      // (cobrança proporcional) - valor diferente do preço cheio já
      // mostrado no card, então precisa aparecer explícito aqui (reportado
      // ao vivo: card mostrava um valor, checkout abria em outro, sem
      // explicação nenhuma do motivo).
      showAlert(
        result.checkoutUrl ? 'Confirme o pagamento' : 'Plano atualizado',
        result.checkoutUrl
          ? result.upgradeAmount
            ? `Abrindo o checkout pra pagar ${formatBRL(result.upgradeAmount)} agora (proporcional ao tempo restante do seu ciclo atual). As próximas cobranças já saem no valor cheio do plano ${plan.name}.`
            : `Abrindo o checkout pra confirmar o pagamento do plano ${plan.name}. O plano só muda de verdade depois que o pagamento for confirmado.`
          : result.trialEndsAt
            ? `Você agora está no plano ${plan.name}. Seu teste grátis de 15 dias começou.`
            : `Você agora está no plano ${plan.name}.`
      );
      resolvePendingTab(pendingTab, result.checkoutUrl);
    } else {
      pendingTab?.close();
      showAlert('Não foi possível assinar', result.message);
    }
  }

  function handlePressSubscribe() {
    // A Apple exige usar o In-App Purchase deles (e fica com 15-30%) pra
    // qualquer compra iniciada de DENTRO do app iOS - abrir o checkout da
    // HyperCash de lá violaria a regra 3.1.1 deles. No iOS TUDO passa pelo
    // IAP, inclusive o teste grátis (que é a oferta introdutória da Apple,
    // aplicada pelo próprio StoreKit na compra - ver appleFreeTrial acima).
    if (isIos) {
      onApplePurchase(plan);
      return;
    }

    // Trocar de plano no MEIO de um teste grátis encerra ele na hora (o
    // plano novo não é elegível a teste - só o Start é) e já manda cobrar -
    // reportado ao vivo: clicar em "Fazer upgrade" só pra ver o preço
    // encerrava o teste sem aviso nenhum. Confirma antes nesse caso
    // específico; nos outros (assinar pela 1ª vez, pagar o próprio plano
    // atual pra sair do teste, trocar entre planos já pagos) segue direto,
    // sem perguntar de novo.
    const wouldEndTrial = user?.subscriptionStatus === 'trialing' && user?.plan?.key !== plan.key;
    // Cupom é travado na conta PRA SEMPRE assim que usado numa cobrança de
    // verdade (mesmo cancelando e assinando de novo depois) - pedido ao
    // vivo: avisar antes, já que não tem como desfazer. "Testar 15 dias
    // grátis" é o único rótulo que NÃO gera cobrança agora (começa o teste
    // só), então não precisa avisar nesse caso - o cupom fica pendente e só
    // é gasto de verdade quando o teste acabar ou a pessoa decidir pagar.
    const wouldBurnCoupon = Boolean(appliedCoupon) && actionLabel !== 'Testar 15 dias grátis';

    if (wouldEndTrial || wouldBurnCoupon) {
      const parts: string[] = [];
      if (wouldEndTrial) {
        parts.push(
          `Você ainda está no período de teste grátis do plano ${user?.plan?.name}. Trocar para o plano ${plan.name} encerra esse teste agora e já vai pedir o pagamento.`
        );
      }
      if (wouldBurnCoupon) {
        parts.push(
          `O cupom ${appliedCoupon?.code} será usado nessa cobrança e não poderá ser aplicado de novo nessa conta, mesmo cancelando a assinatura depois.`
        );
      }
      showAlert(
        wouldEndTrial ? 'Encerrar teste grátis?' : 'Confirmar pagamento com cupom?',
        parts.join(' '),
        [
          { text: 'Voltar', style: 'cancel' },
          { text: wouldEndTrial ? 'Encerrar e pagar' : 'Confirmar', style: 'destructive', onPress: doSubscribe },
        ]
      );
      return;
    }
    doSubscribe();
  }

  async function handleViewInvoice() {
    if (state.status !== 'authenticated') return;
    // Mesma restrição do handlePressSubscribe acima - essa fatura também é
    // um link de pagamento da HyperCash. No iOS a mensagem fica neutra de
    // propósito: mandar pagar "pelo site" (com o endereço) é exatamente o
    // tipo de chamada pra compra fora do app que a Apple recusa pela
    // Guideline 3.1.1 - não pode nem citar o caminho alternativo.
    if (Platform.OS === 'ios') {
      showAlert(
        'Pagamento pendente',
        'Essa assinatura tem um pagamento pendente que não pode ser concluído pelo app no iPhone.'
      );
      return;
    }
    const pendingTab = openPendingTab();
    setCheckingInvoice(true);
    try {
      const { checkoutUrl } = await getCheckoutUrl(state.token);
      if (checkoutUrl) {
        resolvePendingTab(pendingTab, checkoutUrl);
        return;
      }
      pendingTab?.close();
      showAlert('Nenhuma fatura', 'Não encontramos uma fatura em aberto para esse plano.');
    } catch (err) {
      // Sem isso a aba aberta de antemão (openPendingTab, pra não cair no
      // bloqueador de pop-up) ficava em branco pra sempre e nenhum aviso
      // aparecia quando a busca da fatura falhava.
      pendingTab?.close();
      showAlert('Erro', err instanceof ApiError ? err.message : 'Não foi possível abrir a fatura.');
    } finally {
      setCheckingInvoice(false);
    }
  }

  // No iOS, "Ver fatura / configurar pagamento" durante o teste só levaria
  // pra um pagamento fora da App Store (ver handleViewInvoice) - quem está
  // em teste assina pelos botões normais (compra da Apple). Só o aviso de
  // pagamento pendente continua aparecendo lá.
  const showInvoiceLink =
    isCurrent &&
    (user?.subscriptionStatus === 'past_due' || (user?.subscriptionStatus === 'trialing' && Platform.OS !== 'ios'));

  return (
    // Plano atual: só uma borda neutra mais marcada e um "check" no canto -
    // sem texto novo e sem dourado (o dourado fica pro botão de compra).
    <GlassCard className="mt-4 p-5" style={isCurrent ? { borderColor: `${Colors.text}59` } : undefined}>
      <View className="flex-row items-center justify-between gap-3">
        <Text className="flex-1 text-xs font-bold uppercase tracking-widest text-lucrei-gold">Plano {plan.name}</Text>
        {isCurrent && (
          <View
            className="h-7 w-7 items-center justify-center rounded-full"
            style={{ backgroundColor: `${Colors.text}1F` }}>
            <Ionicons name="checkmark" size={15} color={Colors.text} />
          </View>
        )}
      </View>

      {isCustomPricing ? (
        <Text className="mt-2 font-display text-[28px] font-bold leading-9 text-lucrei-text">Sob consulta</Text>
      ) : (
        <>
          {/* Com cupom aplicado, o preço corrente entra riscado igual o
              priceOriginal já fazia pra promoção do próprio plano - pedido
              ao vivo: antes o desconto só aparecia numa legenda solta
              embaixo, sem cortar o R$ 97,00 original. Mesma conta de
              centavos do backend (applyPercentOff), pra nunca mostrar um
              valor diferente do que a cobrança Pix vai gerar de verdade.
              effectivePercentOff cobre dois casos: cupom digitado agora
              (appliedCoupon) OU um desconto que já ficou preso numa
              assinatura de uma tentativa anterior (user.pendingCouponPercentOff)
              - sem isso, reaplicar o mesmo código dava erro "já usado" e a
              tela nunca mostrava que o desconto, na real, já estava valendo. */}
          <View className="mt-2 flex-row flex-wrap items-baseline gap-2">
            {plan.priceOriginal !== null && !applePrice && (
              <Text className="text-sm text-lucrei-textMuted line-through">{formatBRL(plan.priceOriginal)}</Text>
            )}
            <Text
              className="font-display text-[32px] font-bold leading-10 text-lucrei-text"
              style={effectivePercentOff !== null ? { textDecorationLine: 'line-through', opacity: 0.5 } : undefined}>
              {applePrice ? applePrice.display : formatBRL(plan.priceCurrent!)}
            </Text>
            {effectivePercentOff !== null && (
              <Text className="font-display text-[32px] font-bold leading-10" style={{ color: Colors.gold }}>
                {formatBRL(Math.round(plan.priceCurrent! * (1 - effectivePercentOff / 100) * 100) / 100)}
              </Text>
            )}
            <Text className="text-sm font-medium text-lucrei-textMuted">{periodSuffix}</Text>
          </View>
          {plan.billingPeriod === 'annual' && (!applePrice || applePrice.amount !== null) && (
            <Text className="mt-1 text-xs text-lucrei-textMuted">
              equivale a {formatBRL((applePrice?.amount ?? plan.priceCurrent!) / 12)}/mês
            </Text>
          )}
          {effectivePercentOff !== null && (
            <View className="mt-1.5 flex-row items-center gap-1.5">
              <Ionicons name="pricetag" size={12} color={Colors.gold} />
              <Text className="text-xs text-lucrei-textMuted">
                {appliedCoupon ? (
                  <>
                    cupom <Text style={{ fontWeight: '700', color: Colors.gold }}>{appliedCoupon.code}</Text> —{' '}
                  </>
                ) : null}
                {effectivePercentOff}% off em todas as cobranças
              </Text>
            </View>
          )}
          {/* Quem já tem plano pago com ciclo em andamento paga só a
              diferença proporcional ao trocar pra esse plano agora, não o
              valor cheio acima - pedido ao vivo: card mostrava um preço,
              checkout abria em outro, sem explicação nenhuma do motivo.
              Banner com fundo (não só uma linha de texto) pra esse valor
              não passar despercebido junto dos outros detalhes do card -
              pedido ao vivo depois da 1ª versão, pequena e discreta demais. */}
          {/* Só fora do iOS: esse valor proporcional é da cobrança do site
              (HyperCash) - no iOS quem calcula a troca de plano é a própria
              App Store, e mostrar um valor que a Apple não vai cobrar é
              exatamente o tipo de preço enganoso que a App Review reprova. */}
          {!isIos && upgradeAmount !== null && (
            <View
              className="mt-3 flex-row items-center gap-2.5 rounded-2xl px-3.5 py-3"
              style={{ backgroundColor: `${Colors.gold}26`, borderWidth: 1, borderColor: Colors.gold }}>
              <Ionicons name="flash" size={16} color={Colors.gold} />
              <Text className="flex-1 text-sm text-lucrei-text">
                Trocando agora, você paga só{' '}
                <Text className="text-base font-bold" style={{ color: Colors.gold }}>
                  {formatBRL(upgradeAmount)}
                </Text>{' '}
                (proporcional ao ciclo atual)
              </Text>
            </View>
          )}
        </>
      )}

      <View className="mt-4 gap-2.5 border-t pt-4" style={{ borderColor: `${Colors.text}14` }}>
        <View className="flex-row items-center gap-2.5">
          <View
            className="h-6 w-6 items-center justify-center rounded-full"
            style={{ backgroundColor: `${Colors.gold}1F` }}>
            <Ionicons name="checkmark" size={14} color={Colors.gold} />
          </View>
          <Text className="flex-1 text-sm font-medium text-lucrei-text">Vendas – {formatSalesLimit(plan.salesLimit)}</Text>
        </View>
        <View className="flex-row items-center gap-2.5">
          <View
            className="h-6 w-6 items-center justify-center rounded-full"
            style={{ backgroundColor: `${Colors.gold}1F` }}>
            <Ionicons name="checkmark" size={14} color={Colors.gold} />
          </View>
          <Text className="flex-1 text-sm font-medium text-lucrei-text">
            Integrações – {formatIntegrationsLimit(plan.integrationsLimit)}
          </Text>
        </View>
      </View>

      {isCustomPricing ? (
        <Button
          label="Falar com vendas"
          onPress={() =>
            Linking.openURL(
              `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(`Interesse no plano ${plan.name}`)}`
            )
          }
          size="lg"
          className="mt-5"
        />
      ) : (
        <View className="mt-5">
          {/* Mesmo botão de antes, só com a cara do Button padrão: o Button
              trava o toque com (disabled || loading) e mostra o spinner com
              loading - exatamente o "disabled" e o "busy" que já valiam aqui.
              O rótulo vai como filho (sem numberOfLines) pra um actionLabel
              comprido quebrar em duas linhas em vez de cortar com "...". */}
          <Button
            label={actionLabel}
            onPress={handlePressSubscribe}
            disabled={(isCurrent && !isCurrentAndTrialing && !isCurrentAndPastDue) || busy}
            loading={busy}
            size="lg">
            <Text className="shrink text-center text-[15px] font-bold leading-5" style={{ color: Colors.onGold }}>
              {actionLabel}
            </Text>
          </Button>
        </View>
      )}

      {!isCustomPricing && (
        <Text className="mt-3 text-xs leading-[18px] text-lucrei-textMuted">
          {isIos
            ? // Termos exigidos pela Apple na tela de compra de assinatura
              // (guideline 3.1.2): duração do teste, preço depois dele,
              // renovação automática e como cancelar.
              `${
                appleFreeTrial
                  ? `*Grátis por ${APPLE_FREE_TRIAL_LABEL}, depois ${applePrice ? applePrice.display : formatBRL(plan.priceCurrent!)}${periodSuffix}. `
                  : ''
              }A assinatura renova automaticamente ${plan.billingPeriod === 'annual' ? 'todo ano' : 'todo mês'} e é cobrada na sua conta Apple, a menos que seja cancelada pelo menos 24 horas antes do fim do período atual. Cancele quando quiser em Ajustes > seu nome > Assinaturas.`
            : plan.billingPeriod === 'annual'
              ? '*a cobrança se repete todo ano até você cancelar.'
              : '*a cobrança se repete todo mês até você cancelar.'}
        </Text>
      )}

      {showInvoiceLink && (
        <Pressable onPress={handleViewInvoice} disabled={checkingInvoice} className="mt-3 items-center py-1.5">
          {checkingInvoice ? (
            <ActivityIndicator size="small" color={Colors.gold} />
          ) : (
            <Text className="text-[13px] font-semibold text-lucrei-gold">
              {user?.subscriptionStatus === 'past_due'
                ? Platform.OS === 'ios'
                  ? 'Pagamento pendente'
                  : 'Pagamento pendente — ver fatura'
                : 'Ver fatura / configurar pagamento'}
            </Text>
          )}
        </Pressable>
      )}
    </GlassCard>
  );
}

const BILLING_PERIOD_OPTIONS: { key: BillingPeriod; label: string }[] = [
  { key: 'monthly', label: 'Mensal' },
  { key: 'annual', label: 'Anual' },
];

export default function PlanosScreen() {
  const router = useRouter();
  const Colors = useColors();
  const { state: authState } = useAuth();
  // Variável à parte só pra TS conseguir estreitar o tipo dentro do JSX
  // abaixo (o narrowing de "authState.status === 'authenticated'" não
  // atravessa a condição composta com || mais embaixo).
  const pendingCouponPercentOff = authState.status === 'authenticated' ? authState.user.pendingCouponPercentOff : null;
  const [loadState, setLoadState] = useState<LoadState>('loading');
  const [plans, setPlans] = useState<Plan[]>([]);
  // O teste grátis é um mecanismo próprio do Lucrei (não um trial da Apple/
  // StoreKit) e só é oferecido a quem ainda não tem plano - quem já tem (ou
  // já usou) só vê "Fazer upgrade"/"Assinar agora", cobrança imediata. Citar
  // o teste grátis na tela mesmo nesse caso prometeria algo que a compra não
  // cumpre (motivo real da reprovação da App Review: guideline 3.1.2(c)).
  const hasPlan = authState.status === 'authenticated' ? Boolean(authState.user.plan) : false;
  const anyTrialEligiblePlan = !hasPlan && plans.some((p) => p.trialEligible);
  // Só no iOS: preços e teste grátis como a App Store devolve pro Apple ID
  // do aparelho (ver AppleIapController). null até carregar.
  const [appleCatalog, setAppleCatalog] = useState<AppleCatalog | null>(null);
  const headerText =
    Platform.OS === 'ios'
      ? appleCatalog?.freeTrialPlanKeys.includes('start')
        ? `O plano Start mensal inclui ${APPLE_FREE_TRIAL_LABEL} grátis para testar. Escolha o plano ideal para o volume de vendas da sua loja.`
        : 'Escolha o plano ideal para o volume de vendas da sua loja.'
      : anyTrialEligiblePlan
        ? 'O plano Start mensal inclui 15 dias grátis para testar. Escolha o plano ideal para o volume de vendas da sua loja.'
        : 'Escolha o plano ideal para o volume de vendas da sua loja.';
  // Valor proporcional do upgrade por plano (key -> R$) - só preenchido pra
  // quem já tem plano pago com ciclo em andamento, calculado uma vez ao
  // carregar a tela (não recalcula a cada render, o valor só muda mesmo com
  // o passar do tempo).
  const [upgradePreview, setUpgradePreview] = useState<Record<string, number>>({});
  // Se a pessoa já tem um plano, abre o seletor já no período que ela paga
  // hoje - evita ela ver preço mensal por engano estando no anual (ou vice-versa).
  const [billingPeriod, setBillingPeriod] = useState<BillingPeriod>(
    authState.status === 'authenticated' ? (authState.user.plan?.billingPeriod ?? 'monthly') : 'monthly'
  );
  const [couponInput, setCouponInput] = useState('');
  const [appliedCoupon, setAppliedCoupon] = useState<CouponPreview | null>(null);
  const [couponError, setCouponError] = useState<string | null>(null);
  const [checkingCoupon, setCheckingCoupon] = useState(false);

  // Chave do plano com uma compra Apple IAP em andamento (null = nenhuma) -
  // appleIapRef guarda as funções de verdade (purchase/restore), expostas
  // pelo AppleIapController só quando montado (iOS).
  const [purchasingPlanKey, setPurchasingPlanKey] = useState<string | null>(null);
  const [restoringPurchases, setRestoringPurchases] = useState(false);
  const appleIapRef = useRef<AppleIapHandle | null>(null);

  function handleApplePurchase(plan: Plan) {
    appleIapRef.current?.purchase(plan);
  }

  function handleRestorePurchases() {
    appleIapRef.current?.restore();
  }

  async function handleApplyCoupon() {
    if (authState.status !== 'authenticated' || !couponInput.trim()) return;
    setCheckingCoupon(true);
    setCouponError(null);
    try {
      const preview = await validateCoupon(authState.token, couponInput.trim());
      setAppliedCoupon(preview);
    } catch (err) {
      setAppliedCoupon(null);
      setCouponError(err instanceof ApiError ? err.message : 'Não foi possível validar o cupom.');
    } finally {
      setCheckingCoupon(false);
    }
  }

  function handleClearCoupon() {
    setAppliedCoupon(null);
    setCouponError(null);
    setCouponInput('');
  }

  // Um "grupo" (Start, Pro, Master, Empresarial) tem uma linha de plano por
  // período de cobrança - mostra a que combina com o seletor, caindo pra
  // qualquer uma disponível no grupo se não existir a desse período
  // (Empresarial só tem a mensal, por exemplo).
  const visiblePlans = [...new Set(plans.map((p) => p.groupKey))]
    .map(
      (groupKey) =>
        plans.find((p) => p.groupKey === groupKey && p.billingPeriod === billingPeriod) ??
        plans.find((p) => p.groupKey === groupKey)
    )
    .filter((p): p is Plan => p !== undefined);

  useEffect(() => {
    let cancelled = false;
    getPlans()
      .then(({ plans }) => {
        if (cancelled) return;
        setPlans(plans);
        setLoadState('ready');
      })
      .catch(() => {
        if (cancelled) return;
        setLoadState('error');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (authState.status !== 'authenticated') return;
    let cancelled = false;
    getUpgradePreview(authState.token)
      .then((preview) => {
        if (!cancelled) setUpgradePreview(preview);
      })
      .catch(() => {
        // Só um complemento visual do preço - sem o preview, o card
        // simplesmente mostra o preço cheio normal, sem travar nada.
      });
    return () => {
      cancelled = true;
    };
  }, [authState.status, authState.status === 'authenticated' ? authState.token : null]);

  return (
    <Screen>
      {/* useIAP não existe fora do iOS (web/Android ainda não vendem plano
          por IAP) - só monta o controller aí, nunca chama o hook direto. */}
      {Platform.OS === 'ios' ? (
        <AppleIapController
          handleRef={appleIapRef}
          onPurchasingChange={setPurchasingPlanKey}
          onRestoringChange={setRestoringPurchases}
          onCatalogChange={setAppleCatalog}
        />
      ) : null}

      {/* Mesmo teto de largura do seletor e dos cards abaixo - sem isso, no
          desktop o título ficava colado na borda esquerda enquanto o resto
          da tela ficava centralizado. */}
      <View style={webCapWidth()}>
      <PageHeader title="Planos" onBack={() => router.back()} />
      <Text className="mt-2 text-base leading-6 text-lucrei-textMuted">{headerText}</Text>
      {Platform.OS === 'ios' ? (
        <Pressable
          onPress={handleRestorePurchases}
          disabled={restoringPurchases}
          className="mt-3 flex-row items-center gap-2 self-start rounded-full border px-3.5 py-2"
          style={{ borderColor: `${Colors.gold}80`, backgroundColor: `${Colors.gold}14` }}>
          {restoringPurchases ? (
            <ActivityIndicator size="small" color={Colors.gold} />
          ) : (
            <Ionicons name="refresh" size={15} color={Colors.gold} />
          )}
          <Text className="text-[13px] font-semibold" style={{ color: Colors.gold }}>
            Restaurar compras
          </Text>
        </Pressable>
      ) : null}
      </View>

      <View
        className="mt-5 flex-row rounded-2xl border p-1.5"
        style={[{ borderColor: `${Colors.text}1F`, backgroundColor: `${Colors.surfaceAlt}99` }, webCapWidth()]}>
        {BILLING_PERIOD_OPTIONS.map((option) => {
          const active = option.key === billingPeriod;
          return (
            <Pressable
              key={option.key}
              onPress={() => setBillingPeriod(option.key)}
              className="flex-1 items-center justify-center overflow-hidden rounded-xl py-2.5"
              style={{ minHeight: 44, backgroundColor: active ? Colors.gold : 'transparent' }}>
              {active && (
                <LinearGradient
                  colors={[Colors.goldBright, Colors.gold, Colors.goldDeep]}
                  locations={[0, 0.45, 1]}
                  start={{ x: 0.2, y: 0 }}
                  end={{ x: 0.8, y: 1 }}
                  style={StyleSheet.absoluteFill}
                  pointerEvents="none"
                />
              )}
              <Text
                className={`text-sm ${active ? 'font-bold' : 'font-semibold'}`}
                style={{ color: active ? Colors.onGold : Colors.text }}>
                {option.label}
              </Text>
              {option.key === 'annual' && (
                <Text
                  className="mt-0.5 text-[11px] font-semibold"
                  style={{ color: active ? Colors.onGold : Colors.gold }}>
                  {/* No iOS sem "grátis": a App Review lê qualquer "grátis"
                      na tela de compra como promessa de teste grátis
                      (guideline 3.1.2(c)) - o anual não tem teste na App Store. */}
                  {Platform.OS === 'ios' ? 'economize 2 meses' : '2 meses grátis'}
                </Text>
              )}
            </Pressable>
          );
        })}
      </View>

      {/* Reclamado ao vivo: com justify-between esticando pra preencher a
          largura inteira da coluna (até 1100px no desktop), um aviso de uma
          linha só virava uma barra enorme com um vão vazio gigante até o X
          no canto. alignSelf: flex-start + sem justify-between faz o card
          abraçar só o próprio conteúdo, igual um chip/toast. O estado do
          formulário (TextInput + botão Aplicar) continua largura cheia
          embaixo - esse sim precisa do espaço. */}
      {Platform.OS !== 'ios' && (appliedCoupon || pendingCouponPercentOff) && (
        // webCapWidth() aqui fora alinha a coluna com o resto (toggle,
        // cards) - sem isso o flex-start abaixo abraça o próprio conteúdo
        // em relação à largura TOTAL da tela, não à coluna centralizada,
        // ficando desalinhado à esquerda do resto em telas largas.
        <View style={webCapWidth()}>
        <GlassCard className="mt-4 p-3.5" borderRadius={16} style={{ alignSelf: 'flex-start', maxWidth: '100%' }}>
          {appliedCoupon ? (
            <View className="flex-row items-center gap-2.5">
              <Ionicons name="pricetag" size={16} color={Colors.gold} />
              <Text className="text-sm text-lucrei-text">
                Cupom <Text style={{ fontWeight: '700' }}>{appliedCoupon.code}</Text> aplicado —{' '}
                <Text style={{ color: Colors.gold, fontWeight: '600' }}>{appliedCoupon.percentOff}% off</Text> em
                todas as cobranças.
              </Text>
              <Pressable onPress={handleClearCoupon} hitSlop={8}>
                <Ionicons name="close-circle" size={18} color={Colors.textMuted} />
              </Pressable>
            </View>
          ) : (
            // Cupom já ficou preso numa assinatura de uma tentativa anterior
            // (ex: reabriu a tela depois de aplicar) - não tem "código" pra
            // mostrar aqui nem como desaplicar (não é mais um estado local,
            // já está salvo no servidor), só avisa que já está valendo.
            <View className="flex-row items-center gap-2">
              <Ionicons name="checkmark-circle" size={16} color={Colors.gold} />
              <Text className="text-sm text-lucrei-text">
                Você já tem um cupom aplicado —{' '}
                <Text style={{ color: Colors.gold, fontWeight: '600' }}>
                  {pendingCouponPercentOff}% off
                </Text>{' '}
                em todas as cobranças. Veja o valor em cada plano abaixo.
              </Text>
            </View>
          )}
        </GlassCard>
        </View>
      )}

      {Platform.OS !== 'ios' && !appliedCoupon && !pendingCouponPercentOff && (
        <GlassCard className="mt-4 p-4" borderRadius={16} style={webCapWidth()}>
          <View className="flex-row items-center gap-2">
            <Ionicons name="pricetag-outline" size={16} color={Colors.textMuted} />
            <Text className="text-sm font-medium text-lucrei-text">Tem um cupom de desconto?</Text>
          </View>
          <View className="mt-2.5 flex-row gap-2">
            <TextInput
              value={couponInput}
              onChangeText={(v) => {
                setCouponInput(v.toUpperCase());
                setCouponError(null);
              }}
              placeholder="Código do cupom"
              placeholderTextColor={Colors.textMuted}
              autoCapitalize="characters"
              autoCorrect={false}
              returnKeyType="done"
              onSubmitEditing={handleApplyCoupon}
              className="flex-1 rounded-2xl border px-4 text-sm text-lucrei-text"
              style={{ height: 48, borderColor: `${Colors.text}1F`, backgroundColor: `${Colors.surfaceAlt}99` }}
            />
            <Button
              label="Aplicar"
              variant="outline"
              fullWidth={false}
              onPress={handleApplyCoupon}
              disabled={checkingCoupon || !couponInput.trim()}
              loading={checkingCoupon}
            />
          </View>
          {couponError && <Text className="mt-2 text-xs text-lucrei-danger">{couponError}</Text>}
          <Text className="mt-2 text-[11px] leading-4 text-lucrei-textMuted">
            O desconto vale em toda cobrança, por Pix ou cartão.
          </Text>
        </GlassCard>
      )}

      {loadState === 'loading' && (
        <View className="mt-10 items-center">
          <ActivityIndicator color={Colors.gold} />
        </View>
      )}

      {loadState === 'error' && (
        <View className="mt-10 items-center">
          <Text className="text-sm text-lucrei-danger">Não foi possível carregar os planos agora.</Text>
        </View>
      )}

      {loadState === 'ready' && (
        <ScrollView showsVerticalScrollIndicator={false} contentContainerClassName="pb-8" contentContainerStyle={webCapWidth()}>
          {visiblePlans.map((plan, index) => (
            <Reveal key={plan.key} delay={index * 70}>
              <PlanCard
                plan={plan}
                appliedCoupon={appliedCoupon}
                upgradeAmount={upgradePreview[plan.key] ?? null}
                onApplePurchase={handleApplePurchase}
                applePurchasing={purchasingPlanKey === plan.key}
                appleCatalog={appleCatalog}
              />
            </Reveal>
          ))}
          {/* Links funcionais pros Termos de Uso e Política de Privacidade
              na própria tela de compra - exigência da Apple pra apps com
              assinatura auto-renovável (guideline 3.1.2). */}
          {Platform.OS === 'ios' ? (
            <View className="mt-6 flex-row flex-wrap justify-center gap-x-5 gap-y-2">
              <Pressable onPress={() => Linking.openURL(`${API_URL}/termos`)} hitSlop={6} className="py-1">
                <Text className="text-[13px] font-semibold text-lucrei-gold">Termos de uso</Text>
              </Pressable>
              <Pressable onPress={() => Linking.openURL(`${API_URL}/privacidade`)} hitSlop={6} className="py-1">
                <Text className="text-[13px] font-semibold text-lucrei-gold">Política de privacidade</Text>
              </Pressable>
            </View>
          ) : null}
        </ScrollView>
      )}
    </Screen>
  );
}
