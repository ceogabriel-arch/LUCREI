// O logger do Fastify grava a URL completa de cada requisição nos logs do
// Railway - incluindo query string. Algumas URLs carregam segredo ali:
// o link de redefinição de senha (?token=...), o "code" de autorização e o
// "state" assinado dos callbacks OAuth dos marketplaces. Qualquer pessoa com
// acesso aos logs conseguiria reaproveitar esses valores; aqui eles são
// trocados por "[REDACTED]" antes de ir pro log.
const SENSITIVE_QUERY_PARAMS = new Set([
  'token',
  'code',
  'state',
  'access_token',
  'refresh_token',
  'id_token',
  'linktoken',
  'authorizationcode',
  'password',
]);

export function redactUrlSecrets(url: string | undefined): string | undefined {
  if (!url) return url;
  const queryStart = url.indexOf('?');
  if (queryStart === -1) return url;

  const pathPart = url.slice(0, queryStart);
  const query = url.slice(queryStart + 1);
  const redacted = query
    .split('&')
    .map((pair) => {
      const eq = pair.indexOf('=');
      const rawKey = eq === -1 ? pair : pair.slice(0, eq);
      let key = rawKey;
      try {
        key = decodeURIComponent(rawKey);
      } catch {
        // chave malformada - compara como veio
      }
      return eq !== -1 && SENSITIVE_QUERY_PARAMS.has(key.toLowerCase()) ? `${rawKey}=[REDACTED]` : pair;
    })
    .join('&');
  return `${pathPart}?${redacted}`;
}
