import React from 'react';
import {
  Check,
  Cpu,
  Download,
  Image as ImageIcon,
  RotateCcw,
  SlidersHorizontal,
  Store,
  X,
} from 'lucide-react';
import { LocalHardwareProfile } from '../lib/localHardware';
import { OPTICAL_PRESETS } from '../lib/presets';
import {
  DepthProfile,
  MediaSource,
  OpticalParams,
  PresetId,
} from '../types/studio';

interface ActiveRenderState {
  jobType: 'preview' | 'full' | 'image';
  progress: number;
  etaSec: number;
  stageLabel: string;
}

interface CompletedPublish {
  url: string;
  fileName: string;
  watermarked: boolean;
  mediaKind?: 'video' | 'image';
  durationSec: number;
  resolution: string;
  publishedToProductTitle?: string;
}

interface OpticalControlsPanelProps {
  media: MediaSource;
  activeProductTitle: string;
  params: OpticalParams;
  depthProfile: DepthProfile;
  hardware: LocalHardwareProfile | null;
  onSelectPreset: (presetId: Exclude<PresetId, 'custom'>) => void;
  onChangeParams: (patch: Partial<OpticalParams>) => void;
  onResetAutoFocus: () => void;
  onStartPreviewRender: () => void;
  onStartPublishToShopify: () => void;
  onStartPublishImageToShopify: () => void;
  onCancelRender: () => void;
  activeRender: ActiveRenderState | null;
  lastCompleted: CompletedPublish | null;
  planTier: 'free' | 'pro';
  isSignedIn: boolean;
}

function bokehToFStop(strength: number): string {
  const f = 8.0 - (strength / 100) * 6.8;
  return `f/${Math.max(1.2, f).toFixed(1)}`;
}

