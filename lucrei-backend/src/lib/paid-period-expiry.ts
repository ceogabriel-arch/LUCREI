import type { FastifyBaseLogger, FastifyInstance } from 'fastify';

import { getSubscriptionByPaymentLinkId } from '../hypercash-client';
import { PAID_PERIOD_TOLERANCE_DAYS } from './billing-rules';
import { sendOpsAlertEmail } from './email';
import { prisma } from './prisma';
import { sendPushNotification } from './push-notifications';
import { resolveHypercashStatus } from './subscription-sync';

// Achado ao vivo (01/12/2026): conta que pagou só a 1ª mensalidade continuava
// 'active' semanas depois do mês pago acabar. O app só saía de 'active'
// quando a HyperCash AVISAVA (webhook ou /auth/me) que a assinatura tinha
// falhado/pausado - nada próprio do Lucrei olhava pra data. Se a HyperCash
// continuava dizendo "active" (ou o aviso se perdia), o acesso ficava
// liberado pra sempre sem pagamento.
//
// Agora a data do fim do período pago (Subscription.currentPeriodEnd, só
// avançada quando um pagamento novo é confirmado) manda, em duas fases
// (decisão do Filipe):
// 1. Mês pago acabou sem renovação -> AVISO: paymentDueAt = agora + 2 dias.
//    Conta continua liberada, o app mostra "pague até DD/MM" e chega um push.
// 2. Passou de paymentDueAt sem pagamento -> 'past_due'. Daí valem as regras
//    que já existiam: valores borrados na hora e sincronização travada
//    depois da carência de 7 dias, contada a partir de paymentDueAt (ver
//    subscription-access.ts).
// Pagamento confirmado em qualquer fase (webhook, /auth/me ou aqui mesmo,
// consultando a HyperCash) avança currentPeriodEnd e zera paymentDueAt.

const DAY_MS = 24 * 60 * 60 * 1000;
const WATCHDOG_INTERVAL_MS = 60 * 60 * 1000;

// Só provedores em que a renovação depende de um pagamento novo que o
// Lucrei registra em currentPeriodEnd. Apple IAP fica de fora: a Apple manda
// expiresDate em toda transação/notificação (ver apple-iap/routes.ts).
const PROVIDERS_WITH_PERIOD_CHECK = ['hypercash', 'mercado_pago_pix'] as const;

export function paymentDueDate(now = Date.now()): Date {
  return new Date(now + PAID_PERIOD_TOLERANCE_DAYS * DAY_MS);
}

type SubscriptionLike = {
  provider: string;
  status: string;
  currentPeriodEnd: Date | null;
  paymentDueAt: Date | null;
};

/** Mês pago acabou e ainda não tem aviso em andamento -> hora de avisar. */
export function needsPaymentWarning(subscription: SubscriptionLike, now = Date.now()): boolean {
  if (!(PROVIDERS_WITH_PERIOD_CHECK as readonly string[]).includes(subscription.provider)) return false;
  if (subscription.status !== 'active') return false;
  if (!subscription.currentPeriodEnd || subscription.currentPeriodEnd.getTime() > now) return false;
  return subscription.paymentDueAt === null;
}

/** Aviso dado e o prazo pra pagar já passou -> vira pagamento em atraso. */
export function isPaymentWarningExpired(subscription: SubscriptionLike, now = Date.now()): boolean {
  if (!(PROVIDERS_WITH_PERIOD_CHECK as readonly string[]).includes(subscription.provider)) return false;
  if (subscription.status !== 'active') return false;
  if (!subscription.currentPeriodEnd || subscription.currentPeriodEnd.getTime() > now) return false;
  return subscription.paymentDueAt !== null && subscription.paymentDueAt.getTime() <= now;
}

type ExpiryResult = { warned: number; expired: number; renewed: number; alerted: number };

function formatDate(date: Date) {
  return date.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit' });
}

/**
 * Passa por toda assinatura 'active' cujo mês pago já acabou.
 * HyperCash: antes de avisar ou bloquear, consulta a HyperCash - se ela
 * mostra um período pago mais novo (renovação paga cujo webhook se perdeu),
 * só grava a data nova e zera o aviso. Erro ao consultar = não mexe (tenta
 * de novo na próxima rodada): nunca avisa nem bloqueia na dúvida.
 * Pix (Mercado Pago): não tem renovação automática; o 'past_due' aqui é o
 * mesmo que ensureCurrentPixCharge (pix-billing.ts) já aplica quando a
 * pessoa abre a tela de plano.
 *
 * O usuário só é marcado 'past_due' se essa for a assinatura atual dele (a
 * mais recente não cancelada) e ele ainda estiver 'active' - não sobrescreve
 * uma assinatura mais nova de outro provedor (ex: Apple).
 */
