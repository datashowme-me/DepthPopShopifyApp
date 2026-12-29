import crypto from 'crypto';
import express, { Request, Response, NextFunction } from 'express';

const SHOPIFY_API_VERSION = '2025-10';
const MYSHOPIFY_DOMAIN_RE = /^[a-zA-Z0-9][a-zA-Z0-9-]*\.myshopify\.com$/;
const SHOPIFY_PRODUCT_GID_RE = /^gid:\/\/shopify\/Product\/\d+$/;

const SERVER_BILLING_PLANS: Record<
  'pro' | 'plus',
  { name: string; priceUsd: number; trialDays: number }
> = {
  pro: { name: 'DepthPop Merchant Pro', priceUsd: 19, trialDays: 7 },
  plus: { name: 'DepthPop Brand Plus', priceUsd: 49, trialDays: 14 },
};

interface CachedAccessToken {
  accessToken: string;
  expiresAt: number;
}

interface VerifiedSessionPayload {
  shop: string;
  sessionToken: string;
  sub?: string;
}

interface AuthedShopifyRequest extends Request {
  shopifySession?: VerifiedSessionPayload;
}

// Server-memory token cache (evicted automatically on app/uninstalled webhook)
const tokenCache = new Map<string, CachedAccessToken>();

export function isShopifyConfigured(): boolean {
  return Boolean(process.env.SHOPIFY_API_KEY && process.env.SHOPIFY_API_SECRET);
}

function base64UrlDecode(input: string): Buffer {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + '='.repeat(padLen), 'base64');
}

function base64UrlEncode(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * Verifies Shopify App Bridge HS256 Session Token JWT strictly against SHOPIFY_API_SECRET
 * and enforces exact *.myshopify.com hostname validation to prevent SSRF.
 */
function verifyShopifySessionToken(token: string): VerifiedSessionPayload {
  const apiKey = process.env.SHOPIFY_API_KEY;
  const apiSecret = process.env.SHOPIFY_API_SECRET;
  if (!apiKey || !apiSecret) {
    throw new Error('SHOPIFY_API_KEY 或 SHOPIFY_API_SECRET 尚未配置。');
  }

  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new Error('无效的 Shopify Session Token 格式。');
  }

  const [headerB64, payloadB64, sigB64] = parts;
  const header = JSON.parse(base64UrlDecode(headerB64).toString('utf8'));
  if (header.alg !== 'HS256') {
    throw new Error('不支持的 JWT 签名算法。');
  }

  const expectedSig = base64UrlEncode(
    crypto.createHmac('sha256', apiSecret).update(`${headerB64}.${payloadB64}`).digest()
  );

  const actualBuf = Buffer.from(sigB64, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (actualBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(actualBuf, expectedBuf)) {
    throw new Error('Shopify Session Token 签名校验失败。');
  }

  const payload = JSON.parse(base64UrlDecode(payloadB64).toString('utf8'));
  const nowSec = Math.floor(Date.now() / 1000);

  if (typeof payload.exp !== 'number' || payload.exp < nowSec - 10) {
    throw new Error('Shopify Session Token 已过期，请刷新页面。');
  }
  if (typeof payload.nbf === 'number' && payload.nbf > nowSec + 10) {
    throw new Error('Shopify Session Token 尚未生效。');
  }
  if (payload.aud !== apiKey) {
    throw new Error('Shopify Session Token aud 与应用 Client ID 不匹配。');
  }

  const destUrl = new URL(String(payload.dest || ''));
  if (destUrl.protocol !== 'https:' || !MYSHOPIFY_DOMAIN_RE.test(destUrl.hostname)) {
    throw new Error('非法的 Shopify 店铺域名。');
  }

  return {
    shop: destUrl.hostname,
    sessionToken: token,
    sub: typeof payload.sub === 'string' ? payload.sub : undefined,
  };
}

/**
 * Exchanges verified App Bridge Session Token for an Admin API Access Token
 * using Shopify Managed Installation Token Exchange (no OAuth cookies required).
 */
async function exchangeForAdminToken(shop: string, sessionToken: string): Promise<string> {
  const cached = tokenCache.get(shop);
  if (cached && cached.expiresAt > Date.now() + 30_000) {
    return cached.accessToken;
  }

  const apiKey = process.env.SHOPIFY_API_KEY!;
  const apiSecret = process.env.SHOPIFY_API_SECRET!;

  const resp = await fetch(`https://${shop}/admin/oauth/access_token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      client_id: apiKey,
      client_secret: apiSecret,
      grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
      subject_token: sessionToken,
      subject_token_type: 'urn:ietf:params:oauth:token-type:id_token',
      requested_token_type: 'urn:shopify:params:oauth:token-type:online-access-token',
    }),
  });

  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new Error(`Shopify Token Exchange 失败 (${resp.status}): ${errText.slice(0, 140)}`);
  }

  const json = (await resp.json()) as { access_token?: string; expires_in?: number };
  if (!json.access_token) {
    throw new Error('Shopify 未返回有效的 Admin Access Token。');
  }

  const ttlMs = Math.max(60, Math.min(3600, Number(json.expires_in) || 600)) * 1000;
  tokenCache.set(shop, {
    accessToken: json.access_token,
    expiresAt: Date.now() + ttlMs,
  });

  return json.access_token;
}

async function shopifyAdminGraphQL<T>(
  shop: string,
  accessToken: string,
  query: string,
  variables?: Record<string, unknown>
): Promise<T> {
  if (!MYSHOPIFY_DOMAIN_RE.test(shop)) {
    throw new Error('无效的店铺主机名。');
  }

  const resp = await fetch(
    `https://${shop}/admin/api/${SHOPIFY_API_VERSION}/graphql.json`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Shopify-Access-Token': accessToken,
      },
      body: JSON.stringify({ query, variables }),
    }
  );

  if (!resp.ok) {
    throw new Error(`Shopify Admin GraphQL 请求失败 (${resp.status})。`);
  }

  const body = (await resp.json()) as { data?: T; errors?: { message: string }[] };
  if (body.errors && body.errors.length > 0) {
    throw new Error(body.errors[0].message || 'Shopify GraphQL 返回错误。');
  }
  if (!body.data) {
    throw new Error('Shopify GraphQL 未返回数据。');
  }
  return body.data;
}

