import crypto from 'node:crypto';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { verifyWebhookSignature } from './index';

const BODY = '{"type":"orderNew","app_shop_id":"shop1"}';

describe('verifyWebhookSignature (99Food)', () => {
  const original = { id: process.env.FOOD99_APP_ID, secret: process.env.FOOD99_APP_SECRET };
  beforeEach(() => {
    process.env.FOOD99_APP_ID = 'app';
    process.env.FOOD99_APP_SECRET = 'segredo';
  });
  afterEach(() => {
    for (const [key, value] of [['FOOD99_APP_ID', original.id], ['FOOD99_APP_SECRET', original.secret]] as const) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  const sign = (body: string, secret = 'segredo') => crypto.createHash('md5').update(body + secret).digest('hex');

  it('aceita assinatura correta', () => {
    expect(verifyWebhookSignature(BODY, sign(BODY))).toBe(true);
  });

  it('recusa assinatura errada, de outro corpo ou de tamanho diferente', () => {
    expect(verifyWebhookSignature(BODY, sign(BODY, 'outro'))).toBe(false);
    expect(verifyWebhookSignature(BODY, sign(`${BODY} `))).toBe(false);
    expect(verifyWebhookSignature(BODY, 'abc')).toBe(false);
    expect(verifyWebhookSignature(BODY, undefined)).toBe(false);
  });

  it('falha fechado (erro) sem o segredo configurado', () => {
    delete process.env.FOOD99_APP_SECRET;
    expect(() => verifyWebhookSignature(BODY, sign(BODY))).toThrow();
  });
});
