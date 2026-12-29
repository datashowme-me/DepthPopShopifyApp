import {
  Env,
  PagesContext,
  SHOPIFY_API_VERSION,
  jsonResponse,
} from '../../lib/shopifyEdge.ts';

export async function onRequestGet(context: PagesContext<Env>): Promise<Response> {
  const { env, request } = context;
  const origin = new URL(request.url).origin;
  const configured = Boolean(env.SHOPIFY_API_KEY && env.SHOPIFY_API_SECRET);

  return jsonResponse({
    configured,
    apiKey: env.SHOPIFY_API_KEY || '',
    apiVersion: SHOPIFY_API_VERSION,
    appUrl: env.SHOPIFY_APP_URL || origin,
    scopes: ['read_products', 'write_products'],
    complianceWebhooks: [
      'customers/data_request',
      'customers/redact',
      'shop/redact',
      'app/uninstalled',
    ],
  });
}
