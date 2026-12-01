import type { FastifyInstance } from 'fastify';
import type { Plan, User } from '@prisma/client';

import {
  cancelSubscription as cancelHypercashSubscription,
  createPaymentLink,
  deactivatePaymentLink,
  getSubscriptionByPaymentLinkId,
  priceToCents,
} from '../../hypercash-client';
import { inheritedGraceSince, planWhilePaymentPending } from '../../lib/billing-rules';
import { cancelLegacyMercadoPagoSubscription } from '../../lib/cancel-other-provider-subscription';
import { applyPercentOff, claimCouponRedemption, releaseCouponRedemption, validateCoupon } from '../../lib/coupons';
import { sendOpsAlertEmail } from '../../lib/email';
import { prisma } from '../../lib/prisma';
import { addDays } from '../../lib/pix-billing';
import { computeUpgradePreview, createProratedUpgradeCharge, findActivePaidCycle } from '../../lib/plan-upgrade';
import { getSalesLimitStatus } from '../../lib/sales-usage';
import { serializeUser, userWithPlan } from './serialize-user';

const TRIAL_DAYS = 15;
const BACK_URL = process.env.PUBLIC_APP_URL || 'https://lucrei-production-bce6.up.railway.app';

const selectPlanSchema = {
  type: 'object',
  required: ['key'],
  properties: {
    key: { type: 'string', minLength: 1 },
    couponCode: { type: 'string' },
  },
} as const;

type SelectPlanBody = { key: string; couponCode?: string };

const validateCouponSchema = {
  type: 'object',
  required: ['code'],
  properties: {
    code: { type: 'string', minLength: 1 },
  },
} as const;

type ValidateCouponBody = { code: string };

// Uma loja Shopee que já consumiu o teste grátis (em qualquer conta Lucrei -
// o shopeeShopId é único e persiste ao trocar de dono) não libera um novo
// período de teste, mesmo numa conta nova.
export async function resolveTrial(user: User, plan: Plan) {
  const now = new Date();

  // Teste grátis já em andamento (trialEndsAt preenchido e no futuro) -
  // escolher o MESMO plano de novo NO MEIO do teste (ex: pagar agora pra
  // sair do teste antes do prazo) não pode encerrar nem reiniciar ele, só
  // reservar o que vai cobrar quando o prazo ORIGINAL acabar. Bug reportado
  // ao vivo (1): escolher o mesmo plano durante o teste virava 'past_due' na
  // hora, cortando o teste antes do prazo - porque trialEndsAt já
  // preenchido também dispara "alreadyUsedTrial" abaixo, uma regra pensada
  // só pra impedir REINICIAR um teste já encerrado, não pra isso.
  // "user.planId === plan.id" é essencial aqui - bug reportado ao vivo (2):
  // sem essa checagem, migrar de plano (ex: Start em teste -> "Fazer
  // upgrade" pro Pro) preservava a elegibilidade de teste grátis pro Pro
  // também, mesmo ele não sendo elegível (plan.trialEligible=false) -
  // porque esse branch nem olhava pra qual plano estava sendo pedido.
  if (user.subscriptionStatus === 'trialing' && user.trialEndsAt && user.trialEndsAt > now && user.planId === plan.id) {
    const remainingDays = Math.max(1, Math.ceil((user.trialEndsAt.getTime() - now.getTime()) / (24 * 60 * 60 * 1000)));
    return { eligibleForTrial: true, trialEndsAt: user.trialEndsAt, trialDays: remainingDays };
  }

  const alreadyUsedTrial = Boolean(user.trialEndsAt);
  const taintedShop =
    plan.trialEligible && !alreadyUsedTrial
      ? await prisma.shop.findFirst({ where: { userId: user.id, trialConsumedAt: { not: null } } })
      : null;
  const eligibleForTrial = plan.trialEligible && !alreadyUsedTrial && !taintedShop;
  const trialEndsAt = eligibleForTrial ? addDays(now, TRIAL_DAYS) : alreadyUsedTrial ? user.trialEndsAt : null;
  return { eligibleForTrial, trialEndsAt, trialDays: eligibleForTrial ? TRIAL_DAYS : 0 };
}

