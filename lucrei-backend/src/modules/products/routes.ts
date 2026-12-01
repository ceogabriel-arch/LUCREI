import type { FastifyInstance } from 'fastify';
import { Prisma, type Marketplace, type PrismaClient } from '@prisma/client';

import { mapLimit } from '../../lib/concurrency';
import { isDemoShop } from '../../lib/demo-shop';
import { buildOrdersXlsx, STATUS_LABELS } from '../../lib/order-export';
import { rangeStart, type Period } from '../../lib/period';
import { listPendingOrdersForProduct } from '../../lib/product-pending-orders';
import { prisma } from '../../lib/prisma';
import { getValidAccessToken } from '../../lib/shopee-token';
import { getValidAccessToken as getValidMercadoLivreAccessToken } from '../../lib/mercadolivre-token';
import { getItemBaseInfo, getItemList, getModelList } from '../../shopee-client';
import { getItems, searchItems } from '../../mercadolivre-client';
import { computeLineProfit } from '../sync/order-math';
import { toProxiedImageUrl } from './image-proxy';

type UpsertProductBody = {
  shopeeItemId: string;
  name: string;
  costPrice: number;
};

type BatchUpsertProductBody = {
  items: UpsertProductBody[];
};

// Antes só checava costPrice == null: custo negativo passava (inflava o
// lucro e dava pra usar isso pra "bater" a meta de faturamento/lucro das
// recompensas físicas) e texto estourava 500 no UPDATE. Teto bem acima de
// qualquer custo unitário real, mas que ainda cabe no Decimal(12,2) mesmo
// multiplicado pela quantidade do pedido.
const MAX_COST_PRICE = 1_000_000;
// "Selecionar todos" manda o catálogo inteiro de uma vez - folga grande pra
// loja real, mas sem deixar um único request montar um UPDATE gigante.
const MAX_BATCH_ITEMS = 2000;

const productItemSchema = {
  type: 'object',
  required: ['shopeeItemId', 'name', 'costPrice'],
  properties: {
    shopeeItemId: { type: 'string', minLength: 1, maxLength: 100 },
    name: { type: 'string', minLength: 1, maxLength: 500 },
    costPrice: { type: 'number', minimum: 0, maximum: MAX_COST_PRICE },
  },
} as const;

const batchUpsertSchema = {
  type: 'object',
  required: ['items'],
  properties: {
    items: { type: 'array', minItems: 1, maxItems: MAX_BATCH_ITEMS, items: productItemSchema },
  },
} as const;

// /products/export não tinha schema nenhum: "items" sem limite de tamanho
// (cada item vira 2 consultas ao banco em sequência - um request só com
// dezenas de milhares de itens segurava o servidor) e itemId podia chegar
// como objeto, virando filtro do Prisma (ex: { "not": null }) em vez de um
// id. Mesmo teto do batch de custos ("Selecionar todos" exporta o catálogo).
export const productsExportSchema = {
  type: 'object',
  required: ['items'],
  properties: {
    items: {
      type: 'array',
      minItems: 1,
      maxItems: MAX_BATCH_ITEMS,
      items: {
        type: 'object',
        required: ['shopId', 'itemId'],
        properties: {
          shopId: { type: 'string', minLength: 1, maxLength: 100 },
          itemId: { type: 'string', minLength: 1, maxLength: 100 },
          name: { type: 'string', maxLength: 500 },
        },
      },
    },
    period: { type: 'string', maxLength: 20 },
  },
} as const;

async function requireOwnedShop(userId: string, shopId: string) {
  return prisma.shop.findFirst({ where: { id: shopId, userId } });
}

type OrderLineItemForRecalc = {
  id: string;
  quantity: number;
  salePrice: Prisma.Decimal;
  shippingFeeAllocated: Prisma.Decimal;
  shopeeFeeAllocated: Prisma.Decimal;
  taxAllocated: Prisma.Decimal;
};

// Mesma conta da sync (computeLineProfit) - antes isso aqui recalculava sem
// o imposto, então mudar o custo de um produto inflava o lucro de TODOS os
// pedidos passados dele pela alíquota da loja, e pros pedidos fora da janela
// de 15 dias da sync isso nunca mais era corrigido.
function recalcLine(costPrice: number, li: OrderLineItemForRecalc) {
  const productCostSnapshot = costPrice * li.quantity;
  const profit = computeLineProfit(
    Number(li.salePrice),
    Number(li.shippingFeeAllocated),
    Number(li.shopeeFeeAllocated),
    productCostSnapshot,
    Number(li.taxAllocated)
  )!;
  return { productCostSnapshot, profit };
}

