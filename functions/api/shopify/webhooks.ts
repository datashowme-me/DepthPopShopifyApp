import {
  Env,
  PagesContext,
  cleanEnvCredential,
  jsonResponse,
  verifyWebhookHmac,
} from '../../lib/shopifyEdge.ts';

const MAX_WEBHOOK_BYTES = 2 * 1024 * 1024;

export async function onRequestPost(context: PagesContext<Env>): Promise<Response> {
  const { env, request } = context;
  const secret = cleanEnvCredential(env.SHOPIFY_API_SECRET);
  if (!secret) {
    return jsonResponse({ error: 'SHOPIFY_API_SECRET 未配置。' }, 503);
  }

  const contentLength = Number(request.headers.get('Content-Length') || '0');
  if (Number.isFinite(contentLength) && contentLength > MAX_WEBHOOK_BYTES) {
    return jsonResponse({ error: 'Webhook payload too large' }, 413);
  }

  const hmacHeader = request.headers.get('X-Shopify-Hmac-Sha256') || '';
  const topic = request.headers.get('X-Shopify-Topic') || '';
  const shopDomain = request.headers.get('X-Shopify-Shop-Domain') || '';
  const rawBody = await request.arrayBuffer();

  if (rawBody.byteLength > MAX_WEBHOOK_BYTES) {
    return jsonResponse({ error: 'Webhook payload too large' }, 413);
  }

  const isValid = await verifyWebhookHmac(secret, rawBody, hmacHeader);
  if (!isValid) {
    return jsonResponse({ error: 'Invalid webhook HMAC signature' }, 401);
  }

  switch (topic) {
    case 'customers/data_request':
      console.log(`[Shopify GDPR] customers/data_request acknowledged for ${shopDomain}`);
      break;
    case 'customers/redact':
      console.log(`[Shopify GDPR] customers/redact acknowledged for ${shopDomain}`);
      break;
    case 'shop/redact':
      console.log(`[Shopify GDPR] shop/redact acknowledged for ${shopDomain}`);
      break;
    case 'app/uninstalled':
      console.log(`[Shopify Lifecycle] app/uninstalled acknowledged for ${shopDomain}`);
      break;
    default:
      console.log(`[Shopify Webhook] Received topic ${topic} from ${shopDomain}`);
  }

  return jsonResponse({ received: true }, 200);
}
