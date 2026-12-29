import {
  Env,
  MYSHOPIFY_DOMAIN_RE,
  PagesContext,
  jsonResponse,
} from './lib/shopifyEdge.ts';
import { onRequestGet as handleShopifyConfig } from './api/shopify/config.ts';
import { onRequestPost as handleShopifyWebhooks } from './api/shopify/webhooks.ts';
import { onRequestGet as handleShopifyProducts } from './api/shopify/products.ts';
import { onRequestPost as handleStagedUpload } from './api/shopify/staged-upload.ts';
import { onRequestPost as handlePublishMedia } from './api/shopify/publish-media.ts';
import { onRequestPost as handleBillingSubscribe } from './api/shopify/billing/subscribe.ts';
import { onRequestPost as handleAnalyzeDepth } from './api/analyze-depth.ts';

function buildContext(request: Request, env: Env): PagesContext<Env> {
  return {
    request,
    env,
    next: async () =>
      env.ASSETS ? env.ASSETS.fetch(request) : new Response('Not Found', { status: 404 }),
  };
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;
    const method = request.method.toUpperCase();

    if (pathname.startsWith('/api/')) {
      const ctx = buildContext(request, env);

      if (pathname === '/api/shopify/config' && method === 'GET') {
        return handleShopifyConfig(ctx);
      }
      if (pathname === '/api/shopify/webhooks' && method === 'POST') {
        return handleShopifyWebhooks(ctx);
      }
      if (pathname === '/api/shopify/products' && method === 'GET') {
        return handleShopifyProducts(ctx);
      }
      if (pathname === '/api/shopify/staged-upload' && method === 'POST') {
        return handleStagedUpload(ctx);
      }
      if (pathname === '/api/shopify/publish-media' && method === 'POST') {
        return handlePublishMedia(ctx);
      }
      if (pathname === '/api/shopify/billing/subscribe' && method === 'POST') {
        return handleBillingSubscribe(ctx);
      }
      if (pathname === '/api/analyze-depth' && method === 'POST') {
        return handleAnalyzeDepth(ctx);
      }

      return jsonResponse({ error: 'API route not found' }, 404);
    }

    if (!env.ASSETS) {
      return new Response('Static assets binding not configured', { status: 500 });
    }

    const assetResponse = await env.ASSETS.fetch(request);
    const shop = url.searchParams.get('shop') || '';

    if (MYSHOPIFY_DOMAIN_RE.test(shop)) {
      const headers = new Headers(assetResponse.headers);
      headers.set(
        'Content-Security-Policy',
        `frame-ancestors https://${shop} https://admin.shopify.com;`
      );
      return new Response(assetResponse.body, {
        status: assetResponse.status,
        statusText: assetResponse.statusText,
        headers,
      });
    }

    return assetResponse;
  },
};