async function markShopsTrialConsumed(userId: string) {
  await prisma.shop.updateMany({
    where: { userId, trialConsumedAt: null },
    data: { trialConsumedAt: new Date() },
  });
}

export async function plansRoutes(app: FastifyInstance) {
  app.get('/plans', async () => {
    const plans = await prisma.plan.findMany({ orderBy: { sortOrder: 'asc' } });
    return {
      plans: plans.map((plan) => ({
        key: plan.key,
        groupKey: plan.groupKey,
        billingPeriod: plan.billingPeriod,
        trialEligible: plan.trialEligible,
        name: plan.name,
        salesLimit: plan.salesLimit,
        integrationsLimit: plan.integrationsLimit,
        priceOriginal: plan.priceOriginal !== null ? Number(plan.priceOriginal) : null,
        priceCurrent: plan.priceCurrent !== null ? Number(plan.priceCurrent) : null,
      })),
    };
  });

  // Valor proporcional de cada plano mais caro, SE a conta pedisse upgrade
  // agora - só pra mostrar no card antes de qualquer clique (pedido ao
  // vivo: card mostrava o preço cheio, só a confirmação depois do toque
  // mostrava o valor de verdade, sem contexto nenhum). Não cria cobrança
  // nenhuma, só calcula (ver computeUpgradePreview) - plano sem valor
  // proporcional aplicável (já é o atual, downgrade, sem ciclo pago, etc)
  // simplesmente não entra no mapa devolvido.
  app.get('/plans/upgrade-preview', { onRequest: [app.authenticate] }, async (request, reply) => {
    const user = await prisma.user.findUniqueOrThrow({ where: { id: request.user.sub }, include: { plan: true } });
    const plans = await prisma.plan.findMany();

    const preview: Record<string, number> = {};
    await Promise.all(
      plans.map(async (plan) => {
        const amount = await computeUpgradePreview(user, plan);
        if (amount !== null) preview[plan.key] = amount;
      })
    );

    return reply.send(preview);
  });

  app.post<{ Body: SelectPlanBody }>(
    '/plans/select',
    { onRequest: [app.authenticate], schema: { body: selectPlanSchema } },
    async (request, reply) => {
      const plan = await prisma.plan.findUnique({ where: { key: request.body.key } });
      if (!plan) {
        return reply.status(404).send({ message: 'Plano não encontrado.' });
      }
      if (plan.priceCurrent === null) {
        return reply.status(400).send({ message: 'Este plano é sob consulta. Fale com nosso time de vendas.' });
      }

      let couponPercentOff: number | null = null;
      let couponId: string | null = null;
      if (request.body.couponCode) {
        const validation = await validateCoupon(request.body.couponCode, request.user.sub);
        if (!validation.ok) {
          return reply.status(400).send({ message: validation.message });
        }
        couponPercentOff = validation.coupon.percentOff;
        couponId = validation.coupon.id;
      }

      const user = await prisma.user.findUniqueOrThrow({ where: { id: request.user.sub }, include: { plan: true } });

      // Cliente já DENTRO de um teste grátis em andamento, escolhendo pagar
      // por conta própria - diferente de alguém assinando pela primeira vez
      // (que ainda deve só começar o teste grátis, sem cobrar nada).
      // Calculado em cima do "user" como veio do banco, antes de qualquer
      // escrita desta requisição. "user.planId === plan.id" é essencial -
      // bug reportado ao vivo: trocar de plano NO MEIO do teste (ex: Start
      // em teste -> "Fazer upgrade" pro Pro) marcava o USUÁRIO como
      // 'trialing' de novo no final da rota (ver mais abaixo), mesmo a
      // ASSINATURA já tendo sido criada certinho como 'past_due' (Pro não é
      // elegível a teste) - porque esse cálculo só olhava se a pessoa
      // estava trialing em QUALQUER coisa, não se era o mesmo plano pedido.
      const alreadyMidTrial =
        user.subscriptionStatus === 'trialing' &&
        user.trialEndsAt !== null &&
        user.trialEndsAt > new Date() &&
        user.planId === plan.id;

      try {
        const upgradeCharge = await createProratedUpgradeCharge(user, plan);
        if (upgradeCharge) {
          return reply.send({
            ...(await serializeUser(user)),
            checkoutUrl: upgradeCharge.checkoutUrl,
            upgradeAmount: upgradeCharge.amount,
          });
        }
      } catch (err) {
        app.log.error(err);
        return reply.status(502).send({ message: 'Não foi possível calcular o upgrade agora. Tente novamente em instantes.' });
      }

      if (user.plan && user.plan.id !== plan.id) {
        const activeCycle = await findActivePaidCycle(user);
        if (activeCycle) {
          return reply.status(400).send({
            message: `Seu plano atual já está pago até ${new Intl.DateTimeFormat('pt-BR').format(activeCycle.currentPeriodEnd)}. Pra não perder esse período, a troca para um plano de valor igual ou menor só é possível depois da renovação.`,
          });
        }
      }

      // Segurança pra conta que ainda tivesse uma assinatura presa na
      // Mercado Pago de antes da migração pra HyperCash.
      try {
        await cancelLegacyMercadoPagoSubscription(app, user.id);
      } catch (err) {
        app.log.error(err);
        return reply.status(502).send({ message: 'Não foi possível cancelar sua assinatura anterior. Tente novamente em instantes.' });
      }

      let subscription = await prisma.subscription.findFirst({
        where: { userId: user.id, provider: 'hypercash', status: { not: 'canceled' } },
        orderBy: { createdAt: 'desc' },
      });

      let trialEndsAt = user.trialEndsAt;
      let subscriptionCreatedNow = false;

      // Plano que vale (limites) enquanto essa troca não for paga - nunca um
      // plano mais caro sem pagamento (ver planWhilePaymentPending). Quando
      // fica diferente do escolhido, o escolhido vai pra
      // Subscription.pendingPlanId e só é aplicado quando a HyperCash
      // confirmar o pagamento (handleHypercashSubscriptionEvent /
      // reconcileHypercashSubscription). Antes o planId trocava na hora:
      // alternar planos dava os limites do Pro/Master sem pagar nada.
      const effectivePlan = alreadyMidTrial ? plan : planWhilePaymentPending(user.plan, plan);
      const pendingPlanId = effectivePlan.id === plan.id ? null : plan.id;

      // Plano diferente do que a assinatura existente cobre (o pendente, se
      // houver, senão o atual da conta) - cancela a assinatura antiga na
      // HyperCash (se já tinha sido paga alguma vez), desativa o link e
      // cancela a assinatura local, começando do zero pro plano novo. Mesmo
      // plano = reaproveita (retry, duplo toque, ou voltando a pagar depois
      // de past_due).
      const subscriptionPlanId = subscription?.pendingPlanId ?? user.planId;
      if (subscription && subscriptionPlanId !== plan.id) {
        if (subscription.providerSubscriptionId) {
          try {
            // Assinatura de cartão viva (ex: past_due por renovação recusada)
            // continuaria sendo retentada pela HyperCash depois de só
            // desativar o link - cancela de verdade antes de trocar.
            const hcSubscription = await getSubscriptionByPaymentLinkId(subscription.providerSubscriptionId);
            if (hcSubscription) await cancelHypercashSubscription(hcSubscription.id);
          } catch (err) {
            app.log.error(err);
            sendOpsAlertEmail(
              app,
              'Falha ao cancelar assinatura HyperCash na troca de plano',
              `userId: ${user.id}\nsubscriptionId: ${subscription.id}\nerro: ${err instanceof Error ? err.message : String(err)}`
            ).catch(() => {});
            return reply.status(502).send({ message: 'Não foi possível cancelar sua assinatura anterior. Tente novamente em instantes.' });
          }
          try {
            await deactivatePaymentLink(subscription.providerSubscriptionId);
          } catch (err) {
            app.log.error(err);
          }
        }
        await prisma.subscription.update({ where: { id: subscription.id }, data: { status: 'canceled' } });
        subscription = null;
      }

      if (!subscription) {
        const trial = await resolveTrial(user, plan);
        trialEndsAt = trial.trialEndsAt;

        // Assinatura sem teste grátis nasce past_due ainda não paga - a
        // carência dela herda o "desde quando" da assinatura anterior da
        // conta (de qualquer status/provedor), em vez de recomeçar do zero
        // (ver inheritedGraceSince). Sem isso, trocar de plano ou cancelar e
        // assinar de novo reiniciava os 7 dias a cada vez.
        const previousSubscription = trial.eligibleForTrial
          ? null
          : await prisma.subscription.findFirst({ where: { userId: user.id }, orderBy: { createdAt: 'desc' } });

        // Cupom aplicado ao começar o teste grátis: conta como uso do cupom
        // AGORA (decisão do Filipe, 01/12/2026). Antes o desconto ficava
        // gravado na assinatura sem registrar uso nenhum - valia pra sempre
        // depois do teste mesmo com o cupom já vencido ou no limite de usos,
        // e um cupom "máx. N usos" podia ser usado por quantas contas em teste
        // quisessem. Sem teste grátis, o cupom continua sendo gasto só quando
        // o link de cobrança de verdade é gerado (mais abaixo).
        const claimCouponForTrial = trial.eligibleForTrial && couponId !== null;
        if (claimCouponForTrial) {
          const claim = await claimCouponRedemption(couponId!, user.id);
          if (!claim.ok) return reply.status(400).send({ message: claim.message });
        }

        try {
          subscription = await prisma.subscription.create({
            data: {
              userId: user.id,
              provider: 'hypercash',
              status: trial.eligibleForTrial ? 'trialing' : 'past_due',
              currentPeriodEnd: trial.eligibleForTrial ? trial.trialEndsAt : inheritedGraceSince(previousSubscription),
              pendingCouponPercentOff: couponPercentOff,
              // Teste grátis libera o plano escolhido na hora (abaixo) - nada pendente.
              pendingPlanId: trial.eligibleForTrial ? null : pendingPlanId,
            },
          });
        } catch (err) {
          // Não deixa o uso do cupom registrado sem assinatura nenhuma.
          if (claimCouponForTrial) await releaseCouponRedemption(couponId!, user.id).catch(() => {});
          throw err;
        }
        subscriptionCreatedNow = true;

        if (trial.eligibleForTrial) {
          await markShopsTrialConsumed(user.id);
        }
      }

      // Só entra em "teste grátis, sem cobrar nada" quando NÃO é alguém já
      // em teste escolhendo pagar - essa pessoa cai direto pra geração do
      // link de pagamento de verdade logo abaixo, com o status continuando
      // 'trialing' até o pagamento confirmar via webhook.
      if (subscription.status === 'trialing' && !alreadyMidTrial) {
        const updated = await prisma.user.update({
          where: { id: user.id },
          data: { planId: plan.id, subscriptionStatus: 'trialing', trialEndsAt },
          include: userWithPlan,
        });
        return reply.send({ ...(await serializeUser(updated)), checkoutUrl: null });
      }

      // Reaproveita o link já gerado numa tentativa anterior pro MESMO plano
      // (retry/duplo toque) - exceto quando um cupom está sendo aplicado
      // AGORA, que precisa de um link novo com o valor certo (o antigo não
      // tem como ter o desconto aplicado retroativamente).
      const needsNewLink = !subscription.providerSubscriptionId || !subscription.lastInvoiceUrl || couponId !== null;

      let checkoutUrl: string | null;
      if (!needsNewLink) {
        checkoutUrl = subscription.lastInvoiceUrl;
      } else {
        // Reserva o cupom ANTES de gerar o link com desconto, de forma
        // atômica (ver claimCouponRedemption) - antes a gravação vinha depois
        // do link e duas requisições simultâneas passavam as duas pela
        // validação (limite global estourado, ou 500 com o link com desconto
        // já criado). Se o link falhar, a reserva é desfeita logo abaixo.
        if (couponId) {
          const claim = await claimCouponRedemption(couponId, user.id);
          if (!claim.ok) {
            // Assinatura criada agora nesta requisição já nasceu com o
            // desconto gravado - sem limpar, uma nova tentativa sem cupom
            // herdaria o desconto que acabou de ser recusado.
            if (subscriptionCreatedNow) {
              await prisma.subscription.update({ where: { id: subscription.id }, data: { pendingCouponPercentOff: null } });
            }
            return reply.status(400).send({ message: claim.message });
          }
        }

        if (subscription.providerSubscriptionId && couponId !== null) {
          try {
            await deactivatePaymentLink(subscription.providerSubscriptionId);
          } catch (err) {
            app.log.error(err);
          }
        }

        const effectivePercentOff = couponPercentOff ?? subscription.pendingCouponPercentOff;
        const amount = effectivePercentOff != null ? applyPercentOff(Number(plan.priceCurrent), effectivePercentOff) : Number(plan.priceCurrent);

        let link;
        try {
          link = await createPaymentLink({
            name: `Lucrei - Plano ${plan.name}`,
            priceCents: priceToCents(amount),
            isRecurring: true,
            frequency: plan.billingPeriod === 'annual' ? 'annual' : 'monthly',
            successRedirectUrl: `${BACK_URL}/planos`,
          });
          checkoutUrl = link.checkoutUrl;
        } catch (err) {
          app.log.error(err);
          if (couponId) {
            await releaseCouponRedemption(couponId, user.id).catch((releaseErr) =>
              app.log.error({ err: releaseErr, couponId, userId: user.id }, 'Falha ao devolver a reserva do cupom.')
            );
          }
          // Achado ao vivo (14-15/10): a Mercado Pago ficou sem permissão de
          // cobrar e ninguém soube até um cliente tentar pagar - mesmo
          // alerta aqui, pro mesmo nunca acontecer de novo em silêncio com a
          // HyperCash.
          sendOpsAlertEmail(
            app,
            'Falha ao criar cobrança (HyperCash)',
            `userId: ${request.user.sub}\nplano: ${plan.key}\nerro: ${err instanceof Error ? err.message : String(err)}`
          ).catch(() => {});
          return reply.status(502).send({ message: 'Não foi possível configurar a cobrança agora. Tente novamente em instantes.' });
        }

        subscription = await prisma.subscription.update({
          where: { id: subscription.id },
          data: { providerSubscriptionId: link.id, lastInvoiceUrl: checkoutUrl, pendingCouponPercentOff: effectivePercentOff },
        });

        // O cupom continua só sendo gasto numa cobrança de verdade (reserva
        // logo acima, desfeita se o link falhar) - nunca em só escolher o
        // plano (cliente elegível pro teste grátis nunca deveria gastar cupom
        // nenhum).
      }

      // Assinatura reaproveitada (mesmo plano) já tem o pendente certo; só
      // corrige se divergir (ex: assinatura de antes desta coluna existir).
      if (subscription.pendingPlanId !== pendingPlanId) {
        subscription = await prisma.subscription.update({ where: { id: subscription.id }, data: { pendingPlanId } });
      }

      const updated = await prisma.user.update({
        where: { id: user.id },
        // effectivePlan, não plan - o plano escolhido mais caro só entra
        // quando o pagamento confirmar (ver pendingPlanId acima).
        data: { planId: effectivePlan.id, subscriptionStatus: alreadyMidTrial ? 'trialing' : 'past_due', trialEndsAt },
        include: userWithPlan,
      });

      return reply.send({ ...(await serializeUser(updated)), checkoutUrl });
    }
  );

  // Prévia do desconto antes do usuário confirmar - não reserva nem gasta o
  // cupom (só /plans/select faz isso), é só validação/exibição.
  app.post<{ Body: ValidateCouponBody }>(
    '/coupons/validate',
    {
      onRequest: [app.authenticate],
      schema: { body: validateCouponSchema },
      // Sem limite próprio, dava pra testar centenas de códigos por minuto
      // (só o limite geral de 300/min por IP) até achar um cupom válido.
      // Por conta (não só IP), já que a rota exige login; preHandler porque
      // request.user só existe depois do authenticate.
      config: {
        rateLimit: {
          max: 20,
          timeWindow: '10 minutes',
          hook: 'preHandler',
          keyGenerator: (request) => `coupon:${request.user?.sub ?? request.ip}`,
        },
      },
    },
    async (request, reply) => {
      const validation = await validateCoupon(request.body.code, request.user.sub);
      if (!validation.ok) {
        return reply.status(400).send({ message: validation.message });
      }
      return reply.send({ code: validation.coupon.code, percentOff: validation.coupon.percentOff });
    }
  );

  app.get('/plans/usage', { onRequest: [app.authenticate] }, async (request, reply) => {
    const user = await prisma.user.findUniqueOrThrow({ where: { id: request.user.sub }, include: { plan: true } });
    const status = await getSalesLimitStatus(user);
    return reply.send(status);
  });

  app.get('/plans/checkout-url', { onRequest: [app.authenticate] }, async (request, reply) => {
    const subscription = await prisma.subscription.findFirst({
      where: { userId: request.user.sub, provider: 'hypercash' },
      orderBy: { createdAt: 'desc' },
    });
    return reply.send({ checkoutUrl: subscription?.lastInvoiceUrl ?? null });
  });

  app.post('/plans/cancel', { onRequest: [app.authenticate] }, async (request, reply) => {
    const subscription = await prisma.subscription.findFirst({
      where: { userId: request.user.sub, status: { not: 'canceled' } },
      orderBy: { createdAt: 'desc' },
    });

    // Assinatura Apple IAP não tem API pra cancelar por fora - só a própria
    // pessoa, pelo Ajustes do iPhone ou pela tela de assinaturas da App
    // Store. Aqui só avisa isso, sem tocar em nada local: cancelar ali
    // dispara DID_CHANGE_RENEWAL_STATUS/EXPIRED, e é o webhook
    // (/billing/apple/webhook) que vai refletir isso de verdade quando
    // acontecer - "cancelado" antes disso seria mentira (o acesso continua
    // pago até o fim do período já cobrado).
    if (subscription?.provider === 'apple_iap') {
      return reply.status(400).send({
        message: 'Essa assinatura foi feita pela App Store. Pra cancelar, vá em Ajustes > seu nome > Assinaturas no iPhone.',
      });
    }

    if (subscription?.providerSubscriptionId) {
      // Antes, falha ao cancelar na HyperCash só virava log e a assinatura
      // era marcada 'canceled' aqui mesmo assim - o cartão continuava sendo
      // cobrado e os webhooks seguintes eram ignorados (assinatura já
      // "cancelada" localmente). Agora, se não deu pra cancelar a cobrança
      // recorrente de verdade, não mexe em nada local: devolve 502 pra
      // pessoa tentar de novo e alerta ops.
      try {
        const hcSubscription = await getSubscriptionByPaymentLinkId(subscription.providerSubscriptionId);
        if (hcSubscription) {
          await cancelHypercashSubscription(hcSubscription.id);
        }
      } catch (err) {
        app.log.error(err);
        sendOpsAlertEmail(
          app,
          'Falha ao cancelar assinatura HyperCash (/plans/cancel)',
          `userId: ${request.user.sub}\nsubscriptionId: ${subscription.id}\nerro: ${err instanceof Error ? err.message : String(err)}`
        ).catch(() => {});
        return reply.status(502).send({ message: 'Não foi possível cancelar sua assinatura agora. Tente novamente em instantes.' });
      }
      // Desativar o link é só pra ninguém pagar ele de novo - a cobrança
      // recorrente já foi cancelada acima, então falha aqui não segura o
      // cancelamento (e se alguém pagar mesmo assim, o webhook de "ativa"
      // numa assinatura cancelada já alerta ops).
      try {
        await deactivatePaymentLink(subscription.providerSubscriptionId);
      } catch (err) {
        app.log.error(err);
      }
      await prisma.subscription.update({ where: { id: subscription.id }, data: { status: 'canceled' } });
    } else if (subscription) {
      // Em teste grátis (nunca gerou link de pagamento) - só cancela local.
      await prisma.subscription.update({ where: { id: subscription.id }, data: { status: 'canceled' } });
    }

    const user = await prisma.user.update({
      where: { id: request.user.sub },
      data: { subscriptionStatus: 'canceled' },
      include: userWithPlan,
    });
    return reply.send(await serializeUser(user));
  });
}