// Recalcula custo/lucro de cada line item afetado por uma mudança de preço
// de custo e grava tudo num só UPDATE (via VALUES), em vez de um
// tx.orderLineItem.update() por linha - produto com histórico de centenas
// de pedidos fazia isso virar centenas de idas ao banco sequenciais, uma
// transação inteira presa esperando cada uma terminar.
async function bulkRecalcLineItems(
  tx: Pick<PrismaClient, '$executeRaw'>,
  productId: string,
  costPrice: number,
  lineItems: OrderLineItemForRecalc[]
) {
  if (lineItems.length === 0) return;

  const rows = lineItems.map((li) => {
    const { productCostSnapshot, profit } = recalcLine(costPrice, li);
    return Prisma.sql`(${li.id}::text, ${productCostSnapshot}::numeric, ${profit}::numeric)`;
  });

  await tx.$executeRaw`
    UPDATE "OrderLineItem" AS oli
    SET "productId" = ${productId}, "productCostSnapshot" = v.cost, "profit" = v.profit
    FROM (VALUES ${Prisma.join(rows)}) AS v(id, cost, profit)
    WHERE oli.id = v.id
  `;
}

type CatalogItem = {
  shopeeItemId: string;
  name: string;
  image: string | null;
  price: number | null;
};

// Qual coluna guarda o id do item de cada marketplace (Product e
// OrderLineItem têm as três). Na API o campo continua se chamando
// "shopeeItemId" pra todo marketplace (decisão da Fase 2 do Mercado Livre) -
// isso aqui só decide em qual coluna gravar/buscar.
type ItemIdColumn = 'shopeeItemId' | 'mercadoLivreItemId' | 'tiktokShopItemId' | 'ifoodItemId';

function itemIdColumn(provider: Marketplace): ItemIdColumn {
  if (provider === 'mercado_livre') return 'mercadoLivreItemId';
  if (provider === 'tiktok_shop') return 'tiktokShopItemId';
  if (provider === 'ifood') return 'ifoodItemId';
  return 'shopeeItemId';
}

function itemIdWhere<T>(provider: Marketplace, value: T) {
  const column = itemIdColumn(provider);
  if (column === 'mercadoLivreItemId') return { mercadoLivreItemId: value };
  if (column === 'tiktokShopItemId') return { tiktokShopItemId: value };
  if (column === 'ifoodItemId') return { ifoodItemId: value };
  return { shopeeItemId: value };
}

function marketplaceName(provider: Marketplace) {
  if (provider === 'mercado_livre') return 'Mercado Livre';
  if (provider === 'tiktok_shop') return 'TikTok Shop';
  if (provider === 'ifood') return 'iFood';
  return 'Shopee';
}

// Sem integração de catálogo do TikTok Shop nem da iFood ainda - o
// "catálogo" é o que já foi criado sob demanda a partir dos pedidos
// sincronizados (ver tiktokshop-service.ts / ifood-service.ts), sem foto nem
// preço de vitrine. Antes a iFood caía no caminho da Shopee e falhava.
// Mesmo caminho serve a loja de demonstração (revisão da Apple, ver
// isDemoShop) pra qualquer provider - ela não tem token real pra chamar a
// API de catálogo de verdade, só os produtos pré-cadastrados no banco.
async function getLocalCatalog(
  shopDbId: string,
  column: 'tiktokShopItemId' | 'ifoodItemId' | 'shopeeItemId' | 'mercadoLivreItemId'
): Promise<CatalogItem[]> {
  const products = await prisma.product.findMany({
    where: { shopId: shopDbId, [column]: { not: null } },
    orderBy: { name: 'asc' },
  });
  return products.map((p) => ({ shopeeItemId: p[column]!, name: p.name, image: null, price: null }));
}

// 15min em vez de 5: nome/imagem/preço de catálogo raramente muda de um
// minuto pro outro, e essa cadeia de chamadas à Shopee (item_list +
// item_base_info + get_model_list por item com variação) é a parte lenta de
// verdade de abrir Produtos - cache mais longo evita repetir isso a troco de
// nada sempre que o usuário troca de aba e volta. Quem quiser dado fresco de
// verdade usa o "puxar pra atualizar", que ignora esse cache (forceRefresh).
const CATALOG_TTL_MS = 15 * 60 * 1000;
const catalogCache = new Map<string, { expiresAt: number; items: CatalogItem[] }>();

