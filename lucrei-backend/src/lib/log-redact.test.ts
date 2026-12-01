import { describe, expect, it } from 'vitest';

import { redactUrlSecrets } from './log-redact';

describe('redactUrlSecrets', () => {
  it('leaves URLs without a query string untouched', () => {
    expect(redactUrlSecrets('/auth/me')).toBe('/auth/me');
    expect(redactUrlSecrets(undefined)).toBeUndefined();
  });

  it('redacts the password reset token', () => {
    expect(redactUrlSecrets('/redefinir-senha?token=abc123')).toBe('/redefinir-senha?token=[REDACTED]');
  });

  it('redacts OAuth code and state but keeps other params', () => {
    expect(redactUrlSecrets('/shopee/callback?code=xyz&shop_id=42&state=eyJ.a.b')).toBe(
      '/shopee/callback?code=[REDACTED]&shop_id=42&state=[REDACTED]'
    );
  });

  it('keeps non-sensitive params as-is', () => {
    expect(redactUrlSecrets('/shops/1/orders?period=30d')).toBe('/shops/1/orders?period=30d');
  });
});