function requireShopifySession(req: AuthedShopifyRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization || '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    res.status(401).json({ error: '缺少 Shopify App Bridge Session Token。' });
    return;
  }

  try {
    req.shopifySession = verifyShopifySessionToken(match[1]);
    next();
  } catch (err) {
    res.status(401).json({
      error: err instanceof Error ? err.message : 'Shopify 会话校验失败。',
    });
  }
}

function isAllowedStagedResourceUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return (
      host === 'storage.googleapis.com' ||
      host.endsWith('.storage.googleapis.com') ||
      host.endsWith('.shopify.com') ||
      host.endsWith('.shopifycdn.com') ||
      host.endsWith('.amazonaws.com')
    );
  } catch {
    return false;
  }
}

/**
 * Mandatory Shopify Public App Store GDPR & Lifecycle Webhook Handler.
 * MUST be mounted with express.raw({ type: 'application/json' }) before express.json().
 */
export function handleShopifyWebhook(req: Request, res: Response) {
  const secret = process.env.SHOPIFY_API_SECRET;
  if (!secret) {
    res.status(503).json({ error: 'SHOPIFY_API_SECRET 未配置。' });
    return;
  }

  const hmacHeader = req.header('X-Shopify-Hmac-Sha256') || '';
  const topic = req.header('X-Shopify-Topic') || '';
  const shopDomain = req.header('X-Shopify-Shop-Domain') || '';
  const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.from(String(req.body || ''), 'utf8');

  const computedHmac = crypto.createHmac('sha256', secret).update(rawBody).digest('base64');
  const providedBuf = Buffer.from(hmacHeader, 'utf8');
  const computedBuf = Buffer.from(computedHmac, 'utf8');

  if (
    providedBuf.length === 0 ||
    providedBuf.length !== computedBuf.length ||
    !crypto.timingSafeEqual(providedBuf, computedBuf)
  ) {
    res.status(401).json({ error: 'Invalid webhook HMAC signature' });
    return;
  }

  // Handle all 3 mandatory GDPR compliance topics + app/uninstalled
  switch (topic) {
    case 'customers/data_request':
      // Route A processes all video frames locally in browser; zero customer PII is stored.
      console.log(`[Shopify GDPR] customers/data_request acknowledged for ${shopDomain}`);
      break;
    case 'customers/redact':
      console.log(`[Shopify GDPR] customers/redact acknowledged for ${shopDomain}`);
      break;
    case 'shop/redact':
      tokenCache.delete(shopDomain);
      console.log(`[Shopify GDPR] shop/redact purged cached session for ${shopDomain}`);
      break;
    case 'app/uninstalled':
      tokenCache.delete(shopDomain);
      console.log(`[Shopify Lifecycle] app/uninstalled cleared token cache for ${shopDomain}`);
      break;
    default:
      console.log(`[Shopify Webhook] Received topic ${topic} from ${shopDomain}`);
  }

  res.status(200).json({ received: true });
}