export function OpticalControlsPanel({
  media,
  activeProductTitle,
  params,
  depthProfile,
  hardware,
  onSelectPreset,
  onChangeParams,
  onResetAutoFocus,
  onStartPreviewRender,
  onStartPublishToShopify,
  onStartPublishImageToShopify,
  onCancelRender,
  activeRender,
  lastCompleted,
  planTier,
  isSignedIn,
}: OpticalControlsPanelProps) {
  const selectedPresetDef = OPTICAL_PRESETS.find((p) => p.id === params.preset);

  return (
    <aside className="bg-white border border-[#E1E3E5] rounded-xl p-5 flex flex-col gap-5 h-full">
      {/* Section 1: Optical Presets */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-[#1C1F23]">光学预设</h2>
          <span className="text-xs text-[#6D7175]">
            {params.preset === 'custom' ? '手动微调模式' : '一键棚拍质感'}
          </span>
        </div>

        <div className="grid grid-cols-3 gap-1 p-1 bg-[#F4F5F7] rounded-lg border border-[#E1E3E5]">
          {OPTICAL_PRESETS.map((preset) => {
            const active = params.preset === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => onSelectPreset(preset.id)}
                className={`px-2 py-2 rounded-md text-xs font-medium transition-colors whitespace-nowrap truncate cursor-pointer ${
                  active
                    ? 'bg-[#008060] text-white font-semibold shadow-xs'
                    : 'text-[#5C6168] hover:text-[#1C1F23] hover:bg-white/70'
                }`}
              >
                {preset.nameZh}
              </button>
            );
          })}
        </div>

        <p className="text-xs text-[#5C6168] leading-relaxed">
          {selectedPresetDef
            ? `${selectedPresetDef.nameEn}：${selectedPresetDef.summary}`
            : '当前为手动光学参数，可随时恢复预设或重新自动锁焦。'}
        </p>
      </section>

      {/* Section 2: Manual Optical Sliders */}
      <section className="space-y-4 pt-4 border-t border-[#EDEEEF]">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-sm font-semibold text-[#1C1F23]">
            <SlidersHorizontal className="w-3.5 h-3.5 text-[#008060]" />
            <span>手动光学微调</span>
          </div>
          <button
            type="button"
            onClick={onResetAutoFocus}
            className="inline-flex items-center gap-1 text-xs text-[#5C6168] hover:text-[#008060] transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
            <span>自动锁焦 ({depthProfile.focusDistanceMeters.toFixed(2)}m)</span>
          </button>
        </div>

        {/* Focus Distance */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <label htmlFor="slider-focus" className="text-[#1C1F23] font-medium">
              焦平面距离
            </label>
            <span className="font-mono tabular-nums text-[#008060] font-semibold">
              {params.focusDistance.toFixed(2)}m
            </span>
          </div>
          <input
            id="slider-focus"
            type="range"
            min={0.3}
            max={3.0}
            step={0.05}
            value={params.focusDistance}
            onChange={(e) =>
              onChangeParams({ focusDistance: Number(e.target.value), preset: 'custom' })
            }
            className="studio-slider"
          />
          <div className="flex justify-between text-[11px] font-mono tabular-nums text-[#8C9196]">
            <span>0.3m 特写</span>
            <span>1.0m 中景</span>
            <span>3.0m 远景</span>
          </div>
        </div>

        {/* Bokeh */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <label htmlFor="slider-bokeh" className="text-[#1C1F23] font-medium">
              虚化强度（光圈散景）
            </label>
            <span className="font-mono tabular-nums text-[#1C1F23]">
              {Math.round(params.bokehStrength)} · {bokehToFStop(params.bokehStrength)}
            </span>
          </div>
          <input
            id="slider-bokeh"
            type="range"
            min={0}
            max={100}
            step={1}
            value={params.bokehStrength}
            onChange={(e) =>
              onChangeParams({ bokehStrength: Number(e.target.value), preset: 'custom' })
            }
            className="studio-slider"
          />
        </div>

        {/* Background Dimming */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <label htmlFor="slider-dimming" className="text-[#1C1F23] font-medium">
              背景压暗降噪
            </label>
            <span className="font-mono tabular-nums text-[#1C1F23]">
              -{Math.round(params.bgDimming)}%
            </span>
          </div>
          <input
            id="slider-dimming"
            type="range"
            min={0}
            max={60}
            step={1}
            value={params.bgDimming}
            onChange={(e) =>
              onChangeParams({ bgDimming: Number(e.target.value), preset: 'custom' })
            }
            className="studio-slider"
          />
        </div>

        {/* Rim Light */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <label htmlFor="slider-rim" className="text-[#1C1F23] font-medium">
              主体边缘轮廓光
            </label>
            <span className="font-mono tabular-nums text-[#1C1F23]">
              +{Math.round(params.rimBoost)}
            </span>
          </div>
          <input
            id="slider-rim"
            type="range"
            min={0}
            max={100}
            step={1}
            value={params.rimBoost}
            onChange={(e) =>
              onChangeParams({ rimBoost: Number(e.target.value), preset: 'custom' })
            }
            className="studio-slider"
          />
        </div>
      </section>

      {/* Section 3: Route A Local GPU Render & 1-Click Shopify Publish */}
      <section className="space-y-3 pt-4 border-t border-[#EDEEEF] mt-auto">
        <div className="flex items-center justify-between text-xs text-[#5C6168]">
          <span className="inline-flex items-center gap-1.5">
            <Cpu className="w-3.5 h-3.5 text-[#008060]" />
            <span>本机 GPU 本地渲染</span>
          </span>
          <span className="font-mono tabular-nums text-[#1C1F23]">
            {hardware ? hardware.preferredCodecLabel : 'WebGL2'} · 云端算力 $0
          </span>
        </div>

        <div className="text-xs text-[#5C6168] flex items-center justify-between gap-2">
          <span>目标回写商品</span>
          <span className="font-medium text-[#1C1F23] truncate max-w-[190px]">
            {activeProductTitle}
          </span>
        </div>

        {/* Active Local Render & Publish Progress */}
        {activeRender && (
          <div className="bg-[#F4F5F7] border border-[#E1E3E5] rounded-lg p-3 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="text-[#1C1F23] font-medium">{activeRender.stageLabel}</span>
              <span className="font-mono tabular-nums text-[#008060] font-semibold">
                {activeRender.progress}% · 约剩 {activeRender.etaSec}s
              </span>
            </div>
            <div className="w-full h-1.5 bg-[#DFE3E8] rounded-full overflow-hidden">
              <div
                className="h-full bg-[#008060] transition-[width] duration-150"
                style={{ width: `${activeRender.progress}%` }}
              />
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={onCancelRender}
                className="inline-flex items-center gap-1 text-[11px] text-[#5C6168] hover:text-rose-600 cursor-pointer"
              >
                <X className="w-3 h-3" />
                <span>取消本机渲染</span>
              </button>
            </div>
          </div>
        )}

        {/* Publish Complete Banner */}
        {!activeRender && lastCompleted && (
          <div className="bg-[#F2F8F6] border border-[#008060]/35 rounded-lg p-3 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="inline-flex items-center gap-1.5 text-[#008060] font-semibold">
                <Check className="w-3.5 h-3.5" />
                <span>
                  {lastCompleted.mediaKind === 'image'
                    ? '高清静态主图已发布回商品页'
                    : lastCompleted.watermarked
                    ? '3 秒对比预览已生成'
                    : '动态视频已回写至 Shopify 商品页'}
                </span>
              </span>
              <span className="font-mono tabular-nums text-[#5C6168]">
                {lastCompleted.mediaKind === 'image'
                  ? `${lastCompleted.resolution} · PNG`
                  : `${lastCompleted.resolution} · ${lastCompleted.durationSec.toFixed(1)}s`}
              </span>
            </div>
            <a
              href={lastCompleted.url}
              download={lastCompleted.fileName}
              className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-semibold rounded-lg bg-[#008060] text-white hover:bg-[#006E52] transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              <span>
                {lastCompleted.mediaKind === 'image' ? '下载高清静态图 (PNG)' : '下载本地备份文件'}
              </span>
            </a>
          </div>
        )}

        {/* Primary & Secondary Route A Actions */}
        <div className="flex flex-col gap-2">
          <button
            type="button"
            disabled={Boolean(activeRender)}
            onClick={onStartPublishToShopify}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold rounded-lg bg-[#008060] text-white hover:bg-[#006E52] disabled:opacity-50 transition-colors whitespace-nowrap cursor-pointer"
          >
            <Store className="w-4 h-4" />
            <span>
              {planTier === 'pro'
                ? '渲染动态视频并回写商品页'
                : `本机渲染动态视频并回写 (${media.durationSec.toFixed(0)}s)`}
            </span>
          </button>

          <button
            type="button"
            disabled={Boolean(activeRender)}
            onClick={onStartPublishImageToShopify}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-[#1C1F23] text-white hover:bg-[#30353C] disabled:opacity-50 transition-colors whitespace-nowrap cursor-pointer"
          >
            <ImageIcon className="w-3.5 h-3.5" />
            <span>导出高清静态主图 (PNG) 并回写商品页</span>
          </button>

          <button
            type="button"
            disabled={Boolean(activeRender)}
            onClick={onStartPreviewRender}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium rounded-lg bg-white border border-[#D2D5D9] text-[#1C1F23] hover:bg-[#F4F5F7] disabled:opacity-50 transition-colors whitespace-nowrap cursor-pointer"
          >
            <span>本机快速生成 3 秒对比预览（免费）</span>
          </button>
        </div>

        <p className="text-[11px] text-[#6D7175] leading-relaxed">
          {isSignedIn
            ? '路线 A 零后端模式：视频在商家本机浏览器完成逐帧编码并保留原音轨，通过 Shopify GraphQL 直传商品媒体位，发布日志同步至云端。'
            : '路线 A 零后端模式：可立即在本机浏览器免费体验完整光学渲染与回写演示；连接账户后可跨设备同步发布记录。'}
        </p>
      </section>
    </aside>
  );
}
