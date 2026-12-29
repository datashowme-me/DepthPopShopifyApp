import { SAMPLE_SCENES } from './presets';
import { ShopifyProductItem } from './shopifyStore';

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

export async function getAppBridgeSessionTokenWithRetry(
  attempts = 8,
  delayMs = 250
): Promise<string | null> {
  for (let i = 0; i < attempts; i++) {
    const token = await getAppBridgeSessionToken();
    if (token) return token;
    if (i < attempts - 1) {
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
  return null;
}

interface ShopifyGraphQLProductNode {
  id: string;
  title?: string;
  vendor?: string;
  productType?: string;
  status?: string;
  totalInventory?: number;
  featuredMedia?: {
    preview?: {
      image?: {
        url?: string;
      } | null;
    } | null;
  } | null;
  variants?: {
    nodes?: {
      sku?: string | null;
      price?: string | null;
    }[];
  } | null;
  media?: {
    nodes?: {
      mediaContentType?: string;
      id?: string;
      duration?: number | null;
      sources?: {
        url?: string;
        mimeType?: string;
        width?: number;
        height?: number;
      }[];
    }[];
  } | null;
}

export async function fetchLiveShopifyProducts(sessionToken: string): Promise<{
  shop: string;
  products: ShopifyProductItem[];
}> {
  const resp = await fetch('/api/shopify/products', {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${sessionToken}`,
      Accept: 'application/json',
    },
  });
  const data = await resp.json();
  if (!resp.ok) {
    throw new Error(data?.error || `无法拉取 Shopify 商品目录 (${resp.status})。`);
  }

  const rawNodes = (Array.isArray(data.products) ? data.products : []) as ShopifyGraphQLProductNode[];
  const mapped: ShopifyProductItem[] = rawNodes.map((node, index) => {
    const fallbackScene = SAMPLE_SCENES[index % SAMPLE_SCENES.length];
    const numericId = node.id.split('/').pop() || String(index + 1);
    const firstVariant = node.variants?.nodes?.[0];
    const sku =
      firstVariant?.sku && firstVariant.sku.trim().length > 0
        ? firstVariant.sku.trim()
        : `SHP-${numericId.slice(-5)}`;
    const priceUsd = Number(firstVariant?.price) || 0;
    const featuredImage = node.featuredMedia?.preview?.image?.url || fallbackScene.imageUrl;

    const videoNode = node.media?.nodes?.find((m) => m.mediaContentType === 'VIDEO');
    const mp4Source =
      videoNode?.sources?.find((s) => s.mimeType === 'video/mp4' && s.url) ||
      videoNode?.sources?.find((s) => Boolean(s.url));

    const hasLiveVideo = Boolean(mp4Source?.url);
    const width = mp4Source?.width || 1920;
    const height = mp4Source?.height || 1080;
    const durationSec =
      videoNode?.duration && videoNode.duration > 0
        ? Math.min(60, Math.max(1, videoNode.duration / 1000))
        : 10;

    return {
      id: `shopify-${numericId}`,
      shopifyGid: node.id,
      sku,
      title: node.title || '未命名 Shopify 商品',
      vendor: node.vendor || 'Shopify Store',
      category: node.productType || '店铺商品',
      priceUsd,
      inventoryCount: typeof node.totalInventory === 'number' ? node.totalInventory : 0,
      storefrontStatus: node.status === 'ACTIVE' ? 'active' : 'draft',
      mediaStatus: 'needs_remodel',
      videoTitle: hasLiveVideo ? `${node.title || sku} 店铺主图视频` : `${node.title || sku} 商品主图`,
      thumbnailUrl: featuredImage,
      sourceKind: hasLiveVideo ? 'upload' : 'sample',
      sourceUrl: hasLiveVideo && mp4Source?.url ? mp4Source.url : featuredImage,
      resolution: `${width}x${height}`,
      width,
      height,
      fps: 30,
      durationSec,
      hasAudio: hasLiveVideo,
      defaultParams: fallbackScene.defaultParams,
      depthProfile: {
        ...fallbackScene.depthProfile,
        subjectName: node.title || '店铺商品',
        subjectCategory: node.productType || '商品展示',
      },
    };
  });

  return {
    shop: typeof data.shop === 'string' ? data.shop : '',
    products: mapped,
  };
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
  mediaType?: 'VIDEO' | 'IMAGE';
  onStage: (stageLabel: string, progress: number) => void;
}): Promise<{ mediaId: string }> {
  const { sessionToken, productGid, blob, filename, alt, onStage } = input;
  const resolvedMediaType: 'VIDEO' | 'IMAGE' =
    input.mediaType || (blob.type.startsWith('image/') ? 'IMAGE' : 'VIDEO');
  const normalizedMime =
    resolvedMediaType === 'IMAGE'
      ? blob.type === 'image/jpeg' || blob.type === 'image/webp'
        ? blob.type
        : 'image/png'
      : blob.type.startsWith('video/mp4')
      ? 'video/mp4'
      : 'video/webm';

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

  onStage(
    resolvedMediaType === 'IMAGE'
      ? '2/3 浏览器直传高清静态图至 Shopify 媒体库…'
      : '2/3 浏览器直传视频至 Shopify 媒体库…',
    94
  );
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
    throw new Error(
      `直传${resolvedMediaType === 'IMAGE' ? '图片' : '视频'}至 Shopify 媒体存储失败 (${uploadResp.status})。`
    );
  }

  onStage(
    resolvedMediaType === 'IMAGE'
      ? '3/3 调用 productCreateMedia 挂载至商品图片位…'
      : '3/3 调用 productCreateMedia 挂载至商品详情页…',
    98
  );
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
      mediaContentType: resolvedMediaType,
    }),
  });
  const attachData = await attachResp.json();
  if (!attachResp.ok) {
    throw new Error(
      attachData?.error ||
        `挂载${resolvedMediaType === 'IMAGE' ? '图片' : '视频'}至 Shopify 商品页失败。`
    );
  }

  return {
    mediaId:
      attachData?.media?.id ||
      `gid://shopify/${resolvedMediaType === 'IMAGE' ? 'MediaImage' : 'Video'}/${Date.now()}`,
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