// O catálogo (nome/imagem/preço) não depende do período selecionado no app,
// então cacheamos por loja - trocar de "Hoje" pra "30 dias" não deveria
// refazer a mesma cadeia de chamadas à Shopee.
async function getShopeeCatalog(
  shopDbId: string,
  accessToken: string,
  shopeeShopId: number,
  forceRefresh = false
): Promise<CatalogItem[]> {
  const cached = catalogCache.get(shopDbId);
  if (!forceRefresh && cached && cached.expiresAt > Date.now()) return cached.items;

  const pageSize = 50;
  const maxItems = 200;

  const firstPage = await getItemList(accessToken, shopeeShopId, { offset: 0, pageSize });
  const itemIds = firstPage.item.map((i) => i.item_id);
  const totalToFetch = Math.min(firstPage.total_count, maxItems);

  const remainingOffsets: number[] = [];
  for (let offset = pageSize; offset < totalToFetch; offset += pageSize) remainingOffsets.push(offset);

  if (remainingOffsets.length > 0) {
    const pages = await Promise.all(
      remainingOffsets.map((offset) => getItemList(accessToken, shopeeShopId, { offset, pageSize }))
    );
    for (const page of pages) itemIds.push(...page.item.map((i) => i.item_id));
  }

  const limitedItemIds = itemIds.slice(0, maxItems);

  // get_item_base_info só aceita até 50 itens por chamada; os lotes são
  // independentes, então rodam em paralelo em vez de um atrás do outro.
  const batches: number[][] = [];
  for (let i = 0; i < limitedItemIds.length; i += 50) batches.push(limitedItemIds.slice(i, i + 50));
  const baseInfoBatches = await Promise.all(batches.map((batch) => getItemBaseInfo(accessToken, shopeeShopId, batch)));
  const baseInfo = baseInfoBatches.flat();

  // get_model_list é uma chamada por produto; limitamos a concorrência pra
  // não estourar o rate limit da Shopee em lojas com muita variação.
  const items = await mapLimit(baseInfo, 10, async (item): Promise<CatalogItem> => {
    let price = item.price_info?.[0]?.current_price ?? null;

    if (price === null && item.has_model) {
      try {
        const models = await getModelList(accessToken, shopeeShopId, item.item_id);
        const prices = models.map((m) => m.price_info[0]?.current_price).filter((p): p is number => p != null);
        price = prices.length > 0 ? Math.min(...prices) : null;
      } catch {
        price = null;
      }
    }

    return {
      shopeeItemId: String(item.item_id),
      name: item.item_name,
      image: item.image?.image_url_list?.[0] ?? null,
      price,
    };
  });

  catalogCache.set(shopDbId, { expiresAt: Date.now() + CATALOG_TTL_MS, items });
  return items;
}

// Espelha getShopeeCatalog acima (mesmo cache por shopDbId, mesmo formato de
// saída CatalogItem - "shopeeItemId" carrega o item id do Mercado Livre
// quando a loja é ML, decisão da Fase 2 pra reaproveitar o mesmo formato que
// o app já consome sem precisar de rota nova).
async function getMercadoLivreCatalog(
  shopDbId: string,
  accessToken: string,
  sellerId: string,
  forceRefresh = false
): Promise<CatalogItem[]> {
  const cached = catalogCache.get(shopDbId);
  if (!forceRefresh && cached && cached.expiresAt > Date.now()) return cached.items;

  const maxItems = 200;
  const ids: string[] = [];
  let scrollId: string | undefined;
  // search_type=scan (ver mercadolivre-client) - segue paginando enquanto
  // vier scrollId e ainda não bateu o teto de itens.
  while (ids.length < maxItems) {
    const page = await searchItems(accessToken, sellerId, { scrollId });
    if (page.results.length === 0) break;
    ids.push(...page.results);
    scrollId = page.scrollId;
    if (!scrollId) break;
  }
  const limitedIds = ids.slice(0, maxItems);

  // Multiget documentado com teto de 20 ids por chamada (diferente do
  // limite de 50 da Shopee) - lotes independentes, rodam em paralelo.
  const batches: string[][] = [];
  for (let i = 0; i < limitedIds.length; i += 20) batches.push(limitedIds.slice(i, i + 20));
  const itemBatches = await Promise.all(batches.map((batch) => getItems(accessToken, batch)));
  const itemDetails = itemBatches.flat();

  const items: CatalogItem[] = itemDetails.map((item) => ({
    shopeeItemId: item.id,
    name: item.title,
    image: item.thumbnail ?? null,
    price:
      item.variations && item.variations.length > 0
        ? Math.min(...item.variations.map((v) => v.price))
        : item.price,
  }));

  catalogCache.set(shopDbId, { expiresAt: Date.now() + CATALOG_TTL_MS, items });
  return items;
}

