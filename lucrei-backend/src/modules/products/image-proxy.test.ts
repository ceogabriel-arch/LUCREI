import { describe, expect, it, vi } from 'vitest';

import { fetchAllowedImage, normalizeProductImageUrl } from './image-proxy';

describe('normalizeProductImageUrl', () => {
  it('aceita imagem da Shopee no CDN cf.shopee.com.br', () => {
    expect(normalizeProductImageUrl('https://cf.shopee.com.br/file/sg-11134201-abc')).toBe(
      'https://cf.shopee.com.br/file/sg-11134201-abc'
    );
  });

  it('aceita os CDNs antigos da Shopee', () => {
    expect(normalizeProductImageUrl('https://down-br.img.susercontent.com/file/abc')).toBe(
      'https://down-br.img.susercontent.com/file/abc'
    );
  });

  it('troca http por https nas miniaturas do Mercado Livre', () => {
    expect(normalizeProductImageUrl('http://http2.mlstatic.com/D_661034-MLB1-I.webp')).toBe(
      'https://http2.mlstatic.com/D_661034-MLB1-I.webp'
    );
  });

  it('recusa host fora da lista (nunca vira proxy aberto)', () => {
    expect(normalizeProductImageUrl('https://example.com/image.jpg')).toBeNull();
    expect(normalizeProductImageUrl('https://evil-shopee.com.br/x.jpg')).toBeNull();
    expect(normalizeProductImageUrl('https://shopee.com.br.evil.com/x.jpg')).toBeNull();
  });

  it('recusa protocolo que não seja http/https e URL inválida', () => {
    expect(normalizeProductImageUrl('ftp://http2.mlstatic.com/x.jpg')).toBeNull();
    expect(normalizeProductImageUrl('file:///etc/passwd')).toBeNull();
    expect(normalizeProductImageUrl('não é url')).toBeNull();
  });
});

describe('fetchAllowedImage', () => {
  const IMAGE = 'https://cf.shopee.com.br/file/abc';

  function imageResponse(bytes: number, headers: Record<string, string> = {}) {
    return new Response(new Uint8Array(bytes), { status: 200, headers: { 'content-type': 'image/jpeg', ...headers } });
  }

  it('baixa a imagem de um host permitido', async () => {
    const fetchMock = vi.fn().mockResolvedValue(imageResponse(10));
    const result = await fetchAllowedImage(IMAGE, fetchMock as unknown as typeof fetch);
    expect(result.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledWith(IMAGE, expect.objectContaining({ redirect: 'manual' }));
  });

  it('segue redirect só pra outro host permitido', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: 'http://http2.mlstatic.com/x.jpg' } }))
      .mockResolvedValueOnce(imageResponse(10));
    const result = await fetchAllowedImage(IMAGE, fetchMock as unknown as typeof fetch);
    expect(result.ok).toBe(true);
    expect(fetchMock).toHaveBeenLastCalledWith('https://http2.mlstatic.com/x.jpg', expect.anything());
  });

  it('recusa redirect pra host fora da lista (SSRF)', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/latest/meta-data' } }));
    const result = await fetchAllowedImage(IMAGE, fetchMock as unknown as typeof fetch);
    expect(result).toEqual({ ok: false, message: 'Host de imagem não permitido.' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('para depois de redirects demais', async () => {
    const fetchMock = vi.fn().mockImplementation(async () => new Response(null, { status: 302, headers: { location: IMAGE } }));
    const result = await fetchAllowedImage(IMAGE, fetchMock as unknown as typeof fetch);
    expect(result.ok).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('recusa pelo Content-Length antes de baixar', async () => {
    const fetchMock = vi.fn().mockResolvedValue(imageResponse(1, { 'content-length': String(50 * 1024 * 1024) }));
    const result = await fetchAllowedImage(IMAGE, fetchMock as unknown as typeof fetch);
    expect(result).toEqual({ ok: false, message: 'Imagem original grande demais.' });
  });

  it('recusa corpo maior que o limite mesmo sem Content-Length', async () => {
    const fetchMock = vi.fn().mockResolvedValue(imageResponse(11 * 1024 * 1024));
    const result = await fetchAllowedImage(IMAGE, fetchMock as unknown as typeof fetch);
    expect(result).toEqual({ ok: false, message: 'Imagem original grande demais.' });
  });

  it('recusa resposta que não é imagem', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('<html>', { status: 200, headers: { 'content-type': 'text/html' } }));
    const result = await fetchAllowedImage(IMAGE, fetchMock as unknown as typeof fetch);
    expect(result).toEqual({ ok: false, message: 'Resposta não é uma imagem.' });
  });
});
