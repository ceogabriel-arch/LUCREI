import type { FastifyInstance } from 'fastify';

const PUBLIC_APP_URL = process.env.PUBLIC_APP_URL || 'https://lucrei-production-bce6.up.railway.app';
const LOGO_URL = `${PUBLIC_APP_URL}/email/logo.png`;

export async function sendPasswordResetEmail(app: FastifyInstance, to: string, resetLink: string) {
  const apiKey = process.env.RESEND_API_KEY;

  if (!apiKey) {
    app.log.info(`[email] RESEND_API_KEY não configurado — link de redefinição para ${to}: ${resetLink}`);
    return;
  }

  const html = `<meta charset="utf-8">
<meta name="color-scheme" content="light only">
<meta name="supported-color-schemes" content="light only">
<style>
  /* O Gmail (app Android/iOS) escurece o fundo sozinho no modo escuro do
     aparelho, ignorando color-scheme e até bgcolor inline. [data-ogsb] e
     [data-ogsc] são os atributos que o próprio Gmail injeta nesse processo -
     truque documentado pra sobrescrever de volta o branco original. */
  .lucrei-wrap, .lucrei-card, [data-ogsb] { background-color:#FFFFFF !important; }
  .lucrei-page { background-color:#F7F7F5 !important; }
  .lucrei-text, [data-ogsc] { color:#1a1a1a !important; }
</style>
<body class="lucrei-page" style="background-color:#F7F7F5;margin:0;padding:0;">
<table role="presentation" width="100%" bgcolor="#F7F7F5" class="lucrei-page" style="background-color:#F7F7F5;padding:32px 0;">
  <tr>
    <td align="center">
      <table role="presentation" width="480" bgcolor="#FFFFFF" class="lucrei-card" style="background-color:#FFFFFF;max-width:480px;padding:32px 24px;border-radius:16px;font-family:Arial,Helvetica,sans-serif;color:#1a1a1a;">
        <tr>
          <td align="center" bgcolor="#FFFFFF" class="lucrei-card" style="background-color:#FFFFFF;padding-bottom:24px;">
            <img src="${LOGO_URL}" alt="Lucrei" width="120" style="display:block;" />
          </td>
        </tr>
        <tr>
          <td bgcolor="#FFFFFF" class="lucrei-card">
            <p class="lucrei-text" style="color:#1a1a1a;">Recebemos um pedido para redefinir a senha da sua conta Lucrei.</p>
          </td>
        </tr>
        <tr>
          <td align="center" bgcolor="#FFFFFF" class="lucrei-card" style="padding:20px 0;">
            <a href="${resetLink}" style="background:#D4AF37;color:#0A0A0B;text-decoration:none;font-weight:bold;padding:12px 24px;border-radius:8px;display:inline-block;">Criar nova senha</a>
          </td>
        </tr>
        <tr>
          <td bgcolor="#FFFFFF" class="lucrei-card">
            <p style="color:#666;font-size:13px;">Se você não pediu isso, pode ignorar este e-mail.</p>
          </td>
        </tr>
      </table>
    </td>
  </tr>
</table>
</body>`;

  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: process.env.RESEND_FROM_EMAIL || 'Lucrei <onboarding@resend.dev>',
      to,
      subject: 'Redefinir sua senha do Lucrei',
      html,
    }),
  });

  if (!response.ok) {
    const body = await response.text().catch(() => '');
    app.log.error(`Falha ao enviar e-mail de redefinição de senha: ${response.status} ${body}`);
  }
}

