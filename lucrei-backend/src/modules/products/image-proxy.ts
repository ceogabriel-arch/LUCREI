import type { FastifyInstance } from 'fastify';
import sharp from 'sharp';

// Shopee/Mercado Livre devolvem a imagem original do produto (muitas vezes
// várias centenas de KB) pra uma miniatura de 48x48 no app - essa rota baixa
// a imagem uma vez, redimensiona pro tamanho real usado na UI e devolve um
// arquivo bem menor, com cache both-sides (aqui em memória + Cache-Control
// pro cliente). Só reencaminha hosts de CDN conhecidos dos marketplaces,
// nunca um proxy aberto pra qualquer URL (risco de SSRF) - se uma imagem real
// vier de um host fora dessa lista, ajustar aqui.
// shopee.com.br: a Shopee passou a devolver imagens em cf.shopee.com.br (não
// só susercontent.com) - sem ele, TODA miniatura da Shopee voltava 400 e a
// tela de Produtos ficava sem nenhuma imagem (reportado ao vivo em 01/12/2026).
const ALLOWED_IMAGE_HOST_SUFFIXES = ['susercontent.com', 'shopeemobile.com', 'shopee.com.br', 'mlstatic.com'];
const PROXY_SIZE = 160; // cobre a miniatura de 48dp até ~3.3x de densidade de tela
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_CACHE_ENTRIES = 1000;
const MAX_SOURCE_BYTES = 10 * 1024 * 1024;
const MAX_INPUT_PIXELS = 50_000_000;
const MAX_REDIRECTS = 3;
const FETCH_TIMEOUT_MS = 8000;

const imageCache = new Map<string, { expiresAt: number; body: Buffer }>();

function isAllowedImageHost(hostname: string): boolean {
  return ALLOWED_IMAGE_HOST_SUFFIXES.some((suffix) => hostname === suffix || hostname.endsWith(`.${suffix}`));
}

/**
 * URL de imagem de produto que o proxy aceita buscar, já em https - ou null
 * se não for de um CDN de marketplace conhecido (nunca um proxy aberto, ver
 * comentário lá em cima).
 *
 * O Mercado Livre devolve "thumbnail" em http:// (ex:
 * http://http2.mlstatic.com/...) e antes isso era recusado direto, sumindo
 * com toda miniatura do ML. Os mesmos CDNs respondem em https, então pra
 * host já permitido a gente só troca o protocolo - qualquer outro protocolo
 * continua recusado.
 */
export function normalizeProductImageUrl(raw: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  if (!isAllowedImageHost(parsed.hostname)) return null;
  parsed.protocol = 'https:';
  return parsed.toString();
}

type FetchImageResult = { ok: true; body: Buffer } | { ok: false; message: string };

/**
 * Busca a imagem original com as mesmas garantias da checagem de host acima.
 * - Redirecionamentos seguidos à mão, conferindo a lista de hosts em CADA
 *   salto: o fetch padrão seguia qualquer redirect, então uma URL de um host
 *   permitido que redirecionasse (ex.: alguma rota de redirect do site
 *   shopee.com.br) levava o servidor a buscar um endereço interno/qualquer
 *   (SSRF).
 * - Tamanho limitado enquanto baixa (Content-Length + contagem dos bytes),
 *   em vez de baixar tudo pra memória e só depois comparar com o limite.
 * - Um timeout só pra toda a cadeia (redirects + corpo).
 */
export async function fetchAllowedImage(url: string, fetchImpl: typeof fetch = fetch): Promise<FetchImageResult> {
  const signal = AbortSignal.timeout(FETCH_TIMEOUT_MS);
  let current = url;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const res = await fetchImpl(current, { signal, redirect: 'manual' });

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      await res.body?.cancel().catch(() => {});
      if (!location) return { ok: false, message: 'Falha ao buscar imagem original.' };
      let next: string;
      try {
        next = new URL(location, current).toString();
      } catch {
        return { ok: false, message: 'Falha ao buscar imagem original.' };
      }
      const normalized = normalizeProductImageUrl(next);
      if (!normalized) return { ok: false, message: 'Host de imagem não permitido.' };
      current = normalized;
      continue;
    }

    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      return { ok: false, message: 'Falha ao buscar imagem original.' };
    }
    const contentType = res.headers.get('content-type') ?? '';
    if (!contentType.startsWith('image/')) {
      await res.body?.cancel().catch(() => {});
      return { ok: false, message: 'Resposta não é uma imagem.' };
    }
    const declaredLength = Number(res.headers.get('content-length') ?? '');
    if (Number.isFinite(declaredLength) && declaredLength > MAX_SOURCE_BYTES) {
      await res.body?.cancel().catch(() => {});
      return { ok: false, message: 'Imagem original grande demais.' };
    }

    if (!res.body) return { ok: true, body: Buffer.from(await res.arrayBuffer()) };

    const chunks: Buffer[] = [];
    let total = 0;
    const reader = res.body.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_SOURCE_BYTES) {
        await reader.cancel().catch(() => {});
        return { ok: false, message: 'Imagem original grande demais.' };
      }
      chunks.push(Buffer.from(value));
    }
    return { ok: true, body: Buffer.concat(chunks) };
  }

  return { ok: false, message: 'Falha ao buscar imagem original.' };
}

export async function productImageProxyRoutes(app: FastifyInstance) {
  app.get<{ Querystring: { url?: string } }>('/products/image-proxy', async (request, reply) => {
    if (!request.query.url) return reply.status(400).send({ message: 'url é obrigatório.' });

    const url = normalizeProductImageUrl(request.query.url);
    if (!url) {
      return reply.status(400).send({ message: 'Host de imagem não permitido.' });
    }

    const cached = imageCache.get(url);
    if (cached && cached.expiresAt > Date.now()) {
      reply.header('Content-Type', 'image/webp');
      reply.header('Cache-Control', 'public, max-age=86400, immutable');
      return reply.send(cached.body);
    }

    try {
      const fetched = await fetchAllowedImage(url);
      if (!fetched.ok) return reply.status(502).send({ message: fetched.message });
      const original = fetched.body;

      // limitInputPixels: imagem pequena em bytes mas gigante em pixels
      // ("bomba de descompressão") estouraria memória/CPU no resize.
      const resized = await sharp(original, { limitInputPixels: MAX_INPUT_PIXELS })
        .resize(PROXY_SIZE, PROXY_SIZE, { fit: 'cover' })
        .webp({ quality: 72 })
        .toBuffer();

      if (imageCache.size >= MAX_CACHE_ENTRIES) {
        const oldestKey = imageCache.keys().next().value;
        if (oldestKey !== undefined) imageCache.delete(oldestKey);
      }
      imageCache.set(url, { expiresAt: Date.now() + CACHE_TTL_MS, body: resized });

      reply.header('Content-Type', 'image/webp');
      reply.header('Cache-Control', 'public, max-age=86400, immutable');
      return reply.send(resized);
    } catch (err) {
      app.log.error(err);
      return reply.status(502).send({ message: 'Falha ao processar imagem.' });
    }
  });
}

export function toProxiedImageUrl(originalUrl: string | null): string | null {
  if (!originalUrl) return null;
  const base = process.env.PUBLIC_APP_URL || 'https://lucrei-production-bce6.up.railway.app';
  return `${base}/products/image-proxy?url=${encodeURIComponent(originalUrl)}`;
}
