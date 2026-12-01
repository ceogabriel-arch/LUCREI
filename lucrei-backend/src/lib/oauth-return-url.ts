// Para onde o callback OAuth (Shopee, Mercado Livre, TikTok Shop) pode
// redirecionar o navegador no final da conexão. Antes o returnUrl vinha
// direto da query de /<marketplace>/authorize-url e era usado sem conferir -
// qualquer conta podia gerar um link de conexão que, depois da autorização na
// loja, mandava o lojista pra um site qualquer (redirecionamento aberto, bom
// pra phishing "conexão concluída, agora confirme seus dados").
//
// Aceita só o que o próprio app gera com Linking.createURL:
// - app nativo: "<APP_SCHEME>://..." (lucreimobile://shopee-connected);
// - Expo Go em desenvolvimento: exp:// / exps://;
// - web: o próprio domínio do app (PUBLIC_APP_URL, app.lucreiapp.com) e
//   localhost (expo start --web).
// Qualquer outra coisa cai no destino padrão em vez de dar erro, pra nunca
// quebrar uma conexão legítima por causa disso.

const ALWAYS_ALLOWED_HTTPS_HOSTS = ['app.lucreiapp.com', 'lucreiapp.com', 'www.lucreiapp.com', 'lucrei-production-bce6.up.railway.app'];
const LOCAL_HOSTS = ['localhost', '127.0.0.1'];

function allowedHttpsHosts(): string[] {
  const hosts = [...ALWAYS_ALLOWED_HTTPS_HOSTS];
  const publicUrl = process.env.PUBLIC_APP_URL;
  if (publicUrl) {
    try {
      hosts.push(new URL(publicUrl).hostname);
    } catch {
      // PUBLIC_APP_URL malformada - fica só com a lista fixa.
    }
  }
  return hosts;
}

export function isAllowedOAuthReturnUrl(raw: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return false;
  }

  const appScheme = `${(process.env.APP_SCHEME || 'lucreimobile').toLowerCase()}:`;
  const protocol = parsed.protocol.toLowerCase();

  if (protocol === appScheme || protocol === 'exp:' || protocol === 'exps:') return true;

  // Credenciais embutidas (https://user@host) não têm motivo de existir aqui.
  if (parsed.username || parsed.password) return false;

  if (protocol === 'https:') return allowedHttpsHosts().includes(parsed.hostname.toLowerCase());
  if (protocol === 'http:') return LOCAL_HOSTS.includes(parsed.hostname.toLowerCase());
  return false;
}

export function safeOAuthReturnUrl(raw: string | undefined | null, fallback: string): string {
  if (!raw) return fallback;
  return isAllowedOAuthReturnUrl(raw) ? raw : fallback;
}
