import {
  Env,
  PagesContext,
  exchangeForAdminToken,
  jsonResponse,
  shopifyAdminGraphQL,
  verifyShopifySessionToken,
} from '../../lib/shopifyEdge.ts';

const DEPTHPOP_PRODUCTS_QUERY = `#graphql
  query DepthPopProducts {
    products(first: 20, sortKey: UPDATED_AT, reverse: true) {
      nodes {
        id
        title
        vendor
        productType
        status
        totalInventory
        featuredMedia {
          preview {
            image {
              url
            }
          }
        }
        variants(first: 1) {
          nodes {
            sku
            price
          }
        }
        media(first: 10) {
          nodes {
            mediaContentType
            ... on Video {
              id
              sources {
                url
                mimeType
                width
                height
              }
              duration
            }
          }
        }
      }
    }
  }
`;

export async function onRequestGet(context: PagesContext<Env>): Promise<Response> {
  const { env, request } = context;

  let session;
  try {
    session = await verifyShopifySessionToken(request, env);
  } catch (err) {
    return jsonResponse(
      { error: err instanceof Error ? err.message : 'Shopify 会话校验失败。' },
      401
    );
  }

  try {
    const accessToken = await exchangeForAdminToken(session.shop, session.sessionToken, env);
    const data = await shopifyAdminGraphQL<{
      products: { nodes: Record<string, unknown>[] };
    }>(session.shop, accessToken, DEPTHPOP_PRODUCTS_QUERY);

    return jsonResponse({ shop: session.shop, products: data.products.nodes });
  } catch (err) {
    console.error('Shopify products fetch error:', err);
    return jsonResponse(
      { error: err instanceof Error ? err.message : '无法读取 Shopify 商品目录。' },
      502
    );
  }
}
