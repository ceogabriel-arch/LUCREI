import { describe, expect, it } from 'vitest';

import { normalizeProductImageUrl } from './image-proxy';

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
