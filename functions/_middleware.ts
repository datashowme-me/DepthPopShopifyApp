import { Env, PagesContext } from './lib/shopifyEdge.ts';

const MYSHOPIFY_DOMAIN_RE = /^[a-zA-Z0-9][a-zA-Z0-9-]*\.myshopify\.com$/;

export async function onRequest(context: PagesContext<Env>): Promise<Response> {
  const response = await context.next();
  const url = new URL(context.request.url);
  const shop = url.searchParams.get('shop') || '';

  if (MYSHOPIFY_DOMAIN_RE.test(shop)) {
    const nextHeaders = new Headers(response.headers);
    nextHeaders.set(
      'Content-Security-Policy',
      `frame-ancestors https://${shop} https://admin.shopify.com;`
    );
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers: nextHeaders,
    });
  }

  return response;
}
