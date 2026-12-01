// O link de redefinição antes era montado com o cabeçalho Host da própria
// requisição - quem pedisse "esqueci a senha" pro e-mail de outra pessoa
// mandando um Host falso (ex: Host: site-do-atacante.com) fazia o e-mail
// legítimo do Lucrei chegar com um link apontando pro site dele, e o token
// vazava no primeiro clique da vítima ("password reset poisoning"). Agora
// só domínios conhecidos são aceitos; qualquer outro cai no endereço público
// configurado.

const DEFAULT_PUBLIC_APP_URL = 'https://lucrei-production-bce6.up.railway.app';

const KNOWN_HOSTS = ['app.lucreiapp.com', 'lucreiapp.com', 'www.lucreiapp.com', 'lucrei-production-bce6.up.railway.app'];

function publicAppUrl(): string {
  return (process.env.PUBLIC_APP_URL || DEFAULT_PUBLIC_APP_URL).replace(/\/+$/, '');
}

function allowedHosts(): Set<string> {
  const hosts = new Set(KNOWN_HOSTS);
  try {
    hosts.add(new URL(publicAppUrl()).host.toLowerCase());
  } catch {
    // PUBLIC_APP_URL malformado - segue só com a lista fixa.
  }
  for (const extra of (process.env.RESET_LINK_ALLOWED_HOSTS || '').split(',')) {
    const host = extra.trim().toLowerCase();
    if (host) hosts.add(host);
  }
  return hosts;
}

function isLocalHost(host: string) {
  return /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host);
}

export function buildResetLinkBase(requestHost: string | undefined): string {
  const host = (requestHost ?? '').trim().toLowerCase();
  // Dev local (npm run dev) - só fora de produção.
  if (host && isLocalHost(host) && process.env.NODE_ENV !== 'production') {
    return `http://${host}`;
  }
  if (host && allowedHosts().has(host)) {
    return `https://${host}`;
  }
  return publicAppUrl();
}

export function buildResetLink(requestHost: string | undefined, rawToken: string): string {
  return `${buildResetLinkBase(requestHost)}/redefinir-senha?token=${encodeURIComponent(rawToken)}`;
}