// "Confirme seu e-mail" depois do cadastro por senha (ver
// modules/email-verification). Mesmo visual do e-mail de redefinição. O
// aviso de "não foi você?" importa: quem clica confirma a conta, então
// alguém que recebeu isso sem ter se cadastrado não deve clicar.
export async function sendEmailVerificationEmail(app: FastifyInstance, to: string, verifyLink: string) {
  const apiKey = process.env.RESEND_API_KEY;

  if (!apiKey) {
    app.log.info(`[email] RESEND_API_KEY não configurado — link de confirmação de e-mail para ${to}: ${verifyLink}`);
    return;
  }

  const html = `<meta charset="utf-8">
<meta name="color-scheme" content="light only">
<meta name="supported-color-schemes" content="light only">
<style>
  .lucrei-wrap, .lucrei-card, [data-ogsb] { background-color:#FFFFFF !important; }
  .lucrei-page { background-color:#F7F7F5 !important; }
  .lucrei-text, [data-ogsc] { color:#1a1a1a !important; }
</style>
<body class="lucrei-page" style="background-color:#F7F7F5;margin:0;padding:0;">
<table role="presentation" width="100%" bgcolor="#F7F7F5" class="lucrei-page" style="background-color:#F7F7F5;padding:32px 0;">
  <tr>
    <td align="center">
      <table role="presentation" width="480" bgcolor="#FFFFFF" class="lucrei-card" style="background-color:#FFFFFF;max-width:480px;padding:32px 24px;border-radius:16px;font-family:Arial,Helvetica,sans-serif;color:#1a1a1a;">
        <tr>
          <td align="center" bgcolor="#FFFFFF" class="lucrei-card" style="background-color:#FFFFFF;padding-bottom:24px;">
            <img src="${LOGO_URL}" alt="Lucrei" width="120" style="display:block;" />
          </td>
        </tr>
        <tr>
          <td bgcolor="#FFFFFF" class="lucrei-card">
            <p class="lucrei-text" style="color:#1a1a1a;">Falta pouco! Confirme que este e-mail é seu para proteger sua conta Lucrei.</p>
          </td>
        </tr>
        <tr>
          <td align="center" bgcolor="#FFFFFF" class="lucrei-card" style="padding:20px 0;">
            <a href="${verifyLink}" style="background:#D4AF37;color:#0A0A0B;text-decoration:none;font-weight:bold;padding:12px 24px;border-radius:8px;display:inline-block;">Confirmar e-mail</a>
          </td>
        </tr>
        <tr>
          <td bgcolor="#FFFFFF" class="lucrei-card">
            <p style="color:#666;font-size:13px;">O link vale por 48 horas. Se você não criou uma conta no Lucrei, não clique no botão - pode ignorar este e-mail.</p>
          </td>
        </tr>
      </table>
    </td>
  </tr>
</table>
</body>`;

  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: process.env.RESEND_FROM_EMAIL || 'Lucrei <onboarding@resend.dev>',
      to,
      subject: 'Confirme seu e-mail no Lucrei',
      html,
    }),
  });

  if (!response.ok) {
    const body = await response.text().catch(() => '');
    app.log.error(`Falha ao enviar e-mail de confirmação: ${response.status} ${body}`);
  }
}

// Nome de loja vem do marketplace (escolhido pelo próprio lojista lá) - sem
// escapar, um nome com HTML virava link/imagem/texto falso dentro de um
// e-mail oficial do Lucrei.
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export async function sendShopReconnectAttemptEmail(
  app: FastifyInstance,
  to: string,
  rawShopName: string,
  rawMarketplaceName: string = 'Shopee'
) {
  const apiKey = process.env.RESEND_API_KEY;
  const shopName = escapeHtml(rawShopName);
  const marketplaceName = escapeHtml(rawMarketplaceName);
  const html = `<meta charset="utf-8">
<meta name="color-scheme" content="light only">
<meta name="supported-color-schemes" content="light only">
<style>
  .lucrei-wrap, .lucrei-card, [data-ogsb] { background-color:#FFFFFF !important; }
  .lucrei-page { background-color:#F7F7F5 !important; }
  .lucrei-text, [data-ogsc] { color:#1a1a1a !important; }
</style>
<body class="lucrei-page" style="background-color:#F7F7F5;margin:0;padding:0;">
<table role="presentation" width="100%" bgcolor="#F7F7F5" class="lucrei-page" style="background-color:#F7F7F5;padding:32px 0;">
  <tr>
    <td align="center">
      <table role="presentation" width="480" bgcolor="#FFFFFF" class="lucrei-card" style="background-color:#FFFFFF;max-width:480px;padding:32px 24px;border-radius:16px;font-family:Arial,Helvetica,sans-serif;color:#1a1a1a;">
        <tr>
          <td align="center" bgcolor="#FFFFFF" class="lucrei-card" style="background-color:#FFFFFF;padding-bottom:24px;">
            <img src="${LOGO_URL}" alt="Lucrei" width="120" style="display:block;" />
          </td>
        </tr>
        <tr>
          <td bgcolor="#FFFFFF" class="lucrei-card">
            <p class="lucrei-text" style="color:#1a1a1a;">Alguém tentou conectar a loja ${marketplaceName} <strong>${shopName}</strong> em outra conta Lucrei, mas ela já está conectada na sua conta - por isso bloqueamos a tentativa.</p>
            <p class="lucrei-text" style="color:#1a1a1a;">Se foi você mesmo (por exemplo, testando em outra conta), pode ignorar este e-mail. Se não reconhece essa tentativa, recomendamos trocar a senha da sua conta ${marketplaceName}.</p>
          </td>
        </tr>
        <tr>
          <td bgcolor="#FFFFFF" class="lucrei-card">
            <p style="color:#666;font-size:13px;">Dúvidas? Fale com a gente em suporte@lucreiapp.com.</p>
          </td>
        </tr>
      </table>
    </td>
  </tr>
</table>
</body>`;

  if (!apiKey) {
    app.log.info(`[email] RESEND_API_KEY não configurado — alerta de tentativa de reconexão para ${to} (loja ${rawShopName})`);
    return;
  }

  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: process.env.RESEND_FROM_EMAIL || 'Lucrei <onboarding@resend.dev>',
      to,
      subject: `Tentativa de conectar ${rawShopName} em outra conta`,
      html,
    }),
  });

  if (!response.ok) {
    const body = await response.text().catch(() => '');
    app.log.error(`Falha ao enviar alerta de tentativa de reconexão: ${response.status} ${body}`);
  }
}

