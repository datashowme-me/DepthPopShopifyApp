export interface Env {
  SHOPIFY_API_KEY?: string;
  SHOPIFY_API_SECRET?: string;
  SHOPIFY_APP_URL?: string;
  SHOPIFY_BILLING_TEST?: string;
  GEMINI_API_KEY?: string;
  ASSETS?: {
    fetch: (input: Request | URL | string) => Promise<Response>;
  };
}

export interface PagesContext<E = Env> {
  request: Request;
  env: E;
  next: () => Promise<Response>;
}

export const SHOPIFY_API_VERSION = '2025-10';
export const MYSHOPIFY_DOMAIN_RE = /^[a-zA-Z0-9][a-zA-Z0-9-]*\.myshopify\.com$/;
export const SHOPIFY_PRODUCT_GID_RE = /^gid:\/\/shopify\/Product\/\d+$/;

export const SERVER_BILLING_PLANS: Record<
  'pro' | 'plus',
  { name: string; priceUsd: number; trialDays: number }
> = {
  pro: { name: 'DepthPop Merchant Pro', priceUsd: 19, trialDays: 7 },
  plus: { name: 'DepthPop Brand Plus', priceUsd: 49, trialDays: 14 },
};

export interface VerifiedSession {
  shop: string;
  sessionToken: string;
  sub?: string;
}

export function cleanEnvCredential(value: string | undefined): string {
  if (!value) return '';
  return value.trim().replace(/^["']|["']$/g, '').trim();
}

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function bytesToBase64Url(bytes: Uint8Array): string {
  return bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToText(input: string): string {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  return atob(padded + '='.repeat(padLen));
}

function constantTimeEqualStrings(a: string, b: string): boolean {
  if (a.length === 0 || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function computeHmacSha256Bytes(secret: string, data: ArrayBuffer | Uint8Array): Promise<Uint8Array> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const rawBuffer: ArrayBuffer =
    data instanceof Uint8Array
      ? (data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer)
      : data;
  const sig = await crypto.subtle.sign('HMAC', key, rawBuffer);
  return new Uint8Array(sig);
}

export async function verifyWebhookHmac(
  secret: string,
  rawBody: ArrayBuffer,
  hmacHeader: string
): Promise<boolean> {
  const computed = bytesToBase64(await computeHmacSha256Bytes(secret, rawBody));
  return constantTimeEqualStrings(hmacHeader, computed);
}

export async function verifyShopifySessionToken(
  request: Request,
  env: Env
): Promise<VerifiedSession> {
  const apiKey = cleanEnvCredential(env.SHOPIFY_API_KEY);
  const apiSecret = cleanEnvCredential(env.SHOPIFY_API_SECRET);
  if (!apiKey || !apiSecret) {
    throw new Error('SHOPIFY_API_KEY 或 SHOPIFY_API_SECRET 尚未配置。');
  }

  const authHeader = request.headers.get('Authorization') || '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    throw new Error('缺少 Shopify App Bridge Session Token。');
  }

  const token = match[1].trim();
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new Error('无效的 Shopify Session Token 格式。');
  }

  const [headerB64, payloadB64, sigB64] = parts;
  const header = JSON.parse(base64UrlToText(headerB64));
  if (header.alg !== 'HS256') {
    throw new Error('不支持的 JWT 签名算法。');
  }

  const encoder = new TextEncoder();
  const expectedSig = bytesToBase64Url(
    await computeHmacSha256Bytes(apiSecret, encoder.encode(`${headerB64}.${payloadB64}`))
  );
  if (!constantTimeEqualStrings(sigB64, expectedSig)) {
    let audHint = '';
    try {
      const unverified = JSON.parse(base64UrlToText(payloadB64)) as { aud?: unknown };
      if (typeof unverified.aud === 'string' && unverified.aud !== apiKey) {
        audHint = `（令牌签发给应用 ${unverified.aud}，与当前配置的 SHOPIFY_API_KEY=${apiKey} 不一致）`;
      }
    } catch {
      // Ignore malformed payload while building error hint
    }
    throw new Error(
      `Shopify Session Token 签名校验失败${audHint}：请确认 Shopify Dev Dashboard 中当前生效的唯一 Client Secret 已完整填入 Cloudflare depthpopshopifyapp 的 SHOPIFY_API_SECRET 并保存生效。`
    );
  }

  const payload = JSON.parse(base64UrlToText(payloadB64));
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

export async function exchangeForAdminToken(
  shop: string,
  sessionToken: string,
  env: Env
): Promise<string> {
  if (!MYSHOPIFY_DOMAIN_RE.test(shop)) {
    throw new Error('无效的店铺主机名。');
  }

  const resp = await fetch(`https://${shop}/admin/oauth/access_token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      client_id: cleanEnvCredential(env.SHOPIFY_API_KEY),
      client_secret: cleanEnvCredential(env.SHOPIFY_API_SECRET),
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

  const json = (await resp.json()) as { access_token?: string };
  if (!json.access_token) {
    throw new Error('Shopify 未返回有效的 Admin Access Token。');
  }
  return json.access_token;
}

export async function shopifyAdminGraphQL<T>(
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

export function isAllowedStagedResourceUrl(rawUrl: string): boolean {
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