export async function productRoutes(app: FastifyInstance) {
  // Itens que aparecem em pedidos mas não batem com nenhum Product cadastrado
  // - normalmente porque o produto foi excluído do catálogo da Shopee depois
  // de já ter sido vendido, então nunca mais aparece na lista normal de
  // Produtos (que só busca o catálogo atual). Sem isso, esses pedidos ficam
  // "sem custo" pra sempre, sem nenhum jeito de corrigir.
  app.get<{ Params: { shopId: string } }>(
    '/shops/:shopId/orphan-products',
    { onRequest: [app.authenticate] },
    async (request, reply) => {
      const shop = await requireOwnedShop(request.user.sub, request.params.shopId);
      if (!shop) return reply.status(404).send({ message: 'Loja não encontrada.' });

      const grouped = await prisma.orderLineItem.groupBy({
        by: ['shopeeItemId'],
        where: { order: { shopId: shop.id }, productId: null, shopeeItemId: { not: null } },
        _count: { _all: true },
      });

      const orphans = await Promise.all(
        grouped.map(async (g) => {
          // itemName só existe em pedidos sincronizados depois dessa
          // mudança - pedidos antigos não têm, por isso o nome pode vir nulo
          // (o app mostra um campo pro usuário preencher manualmente nesse caso).
          const sample = await prisma.orderLineItem.findFirst({
            where: { order: { shopId: shop.id }, shopeeItemId: g.shopeeItemId },
            select: { itemName: true },
            orderBy: { id: 'desc' },
          });
          return {
            shopeeItemId: g.shopeeItemId!,
            name: sample?.itemName ?? null,
            ordersAffected: g._count._all,
          };
        })
      );

      orphans.sort((a, b) => b.ordersAffected - a.ordersAffected);
      return reply.send({ orphans });
    }
  );

  app.get<{ Params: { shopId: string } }>(
    '/shops/:shopId/products',
    { onRequest: [app.authenticate] },
    async (request, reply) => {
      const shop = await requireOwnedShop(request.user.sub, request.params.shopId);
      if (!shop) return reply.status(404).send({ message: 'Loja não encontrada.' });

      const products = await prisma.product.findMany({ where: { shopId: shop.id } });
      return { products };
    }
  );

  app.get<{ Params: { shopId: string }; Querystring: { period?: Period; force?: string } }>(
    '/shops/:shopId/shopee-products',
    { onRequest: [app.authenticate] },
    async (request, reply) => {
      const shop = await requireOwnedShop(request.user.sub, request.params.shopId);
      if (!shop) return reply.status(404).send({ message: 'Loja não encontrada.' });

      const period = request.query.period ?? '30d';
      const forceRefresh = request.query.force === 'true';
      const column = itemIdColumn(shop.provider);

      try {
        const catalog = isDemoShop(shop)
          ? await getLocalCatalog(shop.id, column)
          : shop.provider === 'tiktok_shop'
            ? await getLocalCatalog(shop.id, 'tiktokShopItemId')
            : shop.provider === 'ifood'
              ? await getLocalCatalog(shop.id, 'ifoodItemId')
              : shop.provider === 'mercado_livre'
              ? await (async () => {
                  const { accessToken, mercadoLivreUserId } = await getValidMercadoLivreAccessToken(shop.id);
                  return getMercadoLivreCatalog(shop.id, accessToken, String(mercadoLivreUserId), forceRefresh);
                })()
              : await (async () => {
                  const { accessToken, shopeeShopId } = await getValidAccessToken(shop.id);
                  return getShopeeCatalog(shop.id, accessToken, shopeeShopId, forceRefresh);
                })();

        const costs = await prisma.product.findMany({ where: { shopId: shop.id } });
        const costByItemId = new Map(costs.map((c) => [c[column], c]));

        const lineItems = await prisma.orderLineItem.findMany({
          where: { order: { shopId: shop.id, completedAt: { gte: rangeStart(period) } } },
        });
        const statsByItemId = new Map<string, { profit: number; revenue: number; orders: number; quantitySold: number }>();
        for (const li of lineItems) {
          const itemId = li[column];
          if (!itemId) continue;
          const stat = statsByItemId.get(itemId) ?? { profit: 0, revenue: 0, orders: 0, quantitySold: 0 };
          stat.revenue += Number(li.salePrice);
          stat.orders += 1;
          stat.quantitySold += li.quantity;
          if (li.profit !== null) stat.profit += Number(li.profit);
          statsByItemId.set(itemId, stat);
        }

        const products = catalog.map((item) => {
          const existing = costByItemId.get(item.shopeeItemId);
          const stat = statsByItemId.get(item.shopeeItemId);

          return {
            shopeeItemId: item.shopeeItemId,
            name: item.name,
            image: toProxiedImageUrl(item.image),
            price: item.price,
            costPrice: existing ? Number(existing.costPrice) : null,
            profit: stat ? stat.profit : null,
            revenue: stat ? stat.revenue : null,
            orders: stat ? stat.orders : 0,
            quantitySold: stat ? stat.quantitySold : 0,
          };
        });

        return { products };
      } catch (err) {
        app.log.error(err);
        return reply
          .status(502)
          .send({ message: `Falha ao buscar catálogo ${shop.provider === 'shopee' ? 'na Shopee' : `no ${marketplaceName(shop.provider)}`}.` });
      }
    }
  );

  // Totais do card "Relatório por produto" em Relatórios - period é só desse
  // card (não afeta o resto da tela, que fica fixa em 30 dias). "Pendentes"
  // nunca é filtrado por period - igual o card de previsão do Início, é
  // sempre "quanto tem em aberto agora" pra esse produto.
  app.get<{ Params: { shopId: string; itemId: string }; Querystring: { period?: Period; name?: string } }>(
    '/shops/:shopId/products/:itemId/report',
    { onRequest: [app.authenticate] },
    async (request, reply) => {
      const shop = await requireOwnedShop(request.user.sub, request.params.shopId);
      if (!shop) return reply.status(404).send({ message: 'Loja não encontrada.' });

      const { itemId } = request.params;
      const period = request.query.period ?? '30d';
      const itemIdFilter = itemIdWhere(shop.provider, itemId);

      const lineItems = await prisma.orderLineItem.findMany({
        where: { order: { shopId: shop.id, completedAt: { gte: rangeStart(period) } }, ...itemIdFilter },
        include: { product: true },
      });

      let revenue = 0;
      let profit = 0;
      let quantitySold = 0;
      let itemsMissingCost = 0;
      for (const li of lineItems) {
        revenue += Number(li.salePrice);
        quantitySold += li.quantity;
        if (li.profit !== null) profit += Number(li.profit);
        else itemsMissingCost++;
      }

      const productRecord = await prisma.product.findFirst({ where: { shopId: shop.id, ...itemIdFilter } });
      const productName = request.query.name ?? lineItems[0]?.product?.name ?? productRecord?.name ?? '';

      const pendingOrders = await listPendingOrdersForProduct(shop, itemId, productName);

      return {
        revenue,
        profit: lineItems.length === 0 || itemsMissingCost === lineItems.length ? null : profit,
        quantitySold,
        ordersCount: lineItems.length,
        itemsMissingCost,
        pendingOrders: pendingOrders.map((p) => ({
          orderSn: p.orderSn,
          status: p.status,
          orderDate: p.orderDate,
          quantity: p.quantity,
          provider: shop.provider,
        })),
      };
    }
  );

  // Export do card "Relatório por produto" em Relatórios - mesmo period
  // escolhido no card, com o detalhamento pedido a pedido em vez de só o
  // total já visível na tela, incluindo os pedidos ainda pendentes (previsão)
  // desse produto com o status certo deles.
  app.get<{ Params: { shopId: string; itemId: string }; Querystring: { period?: Period; name?: string } }>(
    '/shops/:shopId/products/:itemId/export',
    { onRequest: [app.authenticate] },
    async (request, reply) => {
      const shop = await requireOwnedShop(request.user.sub, request.params.shopId);
      if (!shop) return reply.status(404).send({ message: 'Loja não encontrada.' });

      const { itemId } = request.params;
      const period = request.query.period ?? '30d';
      const itemIdFilter = itemIdWhere(shop.provider, itemId);

      const lineItems = await prisma.orderLineItem.findMany({
        where: { order: { shopId: shop.id, completedAt: { gte: rangeStart(period) } }, ...itemIdFilter },
        include: { order: true, product: true },
        orderBy: { order: { orderDate: 'asc' } },
      });

      const marketplaceLabel = marketplaceName(shop.provider);
      const header = [
        'Data do pedido',
        'Nº do pedido',
        'Status',
        'Quantidade',
        'Valor de venda (R$)',
        'Frete alocado (R$)',
        `Taxa ${marketplaceLabel} (R$)`,
        'Imposto (R$)',
        'Custo do produto (R$)',
        'Lucro (R$)',
      ];

      const rows: (string | number | Date | null)[][] = lineItems.map((li) => [
        li.order.orderDate,
        li.order.shopeeOrderSn ?? li.order.mercadoLivreOrderId ?? li.order.tiktokShopOrderId ?? li.order.ifoodOrderId ?? '',
        STATUS_LABELS[li.order.orderStatus] ?? li.order.orderStatus,
        li.quantity,
        Number(li.salePrice),
        Number(li.shippingFeeAllocated),
        Number(li.shopeeFeeAllocated),
        Number(li.taxAllocated),
        li.productCostSnapshot !== null ? Number(li.productCostSnapshot) : null,
        li.profit !== null ? Number(li.profit) : null,
      ]);

      const productRecord = await prisma.product.findFirst({ where: { shopId: shop.id, ...itemIdFilter } });
      const productName =
        lineItems[0]?.product?.name ?? lineItems[0]?.itemName ?? productRecord?.name ?? request.query.name ?? `Item ${itemId}`;

      // Pedido ainda não concluído (previsão) não tem valor/taxa/custo
      // conhecido de verdade ainda - entra na planilha só com data, número,
      // status e quantidade, pra não inventar número financeiro.
      const pendingOrders = await listPendingOrdersForProduct(shop, itemId, request.query.name ?? productName);
      for (const p of pendingOrders) {
        rows.push([p.orderDate, p.orderSn, STATUS_LABELS[p.status] ?? p.status, p.quantity, null, null, null, null, null, null]);
      }

      const buffer = await buildOrdersXlsx(header, rows, 'Produto');

      reply.header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      reply.header(
        'Content-Disposition',
        `attachment; filename="produto-lucrei-${productName.replace(/[^a-zA-Z0-9]/g, '-')}.xlsx"`
      );
      return reply.send(buffer);
    }
  );

  // Export em lote do checkbox da lista de "Relatório por produto" - produto
  // marcado pode ser de lojas diferentes (modo "Todas as lojas"), por isso
  // não é aninhado em /shops/:shopId como os outros exports; cada item carrega
  // a própria loja e tudo sai numa planilha só, com a coluna "Produto"
  // identificando de qual item cada linha é.
  app.post<{ Body: { items: { shopId: string; itemId: string; name?: string }[]; period?: Period } }>(
    '/products/export',
    { onRequest: [app.authenticate], schema: { body: productsExportSchema } },
    async (request, reply) => {
      const { items, period: bodyPeriod } = request.body;
      if (!Array.isArray(items) || items.length === 0) {
        return reply.status(400).send({ message: 'items é obrigatório e não pode ser vazio.' });
      }
      const period = bodyPeriod ?? '30d';

      const shopCache = new Map<string, Awaited<ReturnType<typeof requireOwnedShop>>>();
      async function ownedShop(shopId: string) {
        if (!shopCache.has(shopId)) shopCache.set(shopId, await requireOwnedShop(request.user.sub, shopId));
        return shopCache.get(shopId)!;
      }

      const header = [
        'Produto',
        'Loja',
        'Data do pedido',
        'Nº do pedido',
        'Status',
        'Quantidade',
        'Valor de venda (R$)',
        'Frete alocado (R$)',
        'Taxa marketplace (R$)',
        'Imposto (R$)',
        'Custo do produto (R$)',
        'Lucro (R$)',
      ];
      const rows: (string | number | Date | null)[][] = [];

      for (const item of items) {
        const shop = await ownedShop(item.shopId);
        if (!shop) continue;

        const itemIdFilter = itemIdWhere(shop.provider, item.itemId);

        const lineItems = await prisma.orderLineItem.findMany({
          where: { order: { shopId: shop.id, completedAt: { gte: rangeStart(period) } }, ...itemIdFilter },
          include: { order: true, product: true },
          orderBy: { order: { orderDate: 'asc' } },
        });

        const productRecord = await prisma.product.findFirst({ where: { shopId: shop.id, ...itemIdFilter } });
        const productName =
          item.name ?? lineItems[0]?.product?.name ?? lineItems[0]?.itemName ?? productRecord?.name ?? item.itemId;

        for (const li of lineItems) {
          rows.push([
            productName,
            shop.shopName,
            li.order.orderDate,
            li.order.shopeeOrderSn ?? li.order.mercadoLivreOrderId ?? li.order.tiktokShopOrderId ?? li.order.ifoodOrderId ?? '',
            STATUS_LABELS[li.order.orderStatus] ?? li.order.orderStatus,
            li.quantity,
            Number(li.salePrice),
            Number(li.shippingFeeAllocated),
            Number(li.shopeeFeeAllocated),
            Number(li.taxAllocated),
            li.productCostSnapshot !== null ? Number(li.productCostSnapshot) : null,
            li.profit !== null ? Number(li.profit) : null,
          ]);
        }

        const pendingOrders = await listPendingOrdersForProduct(shop, item.itemId, productName);
        for (const p of pendingOrders) {
          rows.push([
            productName,
            shop.shopName,
            p.orderDate,
            p.orderSn,
            STATUS_LABELS[p.status] ?? p.status,
            p.quantity,
            null,
            null,
            null,
            null,
            null,
            null,
          ]);
        }
      }

      const buffer = await buildOrdersXlsx(header, rows, 'Produtos');

      reply.header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      reply.header('Content-Disposition', 'attachment; filename="produtos-lucrei.xlsx"');
      return reply.send(buffer);
    }
  );

  app.post<{ Params: { shopId: string }; Body: UpsertProductBody }>(
    '/shops/:shopId/products',
    { onRequest: [app.authenticate], schema: { body: productItemSchema } },
    async (request, reply) => {
      const shop = await requireOwnedShop(request.user.sub, request.params.shopId);
      if (!shop) return reply.status(404).send({ message: 'Loja não encontrada.' });

      const { shopeeItemId, name, costPrice } = request.body;
      if (!shopeeItemId || !name || costPrice == null) {
        return reply.status(400).send({ message: 'shopeeItemId, name e costPrice são obrigatórios.' });
      }

      // O campo na requisição continua se chamando "shopeeItemId" pros dois
      // marketplaces (decisão da Fase 2 do Mercado Livre - evita mexer no
      // app pra renomear), mas o valor é gravado na coluna certa conforme o
      // provider da loja, pra nunca confundir os dois espaços de ID.
      const itemIdFilter = itemIdWhere(shop.provider, shopeeItemId);

      const existing = await prisma.product.findFirst({ where: { shopId: shop.id, ...itemIdFilter } });

      const product = existing
        ? await prisma.product.update({
            where: { id: existing.id },
            data: { name, costPrice, costSource: 'manual' },
          })
        : await prisma.product.create({
            data: { shopId: shop.id, name, costPrice, costSource: 'manual', ...itemIdFilter },
          });

      const affectedLineItems = await prisma.orderLineItem.findMany({
        where: { order: { shopId: shop.id }, ...itemIdFilter },
      });

      await bulkRecalcLineItems(prisma, product.id, costPrice, affectedLineItems);

      return product;
    }
  );

  app.post<{ Params: { shopId: string }; Body: BatchUpsertProductBody }>(
    '/shops/:shopId/products/batch',
    { onRequest: [app.authenticate], schema: { body: batchUpsertSchema } },
    async (request, reply) => {
      const shop = await requireOwnedShop(request.user.sub, request.params.shopId);
      if (!shop) return reply.status(404).send({ message: 'Loja não encontrada.' });

      const { items } = request.body;
      if (!Array.isArray(items) || items.length === 0) {
        return reply.status(400).send({ message: 'items é obrigatório e não pode ser vazio.' });
      }
      for (const item of items) {
        if (!item.shopeeItemId || !item.name || item.costPrice == null) {
          return reply.status(400).send({ message: 'shopeeItemId, name e costPrice são obrigatórios em cada item.' });
        }
      }

      const shopeeItemIds = items.map((i) => i.shopeeItemId);
      const column = itemIdColumn(shop.provider);

      const existingProducts = await prisma.product.findMany({
        where: {
          shopId: shop.id,
          ...itemIdWhere(shop.provider, { in: shopeeItemIds }),
        },
      });
      const existingByItemId = new Map(
        existingProducts.map((p) => [p[column], p])
      );

      const affectedLineItems = await prisma.orderLineItem.findMany({
        where: {
          order: { shopId: shop.id },
          ...itemIdWhere(shop.provider, { in: shopeeItemIds }),
        },
      });
      const lineItemsByShopeeId = new Map<string, typeof affectedLineItems>();
      for (const li of affectedLineItems) {
        const itemId = li[column];
        if (!itemId) continue;
        const list = lineItemsByShopeeId.get(itemId) ?? [];
        list.push(li);
        lineItemsByShopeeId.set(itemId, list);
      }

      const toCreate = items.filter((item) => !existingByItemId.has(item.shopeeItemId));
      const toUpdate = items.filter((item) => existingByItemId.has(item.shopeeItemId));

      const products = await prisma.$transaction(
        async (tx) => {
          // Antes: um create/update POR produto, cada um seguido de um
          // UPDATE de line items só dele - "Selecionar todos" numa loja com
          // 100+ produtos virava 200+ idas sequenciais ao banco dentro de
          // UMA transação (reportado ao vivo como lento). Agora: 1 createMany
          // pros produtos novos, 1 UPDATE...FROM(VALUES) pros existentes, e 1
          // UPDATE...FROM(VALUES) só pra TODOS os line items afetados juntos
          // - o tamanho do lote deixa de importar pro número de round-trips.
          const created = toCreate.length
            ? await tx.product.createManyAndReturn({
                data: toCreate.map((item) => ({
                  shopId: shop.id,
                  name: item.name,
                  costPrice: item.costPrice,
                  costSource: 'manual' as const,
                  ...itemIdWhere(shop.provider, item.shopeeItemId),
                })),
              })
            : [];

          if (toUpdate.length > 0) {
            const rows = toUpdate.map((item) => {
              const existing = existingByItemId.get(item.shopeeItemId)!;
              return Prisma.sql`(${existing.id}::text, ${item.name}::text, ${item.costPrice}::numeric)`;
            });
            await tx.$executeRaw`
              UPDATE "Product" AS p
              SET name = v.name, "costPrice" = v.cost, "costSource" = 'manual'
              FROM (VALUES ${Prisma.join(rows)}) AS v(id, name, cost)
              WHERE p.id = v.id
            `;
          }

          const productIdByItemId = new Map<string, string>();
          for (const p of created) {
            const itemId = p[column];
            if (itemId) productIdByItemId.set(itemId, p.id);
          }
          for (const item of toUpdate) {
            productIdByItemId.set(item.shopeeItemId, existingByItemId.get(item.shopeeItemId)!.id);
          }

          const recalcRows: Prisma.Sql[] = [];
          for (const item of items) {
            const productId = productIdByItemId.get(item.shopeeItemId);
            if (!productId) continue;
            for (const li of lineItemsByShopeeId.get(item.shopeeItemId) ?? []) {
              const { productCostSnapshot, profit } = recalcLine(item.costPrice, li);
              recalcRows.push(
                Prisma.sql`(${li.id}::text, ${productId}::text, ${productCostSnapshot}::numeric, ${profit}::numeric)`
              );
            }
          }
          if (recalcRows.length > 0) {
            await tx.$executeRaw`
              UPDATE "OrderLineItem" AS oli
              SET "productId" = v."productId", "productCostSnapshot" = v.cost, "profit" = v.profit
              FROM (VALUES ${Prisma.join(recalcRows)}) AS v(id, "productId", cost, profit)
              WHERE oli.id = v.id
            `;
          }

          return tx.product.findMany({ where: { id: { in: [...productIdByItemId.values()] } } });
        },
        // O padrão do Prisma (5s) já não deveria estourar mais com lote
        // grande (bem menos round-trips agora), mas mantém a folga.
        { timeout: 60_000, maxWait: 15_000 }
      );

      return { products };
    }
  );
}
