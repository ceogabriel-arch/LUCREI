import Fastify from 'fastify';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/prisma', () => ({ prisma: {} }));

import { productsExportSchema } from './routes';

async function buildApp() {
  const app = Fastify();
  app.post('/products/export', { schema: { body: productsExportSchema } }, async (request) => ({ body: request.body }));
  await app.ready();
  return app;
}

describe('POST /products/export body schema', () => {
  it('accepts the shape the mobile app sends', async () => {
    const app = await buildApp();
    const res = await app.inject({
      method: 'POST',
      url: '/products/export',
      payload: { items: [{ shopId: 's1', itemId: '123', name: 'Camiseta' }], period: '30d' },
    });
    expect(res.statusCode).toBe(200);
  });

  it('rejects an itemId sent as an object (Prisma filter injection)', async () => {
    const app = await buildApp();
    const res = await app.inject({
      method: 'POST',
      url: '/products/export',
      payload: { items: [{ shopId: 's1', itemId: { not: null } }] },
    });
    expect(res.statusCode).toBe(400);
  });

  it('rejects an unbounded items array', async () => {
    const app = await buildApp();
    const items = Array.from({ length: 2001 }, (_, i) => ({ shopId: 's1', itemId: String(i) }));
    const res = await app.inject({ method: 'POST', url: '/products/export', payload: { items } });
    expect(res.statusCode).toBe(400);
  });

  it('rejects an empty items array', async () => {
    const app = await buildApp();
    const res = await app.inject({ method: 'POST', url: '/products/export', payload: { items: [] } });
    expect(res.statusCode).toBe(400);
  });
});