export async function expireOverduePaidPeriods(
  logger?: FastifyBaseLogger,
  alert?: (subject: string, body: string) => Promise<void>
): Promise<ExpiryResult> {
  const now = Date.now();
  const result: ExpiryResult = { warned: 0, expired: 0, renewed: 0, alerted: 0 };
  // Resumo por e-mail pro dono conferir no painel da HyperCash - se alguém
  // que pagou cair aqui por um dado errado da HyperCash, dá pra ver na hora.
  const warnedLines: string[] = [];
  const expiredLines: string[] = [];

  const candidates = await prisma.subscription.findMany({
    where: {
      provider: { in: [...PROVIDERS_WITH_PERIOD_CHECK] },
      status: 'active',
      OR: [{ currentPeriodEnd: { lte: new Date(now) } }, { currentPeriodEnd: null }],
    },
  });

  for (const candidate of candidates) {
    const subscription = { ...candidate };

    if (subscription.provider === 'hypercash') {
      if (!subscription.providerSubscriptionId) continue;
      let hc;
      try {
        hc = await getSubscriptionByPaymentLinkId(subscription.providerSubscriptionId);
      } catch (err) {
        logger?.error({ err, subscriptionId: subscription.id }, 'watchdog: falha ao consultar HyperCash antes de avisar/bloquear período vencido');
        continue;
      }

      const hcPeriodEnd = hc?.currentPeriodEnd ? new Date(hc.currentPeriodEnd) : null;
      if (hcPeriodEnd && (!subscription.currentPeriodEnd || hcPeriodEnd.getTime() > subscription.currentPeriodEnd.getTime())) {
        // HyperCash conhece um período mais novo que o nosso (renovação paga).
        await prisma.subscription.update({
          where: { id: subscription.id },
          data: { currentPeriodEnd: hcPeriodEnd, paymentDueAt: null },
        });
        subscription.currentPeriodEnd = hcPeriodEnd;
        subscription.paymentDueAt = null;
      }

      if (!subscription.currentPeriodEnd) {
        // 'active' sem data de fim nem aqui nem na HyperCash - não dá pra
        // afirmar que venceu. Alerta pra conferir à mão em vez de bloquear.
        result.alerted++;
        await alert?.(
          '[Cobrança] Assinatura ativa sem data de fim do período pago',
          `subscriptionId: ${subscription.id}\nuserId: ${subscription.userId}\nstatus HyperCash: ${hc?.status ?? 'sem assinatura no link'}\nconferir no painel da HyperCash se está paga.`
        );
        continue;
      }

      if (subscription.currentPeriodEnd.getTime() > now) {
        result.renewed++;
        continue;
      }

      // A HyperCash já diz que falhou/cancelou - o webhook/reconciliação
      // cuidam disso com as regras de sempre; aqui só o caso "active" parado.
      if (hc && resolveHypercashStatus(hc.status, subscription.currentPeriodEnd, 'active', now) !== 'active') continue;
    }

    if (!subscription.currentPeriodEnd) continue;

    const user = await prisma.user.findUnique({ where: { id: subscription.userId } });

    if (needsPaymentWarning(subscription, now)) {
      const dueAt = paymentDueDate(now);
      await prisma.subscription.update({ where: { id: subscription.id }, data: { paymentDueAt: dueAt } });
      result.warned++;
      warnedLines.push(
        `${user?.email ?? subscription.userId} - período pago até ${formatDate(subscription.currentPeriodEnd)} - prazo pra pagar: ${formatDate(dueAt)}`
      );
      if (user?.pushToken) {
        await sendPushNotification(
          user.pushToken,
          'Seu plano Lucrei venceu',
          `Faça o pagamento até ${formatDate(dueAt)} pra continuar vendo seu lucro sem interrupção.`
        ).catch((err) => logger?.error({ err }, 'watchdog: falha ao enviar push de vencimento'));
      }
      logger?.warn({ subscriptionId: subscription.id, userId: subscription.userId, dueAt }, 'watchdog: mês pago vencido - aviso de pagamento iniciado');
      continue;
    }

    if (!isPaymentWarningExpired(subscription, now)) continue;

    const latest = await prisma.subscription.findFirst({
      where: { userId: subscription.userId, status: { not: 'canceled' } },
      orderBy: { createdAt: 'desc' },
    });
    const isCurrent = latest?.id === subscription.id && user?.subscriptionStatus === 'active';

    await prisma.$transaction([
      prisma.subscription.update({ where: { id: subscription.id }, data: { status: 'past_due' } }),
      ...(isCurrent
        ? [prisma.user.update({ where: { id: subscription.userId }, data: { subscriptionStatus: 'past_due' } })]
        : []),
    ]);
    result.expired++;
    expiredLines.push(
      `${user?.email ?? subscription.userId} - prazo pra pagar era ${formatDate(subscription.paymentDueAt!)}${isCurrent ? '' : ' (assinatura antiga; conta não alterada)'}`
    );
    logger?.warn(
      { subscriptionId: subscription.id, userId: subscription.userId, paymentDueAt: subscription.paymentDueAt, userUpdated: isCurrent },
      'watchdog: prazo de pagamento vencido - marcado como past_due'
    );
  }

  if (warnedLines.length > 0 || expiredLines.length > 0) {
    const parts: string[] = [];
    if (warnedLines.length > 0) {
      parts.push(`Aviso de vencimento enviado (2 dias pra pagar, acesso continua liberado):\n${warnedLines.join('\n')}`);
    }
    if (expiredLines.length > 0) {
      parts.push(`Prazo esgotado - agora em pagamento em atraso (valores ocultos, 7 dias de carência):\n${expiredLines.join('\n')}`);
    }
    await alert?.(
      `[Cobrança] ${warnedLines.length} aviso(s) de vencimento, ${expiredLines.length} conta(s) em atraso`,
      `${parts.join('\n\n')}\n\nConferido na HyperCash antes. Se alguém aqui pagou, confira no painel - o próximo pagamento/webhook libera sozinho.`
    );
  }

  return result;
}

export function startPaidPeriodExpiryWatchdog(app: FastifyInstance): void {
  const logger = app.log;
  const alert = (subject: string, body: string) => sendOpsAlertEmail(app, subject, body).catch(() => {});
  const run = () => {
    expireOverduePaidPeriods(logger, alert)
      .then((r) => {
        if (r.warned || r.expired || r.renewed || r.alerted) logger.info(r, 'watchdog: períodos pagos verificados');
      })
      .catch((err) => {
        logger.error({ err }, 'watchdog: falha ao verificar períodos pagos vencidos');
      });
  };
  run();
  setInterval(run, WATCHDOG_INTERVAL_MS).unref();
}
