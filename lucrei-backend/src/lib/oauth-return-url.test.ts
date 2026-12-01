import { afterEach, describe, expect, it } from 'vitest';

import { isAllowedOAuthReturnUrl, safeOAuthReturnUrl } from './oauth-return-url';

const FALLBACK = 'lucreimobile://shopee-connected';

describe('safeOAuthReturnUrl', () => {
  const originalPublicUrl = process.env.PUBLIC_APP_URL;
  afterEach(() => {
    if (originalPublicUrl === undefined) delete process.env.PUBLIC_APP_URL;
    else process.env.PUBLIC_APP_URL = originalPublicUrl;
  });

  it('aceita o deep link do app nativo', () => {
    expect(safeOAuthReturnUrl('lucreimobile://shopee-connected', FALLBACK)).toBe('lucreimobile://shopee-connected');
  });

  it('aceita Expo Go em desenvolvimento', () => {
    expect(isAllowedOAuthReturnUrl('exp://192.168.0.10:8081/--/mercadolivre-connected')).toBe(true);
  });

  it('aceita o domínio web do app e localhost', () => {
    expect(isAllowedOAuthReturnUrl('https://app.lucreiapp.com/shopee-connected')).toBe(true);
    expect(isAllowedOAuthReturnUrl('http://localhost:8081/shopee-connected')).toBe(true);
  });

  it('aceita o host de PUBLIC_APP_URL', () => {
    process.env.PUBLIC_APP_URL = 'https://staging.example.org';
    expect(isAllowedOAuthReturnUrl('https://staging.example.org/shopee-connected')).toBe(true);
  });

  it('cai no padrão para sites de terceiros (redirecionamento aberto)', () => {
    expect(safeOAuthReturnUrl('https://evil.example.com/phish', FALLBACK)).toBe(FALLBACK);
    expect(safeOAuthReturnUrl('https://app.lucreiapp.com.evil.com/x', FALLBACK)).toBe(FALLBACK);
    expect(safeOAuthReturnUrl('http://app.lucreiapp.com/x', FALLBACK)).toBe(FALLBACK);
    expect(safeOAuthReturnUrl('https://user@app.lucreiapp.com/x', FALLBACK)).toBe(FALLBACK);
    expect(safeOAuthReturnUrl('javascript:alert(1)', FALLBACK)).toBe(FALLBACK);
    expect(safeOAuthReturnUrl('//evil.example.com', FALLBACK)).toBe(FALLBACK);
  });

  it('usa o padrão quando não veio nada', () => {
    expect(safeOAuthReturnUrl(undefined, FALLBACK)).toBe(FALLBACK);
    expect(safeOAuthReturnUrl('', FALLBACK)).toBe(FALLBACK);
  });
});