export function createShopifyRouter() {
  const router = express.Router();

  // Public non-secret runtime capability check for Embedded App Bridge bootstrap
  router.get('/config', (_req, res) => {
    res.json({
      configured: isShopifyConfigured(),
      apiKey: process.env.SHOPIFY_API_KEY || '',
      apiVersion: SHOPIFY_API_VERSION,
      appUrl: process.env.SHOPIFY_APP_URL || process.env.APP_URL || '',
      scopes: ['read_products', 'write_products'],
      complianceWebhooks: [
        'customers/data_request',
        'customers/redact',
        'shop/redact',
        'app/uninstalled',
      ],
    });
  });

  // 1. Pull real Shopify store product catalog + attached media
  router.get('/products', requireShopifySession, async (req: AuthedShopifyRequest, res) => {
    try {
      const { shop, sessionToken } = req.shopifySession!;
      const accessToken = await exchangeForAdminToken(shop, sessionToken);

      const query = `#graphql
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

      const data = await shopifyAdminGraphQL<{
        products: { nodes: Record<string, unknown>[] };
      }>(shop, accessToken, query);

      res.json({ shop, products: data.products.nodes });
    } catch (err) {
      console.error('Shopify products fetch error:', err);
      res.status(502).json({
        error: err instanceof Error ? err.message : '无法读取 Shopify 商品目录。',
      });
    }
  });

  // 2. Request Shopify stagedUploadsCreate pre-signed target for browser-direct video upload
  router.post('/staged-upload', requireShopifySession, async (req: AuthedShopifyRequest, res) => {
    try {
      const { shop, sessionToken } = req.shopifySession!;
      const { filename, mimeType, fileSize } = req.body ?? {};

      const allowedVideoMimes = new Set(['video/mp4', 'video/webm', 'video/quicktime']);
      const allowedImageMimes = new Set(['image/png', 'image/jpeg', 'image/webp']);
      const isVideo = typeof mimeType === 'string' && allowedVideoMimes.has(mimeType);
      const isImage = typeof mimeType === 'string' && allowedImageMimes.has(mimeType);
      const maxBytes = isImage ? 20 * 1024 * 1024 : 200 * 1024 * 1024;

      if (
        typeof filename !== 'string' ||
        filename.length < 1 ||
        filename.length > 120 ||
        (!isVideo && !isImage) ||
        typeof fileSize !== 'number' ||
        !Number.isFinite(fileSize) ||
        fileSize < 1 ||
        fileSize > maxBytes
      ) {
        res.status(400).json({
          error: isImage ? '图片上传参数无效或超过 20MB 限制。' : '视频上传参数无效或超过 200MB 限制。',
        });
        return;
      }

      const accessToken = await exchangeForAdminToken(shop, sessionToken);
      const mutation = `#graphql
        mutation DepthPopStagedUpload($input: [StagedUploadInput!]!) {
          stagedUploadsCreate(input: $input) {
            stagedTargets {
              url
              resourceUrl
              parameters {
                name
                value
              }
            }
            userErrors {
              field
              message
            }
          }
        }
      `;

      const data = await shopifyAdminGraphQL<{
        stagedUploadsCreate: {
          stagedTargets: {
            url: string;
            resourceUrl: string;
            parameters: { name: string; value: string }[];
          }[];
          userErrors: { message: string }[];
        };
      }>(shop, accessToken, mutation, {
        input: [
          {
            resource: isImage ? 'IMAGE' : 'VIDEO',
            filename: filename.replace(/[^a-zA-Z0-9._-]/g, '_'),
            mimeType,
            fileSize: String(Math.round(fileSize)),
            httpMethod: 'POST',
          },
        ],
      });

      const userErrors = data.stagedUploadsCreate.userErrors;
      if (userErrors && userErrors.length > 0) {
        res.status(400).json({ error: userErrors[0].message });
        return;
      }

      const target = data.stagedUploadsCreate.stagedTargets[0];
      if (!target) {
        res.status(502).json({ error: 'Shopify 未返回 Staged Upload 目标地址。' });
        return;
      }

      res.json({ target });
    } catch (err) {
      console.error('Shopify staged-upload error:', err);
      res.status(502).json({
        error: err instanceof Error ? err.message : '创建 Shopify 视频直传凭证失败。',
      });
    }
  });

  // 3. Attach uploaded optical video back to the Shopify Product Detail Page via productCreateMedia
  router.post('/publish-media', requireShopifySession, async (req: AuthedShopifyRequest, res) => {
    try {
      const { shop, sessionToken } = req.shopifySession!;
      const { productId, resourceUrl, alt, mediaContentType: rawMediaType } = req.body ?? {};
      const mediaContentType = rawMediaType === 'IMAGE' ? 'IMAGE' : 'VIDEO';

      if (typeof productId !== 'string' || !SHOPIFY_PRODUCT_GID_RE.test(productId)) {
        res.status(400).json({ error: '无效的 Shopify 商品 GID。' });
        return;
      }
      if (typeof resourceUrl !== 'string' || !isAllowedStagedResourceUrl(resourceUrl)) {
        res.status(400).json({ error: '无效的 Shopify Staged Upload 资源地址。' });
        return;
      }

      const accessToken = await exchangeForAdminToken(shop, sessionToken);
      const mutation = `#graphql
        mutation DepthPopAttachVideo($productId: ID!, $media: [CreateMediaInput!]!) {
          productCreateMedia(productId: $productId, media: $media) {
            media {
              id
              status
              mediaContentType
            }
            mediaUserErrors {
              field
              message
            }
          }
        }
      `;

      const safeAlt =
        typeof alt === 'string' && alt.trim().length > 0
          ? alt.trim().slice(0, 120)
          : mediaContentType === 'IMAGE'
          ? 'DepthPop Optical Remodeled Product Image'
          : 'DepthPop Optical Remodeled Product Video';

      const data = await shopifyAdminGraphQL<{
        productCreateMedia: {
          media: { id: string; status: string }[];
          mediaUserErrors: { message: string }[];
        };
      }>(shop, accessToken, mutation, {
        productId,
        media: [
          {
            originalSource: resourceUrl,
            mediaContentType,
            alt: safeAlt,
          },
        ],
      });

      const errs = data.productCreateMedia.mediaUserErrors;
      if (errs && errs.length > 0) {
        res.status(400).json({ error: errs[0].message });
        return;
      }

      res.json({ media: data.productCreateMedia.media[0] || null });
    } catch (err) {
      console.error('Shopify publish-media error:', err);
      res.status(502).json({
        error: err instanceof Error ? err.message : '回写 Shopify 商品媒体失败。',
      });
    }
  });

  // 4. Official Shopify App Billing API subscription creation (server-authoritative pricing)
  router.post('/billing/subscribe', requireShopifySession, async (req: AuthedShopifyRequest, res) => {
    try {
      const { shop, sessionToken } = req.shopifySession!;
      const planId: unknown = req.body?.planId;
      if (planId !== 'pro' && planId !== 'plus') {
        res.status(400).json({ error: '无效的订阅方案编号。' });
        return;
      }

      const plan = SERVER_BILLING_PLANS[planId];
      const accessToken = await exchangeForAdminToken(shop, sessionToken);
      const appUrl = (process.env.SHOPIFY_APP_URL || process.env.APP_URL || '').replace(/\/$/, '');
      const returnUrl = appUrl ? `${appUrl}/?shop=${encodeURIComponent(shop)}&billing=confirmed` : `https://${shop}/admin/apps`;

      const mutation = `#graphql
        mutation DepthPopBilling($name: String!, $returnUrl: URL!, $trialDays: Int!, $lineItems: [AppSubscriptionLineItemInput!]!, $test: Boolean!) {
          appSubscriptionCreate(
            name: $name
            returnUrl: $returnUrl
            trialDays: $trialDays
            lineItems: $lineItems
            test: $test
          ) {
            confirmationUrl
            appSubscription {
              id
              status
            }
            userErrors {
              field
              message
            }
          }
        }
      `;

      const data = await shopifyAdminGraphQL<{
        appSubscriptionCreate: {
          confirmationUrl: string | null;
          appSubscription: { id: string; status: string } | null;
          userErrors: { message: string }[];
        };
      }>(shop, accessToken, mutation, {
        name: plan.name,
        returnUrl,
        trialDays: plan.trialDays,
        test: process.env.NODE_ENV !== 'production',
        lineItems: [
          {
            plan: {
              appRecurringPricingDetails: {
                price: { amount: plan.priceUsd, currencyCode: 'USD' },
                interval: 'EVERY_30_DAYS',
              },
            },
          },
        ],
      });

      const errs = data.appSubscriptionCreate.userErrors;
      if (errs && errs.length > 0) {
        res.status(400).json({ error: errs[0].message });
        return;
      }

      res.json({
        confirmationUrl: data.appSubscriptionCreate.confirmationUrl,
        subscription: data.appSubscriptionCreate.appSubscription,
      });
    } catch (err) {
      console.error('Shopify billing subscribe error:', err);
      res.status(502).json({
        error: err instanceof Error ? err.message : '发起 Shopify 订阅结算失败。',
      });
    }
  });

  return router;
}
