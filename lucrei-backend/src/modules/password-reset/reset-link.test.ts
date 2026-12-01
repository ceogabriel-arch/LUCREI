import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { buildResetLink, buildResetLinkBase } from './reset-link';

describe('buildResetLink', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    delete process.env.PUBLIC_APP_URL;
    delete process.env.RESET_LINK_ALLOWED_HOSTS;
    process.env.NODE_ENV = 'production';
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('keeps a known production host (always https)', () => {
    expect(buildResetLink('app.lucreiapp.com', 'abc')).toBe('https://app.lucreiapp.com/redefinir-senha?token=abc');
    expect(buildResetLinkBase('lucrei-production-bce6.up.railway.app')).toBe(
      'https://lucrei-production-bce6.up.railway.app'
    );
  });

  it('ignores a spoofed Host header and falls back to PUBLIC_APP_URL', () => {
    process.env.PUBLIC_APP_URL = 'https://app.lucreiapp.com/';
    expect(buildResetLink('evil.example.com', 'abc')).toBe('https://app.lucreiapp.com/redefinir-senha?token=abc');
    expect(buildResetLinkBase('app.lucreiapp.com.evil.com')).toBe('https://app.lucreiapp.com');
    expect(buildResetLinkBase(undefined)).toBe('https://app.lucreiapp.com');
  });

  it('falls back to the default public URL when PUBLIC_APP_URL is unset', () => {
    expect(buildResetLinkBase('evil.example.com')).toBe('https://lucrei-production-bce6.up.railway.app');
  });

  it('accepts the PUBLIC_APP_URL host and extra allowed hosts', () => {
    process.env.PUBLIC_APP_URL = 'https://custom.example.com';
    process.env.RESET_LINK_ALLOWED_HOSTS = 'other.example.com';
    expect(buildResetLinkBase('custom.example.com')).toBe('https://custom.example.com');
    expect(buildResetLinkBase('OTHER.example.com')).toBe('https://other.example.com');
  });

  it('only allows localhost outside production', () => {
    expect(buildResetLinkBase('localhost:3000')).toBe('https://lucrei-production-bce6.up.railway.app');
    process.env.NODE_ENV = 'development';
    expect(buildResetLinkBase('localhost:3000')).toBe('http://localhost:3000');
  });

  it('url-encodes the token', () => {
    expect(buildResetLink('app.lucreiapp.com', 'a b&c')).toBe('https://app.lucreiapp.com/redefinir-senha?token=a%20b%26c');
  });
});
