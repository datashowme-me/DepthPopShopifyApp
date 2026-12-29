import { DepthProfile, OpticalParams, PresetId } from '../types/studio';
import { SAMPLE_SCENES } from './presets';

export interface PublishedProductMedia {
  videoUrl: string;
  mediaKind?: 'video' | 'image';
  extension: string;
  preset: PresetId;
  resolution: string;
  durationSec: number;
  watermarked: boolean;
  publishedAt: string;
  shopifyMediaGid: string;
}

export interface ShopifyProductItem {
  id: string;
  shopifyGid: string;
  sku: string;
  title: string;
  vendor: string;
  category: string;
  priceUsd: number;
  inventoryCount: number;
  storefrontStatus: 'active' | 'draft';
  mediaStatus: 'needs_remodel' | 'published';
  videoTitle: string;
  thumbnailUrl: string;
  sourceKind: 'sample' | 'upload';
  sourceUrl: string;
  resolution: string;
  width: number;
  height: number;
  fps: number;
  durationSec: number;
  hasAudio: boolean;
  defaultParams: OpticalParams;
  depthProfile: DepthProfile;
  publishedMedia?: PublishedProductMedia;
}

export const INITIAL_SHOPIFY_PRODUCTS: ShopifyProductItem[] = [
  {
    id: 'prod-aura-serum',
    shopifyGid: 'gid://shopify/Product/8941203114',
    sku: 'AB-SERUM-30ML',
    title: 'AURA Renew & Glow 琥珀维C精粹精华液 30ml',
    vendor: 'Aura Botanicals',
    category: '美妆护肤',
    priceUsd: 58,
    inventoryCount: 248,
    storefrontStatus: 'active',
    mediaStatus: 'needs_remodel',
    videoTitle: SAMPLE_SCENES[0].title,
    thumbnailUrl: SAMPLE_SCENES[0].imageUrl,
    sourceKind: 'sample',
    sourceUrl: SAMPLE_SCENES[0].imageUrl,
    resolution: '1920x1080',
    width: 1920,
    height: 1080,
    fps: 30,
    durationSec: 12,
    hasAudio: false,
    defaultParams: SAMPLE_SCENES[0].defaultParams,
    depthProfile: SAMPLE_SCENES[0].depthProfile,
  },
  {
    id: 'prod-chronos-watch',
    shopifyGid: 'gid://shopify/Product/8941203592',
    sku: 'CH-MECH-40NV',
    title: 'Chronos 精钢机械计时腕表 · 曜蓝表盘 40mm',
    vendor: 'Chronos Atelier',
    category: '腕表首饰',
    priceUsd: 420,
    inventoryCount: 34,
    storefrontStatus: 'active',
    mediaStatus: 'needs_remodel',
    videoTitle: SAMPLE_SCENES[1].title,
    thumbnailUrl: SAMPLE_SCENES[1].imageUrl,
    sourceKind: 'sample',
    sourceUrl: SAMPLE_SCENES[1].imageUrl,
    resolution: '1920x1080',
    width: 1920,
    height: 1080,
    fps: 30,
    durationSec: 15,
    hasAudio: false,
    defaultParams: SAMPLE_SCENES[1].defaultParams,
    depthProfile: SAMPLE_SCENES[1].depthProfile,
  },
  {
    id: 'prod-wavelength-sneaker',
    shopifyGid: 'gid://shopify/Product/8941204108',
    sku: 'WL-LOW-CRM42',
    title: 'Wavelength 米白真皮拼接麂皮低帮运动鞋',
    vendor: 'Wavelength Footwear',
    category: '鞋服穿戴',
    priceUsd: 185,
    inventoryCount: 112,
    storefrontStatus: 'active',
    mediaStatus: 'needs_remodel',
    videoTitle: SAMPLE_SCENES[2].title,
    thumbnailUrl: SAMPLE_SCENES[2].imageUrl,
    sourceKind: 'sample',
    sourceUrl: SAMPLE_SCENES[2].imageUrl,
    resolution: '1920x1080',
    width: 1920,
    height: 1080,
    fps: 30,
    durationSec: 18,
    hasAudio: false,
    defaultParams: SAMPLE_SCENES[2].defaultParams,
    depthProfile: SAMPLE_SCENES[2].depthProfile,
  },
  {
    id: 'prod-obsidian-earbuds',
    shopifyGid: 'gid://shopify/Product/8941204877',
    sku: 'OB-ANC-PRO2',
    title: 'Obsidian Pro 曜石黑主动降噪无线耳机',
    vendor: 'Obsidian Audio',
    category: '消费电子',
    priceUsd: 149,
    inventoryCount: 86,
    storefrontStatus: 'active',
    mediaStatus: 'needs_remodel',
    videoTitle: SAMPLE_SCENES[3].title,
    thumbnailUrl: SAMPLE_SCENES[3].imageUrl,
    sourceKind: 'sample',
    sourceUrl: SAMPLE_SCENES[3].imageUrl,
    resolution: '1920x1080',
    width: 1920,
    height: 1080,
    fps: 60,
    durationSec: 10,
    hasAudio: false,
    defaultParams: SAMPLE_SCENES[3].defaultParams,
    depthProfile: SAMPLE_SCENES[3].depthProfile,
  },
];

export interface ShopifyBillingPlan {
  id: 'free' | 'pro' | 'plus';
  name: string;
  audience: string;
  priceUsdMonthly: number;
  trialDays: number;
  creditsGrant: number;
  summary: string;
  limits: string[];
  recommended?: boolean;
}

export const SHOPIFY_BILLING_PLANS: ShopifyBillingPlan[] = [
  {
    id: 'free',
    name: 'Starter Free',
    audience: '适合首轮测品的新店商家',
    priceUsdMonthly: 0,
    trialDays: 0,
    creditsGrant: 15,
    summary: '零门槛安装体验，所有算力在商家浏览器本地 GPU 完成。',
    limits: [
      '每日 3 次 3 秒光学预览（带预览角标）',
      '支持全部 3 套 DTC 棚拍光学预设',
      '本地 WebGL2 / WebGPU 实时分屏对比',
      '含 15 秒无水印体验额度',
    ],
  },
  {
    id: 'pro',
    name: 'Merchant Pro',
    audience: '适合高频上新与 TikTok 投流的独立站',
    priceUsdMonthly: 19,
    trialDays: 7,
    creditsGrant: 300,
    summary: '浏览器本地零 GPU 服务器成本，通过 Shopify 月账单直接订阅。',
    limits: [
      '1080P 无水印本机无限次光学导出',
      '一键回写 Shopify 商品详情页主图视频',
      '自动保留原片无损音轨与恒定帧率',
      '浏览器本地自动锁焦 + AI 语义锁焦双引擎',
    ],
    recommended: true,
  },
  {
    id: 'plus',
    name: 'Brand Plus',
    audience: '适合多 SKU 品牌站与 Shopify Plus 团队',
    priceUsdMonthly: 49,
    trialDays: 14,
    creditsGrant: 1000,
    summary: '覆盖全店 SKU 商品视频升级与统一品牌视觉规范。',
    limits: [
      '包含 Merchant Pro 全部无水印本地导出权益',
      '一键批量套用品牌专属光学参数到多件商品',
      '多成员 Shopify Admin 权限协同管理',
      '商业素材全程本地处理，不经过第三方存储桶',
    ],
  },
];
