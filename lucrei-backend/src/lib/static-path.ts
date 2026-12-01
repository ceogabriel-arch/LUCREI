import path from 'node:path';

// Resolve o caminho de um arquivo do web build a partir da URL pedida,
// garantindo que ele fique DENTRO de public/. Sem essa checagem, uma URL
// como /_expo/static/%2e%2e/%2e%2e/%2e%2e/qualquer-coisa.js (o ".." vem
// codificado, então o navegador/proxy não normaliza) escapava de public/ e
// o servidor lia arquivo de fora da pasta pública. Devolve null pra
// qualquer URL inválida ou que tente sair da pasta.
export function resolvePublicAssetPath(publicRoot: string, rawUrlPath: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(rawUrlPath);
  } catch {
    return null;
  }
  if (decoded.includes('\0')) return null;

  const root = path.resolve(publicRoot);
  const resolved = path.resolve(root, `.${path.sep}${decoded}`);
  if (resolved !== root && !resolved.startsWith(root + path.sep)) return null;
  return resolved;
}
