import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Cpu,
  Download,
  Film,
  Play,
  RefreshCw,
  Search,
  Upload,
  X,
} from 'lucide-react';
import { LocalHardwareProfile } from '../lib/localHardware';
import { ShopifyProductItem } from '../lib/shopifyStore';

interface ShopifyProductLibraryProps {
  shopDomain: string;
  products: ShopifyProductItem[];
  activeProductId: string;
  hardware: LocalHardwareProfile | null;
  isLiveShopifyCatalog?: boolean;
  syncingShopify?: boolean;
  onSyncShopifyProducts?: () => void;
  onOpenInStudio: (product: ShopifyProductItem) => void;
  onAttachLocalVideoToProduct: (productId: string, file: File) => void;
}

export function ShopifyProductLibrary({
  shopDomain,
  products,
  activeProductId,
  hardware,
  isLiveShopifyCatalog,
  syncingShopify,
  onSyncShopifyProducts,
  onOpenInStudio,
  onAttachLocalVideoToProduct,
}: ShopifyProductLibraryProps) {
  const [statusFilter, setStatusFilter] = useState<'all' | 'needs_remodel' | 'published'>('all');
  const [searchText, setSearchText] = useState('');
  const [previewModalProduct, setPreviewModalProduct] = useState<ShopifyProductItem | null>(null);
  const [failedThumbs, setFailedThumbs] = useState<Record<string, boolean>>({});
  const uploadTargetIdRef = useRef<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const publishedCount = products.filter((p) => p.mediaStatus === 'published').length;
  const pendingCount = products.length - publishedCount;

  const filteredProducts = useMemo(() => {
    return products.filter((p) => {
      if (statusFilter !== 'all' && p.mediaStatus !== statusFilter) return false;
      if (searchText.trim()) {
        const q = searchText.toLowerCase();
        return (
          p.title.toLowerCase().includes(q) ||
          p.sku.toLowerCase().includes(q) ||
          p.category.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [products, statusFilter, searchText]);

  return (
    <div className="space-y-6">
      <input
        ref={fileInputRef}
        type="file"
        accept="video/mp4,video/quicktime,image/jpeg,image/png,image/webp,.mp4,.mov,.jpg,.jpeg,.png,.webp"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          const targetId = uploadTargetIdRef.current;
          if (file && targetId) {
            onAttachLocalVideoToProduct(targetId, file);
          }
          e.target.value = '';
        }}
      />

      {/* Store Context Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="text-xs text-[#5C6168] font-mono tabular-nums">
            {shopDomain} · Shopify Admin 嵌入式商品媒体库
          </div>
          <h1 className="text-2xl font-semibold text-[#1C1F23] mt-1">
            商品图片与视频光学重塑列表
          </h1>
          <p className="text-sm text-[#5C6168] mt-1">
            同时支持店铺静态商品图与实拍视频：利用浏览器本地 GPU 完成大光圈散景重塑，一键发布高清静态主图或动态视频回商品详情页。
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          {onSyncShopifyProducts && (
            <button
              type="button"
              disabled={syncingShopify}
              onClick={onSyncShopifyProducts}
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-medium rounded-lg border border-[#D2D5D9] bg-white text-[#1C1F23] hover:bg-[#F4F5F7] transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncingShopify ? 'animate-spin' : ''}`} />
              <span>{syncingShopify ? '正在同步商品…' : '同步店铺商品'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              const firstPending = products.find((p) => p.mediaStatus === 'needs_remodel') || products[0];
              if (firstPending) onOpenInStudio(firstPending);
            }}
            className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-lg bg-[#008060] text-white hover:bg-[#006E52] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span>进入光学重塑台</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* 4-Column Flat KPI Summary Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-[#E1E3E5] rounded-xl p-4">
          <div className="text-xs text-[#5C6168]">店铺可重塑商品</div>
          <div className="text-2xl font-semibold font-mono tabular-nums text-[#1C1F23] mt-1">
            {products.length}
          </div>
          <div className="text-xs text-[#6D7175] mt-1">
            {isLiveShopifyCatalog ? '已实时同步店铺商品目录' : '已同步 Admin GraphQL 媒体位'}
          </div>
        </div>

        <div className="bg-white border border-[#E1E3E5] rounded-xl p-4">
          <div className="text-xs text-[#5C6168]">已发布光学重塑版</div>
          <div className="text-2xl font-semibold font-mono tabular-nums text-[#008060] mt-1">
            {publishedCount}
          </div>
          <div className="text-xs text-[#6D7175] mt-1">待优化商品剩余 {pendingCount} 件</div>
        </div>

        <div className="bg-white border border-[#E1E3E5] rounded-xl p-4">
          <div className="text-xs text-[#5C6168]">云端 GPU 算力成本</div>
          <div className="text-2xl font-semibold font-mono tabular-nums text-[#1C1F23] mt-1">
            $0.00
          </div>
          <div className="text-xs text-[#6D7175] mt-1">路线 A · 100% 浏览器本地渲染</div>
        </div>

        <div className="bg-white border border-[#E1E3E5] rounded-xl p-4">
          <div className="text-xs text-[#5C6168] flex items-center gap-1.5">
            <Cpu className="w-3.5 h-3.5 text-[#008060]" />
            <span>本机硬件加速引擎</span>
          </div>
          <div className="text-sm font-semibold text-[#1C1F23] mt-2 truncate">
            {hardware
              ? hardware.webgpuSupported
                ? 'WebGPU + WebGL2 就绪'
                : hardware.webgl2Supported
                ? 'WebGL2 硬件加速就绪'
                : '标准 Canvas 兼容模式'
              : '检测本机显卡中…'}
          </div>
          <div className="text-xs text-[#6D7175] font-mono tabular-nums mt-1 truncate">
            {hardware ? `${hardware.preferredCodecLabel} · ${hardware.cpuCores} 核` : '本地零传输'}
          </div>
        </div>
      </div>

      {/* Filter Tabs + Search */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-white border border-[#E1E3E5] rounded-lg">
          {(
            [
              { id: 'all', label: `全部商品 (${products.length})` },
              { id: 'needs_remodel', label: `待优化 (${pendingCount})` },
              { id: 'published', label: `已发布重塑版 (${publishedCount})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStatusFilter(tab.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                statusFilter === tab.id
                  ? 'bg-[#1C1F23] text-white'
                  : 'text-[#5C6168] hover:text-[#1C1F23]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="w-3.5 h-3.5 text-[#8C9196] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            placeholder="搜索商品名称、SKU 或类目…"
            className="w-full pl-8 pr-3 py-2 text-xs bg-white border border-[#D2D5D9] rounded-lg text-[#1C1F23] placeholder:text-[#8C9196] focus:outline-none focus:border-[#008060]"
          />
        </div>
      </div>

      {/* Shopify Admin High-Density Product Media Table */}
      <div className="bg-white border border-[#E1E3E5] rounded-xl overflow-x-auto">
        {filteredProducts.length === 0 ? (
          <div className="py-12 text-center space-y-2">
            <p className="text-sm font-medium text-[#1C1F23]">未找到匹配的商品</p>
            <p className="text-xs text-[#5C6168]">请清空搜索词或切换上方筛选状态。</p>
          </div>
        ) : (
          <table className="w-full text-left border-collapse min-w-[860px]">
            <thead>
              <tr className="border-b border-[#E1E3E5] bg-[#FAFBFB] text-xs text-[#5C6168]">
                <th className="py-3 px-4 font-medium">Shopify 商品与主图视频</th>
                <th className="py-3 px-4 font-medium">原片规格</th>
                <th className="py-3 px-4 font-medium text-right">售价 / 库存</th>
                <th className="py-3 px-4 font-medium">光学重塑状态</th>
                <th className="py-3 px-4 font-medium text-right">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EDEEEF] text-xs">
              {filteredProducts.map((product) => {
                const isSelected = product.id === activeProductId;
                const isPublished = product.mediaStatus === 'published';
                return (
                  <tr
                    key={product.id}
                    className={`transition-colors ${
                      isSelected ? 'bg-[#F2F8F6]/70' : 'hover:bg-[#FAFBFB]'
                    }`}
                  >
                    <td className="py-3.5 px-4">
                      <div className="flex items-center gap-3.5">
                        <div className="w-20 h-12 rounded-lg overflow-hidden bg-[#0B0D11] border border-[#E1E3E5] shrink-0">
                          {failedThumbs[product.id] ? (
                            <div className="w-full h-full flex items-center justify-center text-slate-400">
                              <Film className="w-4 h-4" />
                            </div>
                          ) : (
                            <img
                              src={product.thumbnailUrl}
                              alt={product.title}
                              referrerPolicy="no-referrer"
                              onError={() =>
                                setFailedThumbs((prev) => ({ ...prev, [product.id]: true }))
                              }
                              className="w-full h-full object-cover"
                            />
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="font-semibold text-[#1C1F23] truncate max-w-[300px]">
                            {product.title}
                          </div>
                          <div className="text-[11px] text-[#6D7175] font-mono tabular-nums mt-0.5">
                            SKU {product.sku} · {product.category} · {product.vendor}
                          </div>
                        </div>
                      </div>
                    </td>

                    <td className="py-3.5 px-4 font-mono tabular-nums text-[#5C6168] whitespace-nowrap">
                      <div>{product.resolution} · {product.fps}fps · {product.durationSec.toFixed(1)}s</div>
                      <div className="text-[11px] text-[#8C9196] mt-0.5">
                        {product.sourceKind === 'upload' ? '本地实拍视频已绑定' : '店铺现有实拍原片'}
                      </div>
                    </td>

                    <td className="py-3.5 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                      <div className="font-medium text-[#1C1F23]">${product.priceUsd.toFixed(2)}</div>
                      <div className="text-[11px] text-[#6D7175] mt-0.5">库存 {product.inventoryCount}</div>
                    </td>

                    <td className="py-3.5 px-4 whitespace-nowrap">
                      {isPublished && product.publishedMedia ? (
                        <div className="space-y-0.5">
                          <div className="inline-flex items-center gap-1.5 font-medium text-[#008060]">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>已挂载至商品详情页</span>
                          </div>
                          <div className="text-[11px] text-[#6D7175] font-mono tabular-nums">
                            {product.publishedMedia.resolution} · {product.publishedMedia.publishedAt}
                          </div>
                        </div>
                      ) : (
                        <div className="space-y-0.5">
                          <div className="font-medium text-[#8A5A00]">待光学重塑</div>
                          <div className="text-[11px] text-[#6D7175]">
                            锁焦建议 {product.depthProfile.focusDistanceMeters.toFixed(2)}m
                          </div>
                        </div>
                      )}
                    </td>

                    <td className="py-3.5 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            uploadTargetIdRef.current = product.id;
                            fileInputRef.current?.click();
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-[#D2D5D9] bg-white text-[#1C1F23] hover:bg-[#F4F5F7] transition-colors cursor-pointer"
                        >
                          <Upload className="w-3 h-3" />
                          <span>导入图片/视频</span>
                        </button>

                        {isPublished && product.publishedMedia && (
                          <button
                            type="button"
                            onClick={() => setPreviewModalProduct(product)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-[#008060]/40 bg-[#F2F8F6] text-[#008060] hover:bg-[#E4F2EC] transition-colors cursor-pointer"
                          >
                            <Play className="w-3 h-3" />
                            <span>查看成片</span>
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => onOpenInStudio(product)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#008060] text-white hover:bg-[#006E52] transition-colors cursor-pointer"
                        >
                          <span>{isPublished ? '重新调色' : '光学重塑'}</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Published Product Video Playback Modal */}
      {previewModalProduct && previewModalProduct.publishedMedia && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setPreviewModalProduct(null)}
        >
          <div
            className="bg-white border border-[#E1E3E5] rounded-xl max-w-3xl w-full overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-[#E1E3E5] flex items-center justify-between gap-4">
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-[#1C1F23] truncate">
                  {previewModalProduct.title} · 已发布光学重塑视频
                </h3>
                <div className="text-[11px] font-mono tabular-nums text-[#5C6168] mt-0.5">
                  Media ID {previewModalProduct.publishedMedia.shopifyMediaGid} · {previewModalProduct.publishedMedia.resolution}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPreviewModalProduct(null)}
                aria-label="关闭预览"
                className="p-1.5 rounded-lg text-[#5C6168] hover:bg-[#F4F5F7] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="bg-[#0B0D11] aspect-video">
              {previewModalProduct.publishedMedia.mediaKind === 'image' ? (
                <img
                  src={previewModalProduct.publishedMedia.videoUrl}
                  alt={previewModalProduct.title}
                  className="w-full h-full object-contain"
                />
              ) : (
                <video
                  src={previewModalProduct.publishedMedia.videoUrl}
                  controls
                  autoPlay
                  loop
                  className="w-full h-full object-contain"
                />
              )}
            </div>

            <div className="px-5 py-3.5 bg-[#FAFBFB] border-t border-[#E1E3E5] flex items-center justify-between gap-3">
              <span className="text-xs text-[#5C6168]">
                {isLiveShopifyCatalog
                  ? '该成片由本机浏览器 GPU 直接渲染生成，并已发布至 Shopify 商品媒体位。'
                  : '该成片由本机浏览器 GPU 直接渲染生成，已同步至商品媒体库。'}
              </span>
              <a
                href={previewModalProduct.publishedMedia.videoUrl}
                download={`${previewModalProduct.sku}_depthpop.${previewModalProduct.publishedMedia.extension}`}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-[#008060] text-white hover:bg-[#006E52] transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                <span>下载本地备份</span>
              </a>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