const SUPPORT_EMAIL = 'suporte@lucreiapp.com';

// Sem painel administrativo pro programa de conquistas - o time recebe o
// pedido de resgate direto por e-mail e trata manualmente (fica também
// gravado no banco via RewardClaim, então não se perde se o e-mail falhar).
export async function sendRewardClaimEmail(
  app: FastifyInstance,
  claim: {
    userEmail: string;
    tierThreshold: number;
    reward: string;
    fullName: string;
    phone: string | null;
    addressLine: string;
    city: string;
    state: string;
    zipCode: string;
  }
) {
  const apiKey = process.env.RESEND_API_KEY;
  const subject = `Resgate de recompensa: ${claim.reward} (${claim.userEmail})`;
  const details =
    `Usuário: ${claim.userEmail}\n` +
    `Patamar: R$ ${claim.tierThreshold.toLocaleString('pt-BR')}\n` +
    `Recompensa: ${claim.reward}\n` +
    `Nome: ${claim.fullName}\n` +
    `Telefone: ${claim.phone || '(não informado)'}\n` +
    `Endereço: ${claim.addressLine}, ${claim.city} - ${claim.state}, ${claim.zipCode}`;

  if (!apiKey) {
    app.log.info(`[email] RESEND_API_KEY não configurado — resgate de recompensa:\n${details}`);
    return;
  }

  const html = `<pre style="font-family:Arial,Helvetica,sans-serif;font-size:14px;white-space:pre-wrap;">${details.replace(/</g, '&lt;')}</pre>`;

  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: process.env.RESEND_FROM_EMAIL || 'Lucrei <onboarding@resend.dev>',
      to: SUPPORT_EMAIL,
      subject,
      html,
    }),
  });

  if (!response.ok) {
    const body = await response.text().catch(() => '');
    app.log.error(`Falha ao enviar e-mail de resgate de recompensa: ${response.status} ${body}`);
  }
}

// Alerta operacional genérico pro time (hoje só suporte@) - sem Sentry, sem
// serviço novo, reaproveita o Resend que já está configurado. Usado pra
// coisa que hoje só vira log do Railway (que ninguém fica olhando) mas
// precisa de atenção rápida, tipo um webhook de pagamento que falhou de
// verdade (não só uma tentativa que a Mercado Pago ainda vai reentregar).
export async function sendOpsAlertEmail(app: FastifyInstance, subject: string, details: string) {
  const apiKey = process.env.RESEND_API_KEY;

  if (!apiKey) {
    app.log.info(`[email] RESEND_API_KEY não configurado — alerta operacional "${subject}":\n${details}`);
    return;
  }

  const html = `<pre style="font-family:Arial,Helvetica,sans-serif;font-size:14px;white-space:pre-wrap;">${details.replace(/</g, '&lt;')}</pre>`;

  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: process.env.RESEND_FROM_EMAIL || 'Lucrei <onboarding@resend.dev>',
      to: SUPPORT_EMAIL,
      subject: `[Alerta Lucrei] ${subject}`,
      html,
    }),
  });

  if (!response.ok) {
    const body = await response.text().catch(() => '');
    app.log.error(`Falha ao enviar e-mail de alerta operacional: ${response.status} ${body}`);
  }
}
