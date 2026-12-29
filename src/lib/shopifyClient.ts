export interface ShopifyRuntimeConfig {
  configured: boolean;
  apiKey: string;
  apiVersion: string;
  appUrl: string;
  scopes: string[];
  complianceWebhooks: string[];
}

interface AppBridgeGlobal {
  idToken?: () => Promise<string>;
}

declare global {
  interface Window {
    shopify?: AppBridgeGlobal;
  }
}

export async function fetchShopifyRuntimeConfig(): Promise<ShopifyRuntimeConfig | null> {
  try {
    const resp = await fetch('/api/shopify/config');
    if (!resp.ok) return null;
    return (await resp.json()) as ShopifyRuntimeConfig;
  } catch {
    return null;
  }
}

export function getEmbeddedShopDomain(): string | null {
  if (typeof window === 'undefined') return null;
  const params = new URLSearchParams(window.location.search);
  const shop = params.get('shop') || '';
  return /^[a-zA-Z0-9][a-zA-Z0-9-]*\.myshopify\.com$/.test(shop) ? shop : null;
}

export async function getAppBridgeSessionToken(): Promise<string | null> {
  if (typeof window === 'undefined') return null;
  if (typeof window.shopify?.idToken === 'function') {
    try {
      return await window.shopify.idToken();
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Uploads a locally rendered optical video Blob directly from the merchant's browser
 * to Shopify's staged upload target, then attaches it to the Product Detail Page via productCreateMedia.
 */
export async function uploadAndPublishToLiveShopify(input: {
  sessionToken: string;
  productGid: string;
  blob: Blob;
  filename: string;
  alt: string;
  onStage: (stageLabel: string, progress: number) => void;
}): Promise<{ mediaId: string }> {
  const { sessionToken, productGid, blob, filename, alt, onStage } = input;
  const normalizedMime = blob.type.startsWith('video/mp4') ? 'video/mp4' : 'video/webm';

  onStage('2/3 请求 stagedUploadsCreate 预签名凭证…', 90);
  const stageResp = await fetch('/api/shopify/staged-upload', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${sessionToken}`,
    },
    body: JSON.stringify({
      filename,
      mimeType: normalizedMime,
      fileSize: blob.size,
    }),
  });
  const stageData = await stageResp.json();
  if (!stageResp.ok || !stageData.target) {
    throw new Error(stageData?.error || '获取 Shopify 上传凭证失败。');
  }

  const { url, resourceUrl, parameters } = stageData.target as {
    url: string;
    resourceUrl: string;
    parameters: { name: string; value: string }[];
  };

  onStage('2/3 浏览器直传视频至 Shopify 媒体库…', 94);
  const formData = new FormData();
  for (const param of parameters) {
    formData.append(param.name, param.value);
  }
  formData.append('file', blob, filename);

  const uploadResp = await fetch(url, {
    method: 'POST',
    body: formData,
  });
  if (!uploadResp.ok) {
    throw new Error(`直传视频至 Shopify 媒体存储失败 (${uploadResp.status})。`);
  }

  onStage('3/3 调用 productCreateMedia 挂载至商品详情页…', 98);
  const attachResp = await fetch('/api/shopify/publish-media', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${sessionToken}`,
    },
    body: JSON.stringify({
      productId: productGid,
      resourceUrl,
      alt,
    }),
  });
  const attachData = await attachResp.json();
  if (!attachResp.ok) {
    throw new Error(attachData?.error || '挂载视频至 Shopify 商品页失败。');
  }

  return {
    mediaId: attachData?.media?.id || `gid://shopify/Video/${Date.now()}`,
  };
}

export async function createLiveShopifySubscription(input: {
  sessionToken: string;
  planId: 'pro' | 'plus';
}): Promise<string> {
  const resp = await fetch('/api/shopify/billing/subscribe', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${input.sessionToken}`,
    },
    body: JSON.stringify({ planId: input.planId }),
  });
  const data = await resp.json();
  if (!resp.ok || !data?.confirmationUrl) {
    throw new Error(data?.error || '无法创建 Shopify 订阅确认链接。');
  }
  const urlStr = String(data.confirmationUrl);
  const parsed = new URL(urlStr);
  const validHost =
    parsed.hostname === 'admin.shopify.com' ||
    /^[a-zA-Z0-9][a-zA-Z0-9-]*\.myshopify\.com$/.test(parsed.hostname);
  if (parsed.protocol !== 'https:' || !validHost) {
    throw new Error('返回的 Shopify 订阅链接域名校验未通过。');
  }
  return urlStr;
}
