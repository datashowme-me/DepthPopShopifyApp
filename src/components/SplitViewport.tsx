import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Cpu,
  Crosshair,
  Eye,
  Layers,
  MoveHorizontal,
  Pause,
  Play,
  Sparkles,
  Upload,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { DepthProgressUpdate } from '../lib/depthAnythingEngine';
import { DepthPopOpticalEngine } from '../lib/opticalEngine';
import { DepthProfile, MediaSource, NeuralDepthMap, OpticalParams } from '../types/studio';

interface SplitViewportProps {
  media: MediaSource;
  shopifyProductMeta?: { sku: string; title: string; priceUsd: number };
  params: OpticalParams;
  depthProfile: DepthProfile;
  neuralDepthMap: NeuralDepthMap | null;
  neuralDepthStatus: DepthProgressUpdate | null;
  previewStartSec: number;
  onPreviewStartChange: (sec: number) => void;
  onUploadFile: (file: File) => void;
  onAnalyzeDepth: (frameDataUrl: string) => void;
  onRunNeuralDepth: (source: HTMLImageElement | HTMLVideoElement, forceRefresh?: boolean) => void;
  analyzingDepth: boolean;
  onFocusPointClick: (nx: number, ny: number) => void;
}

export function SplitViewport({
  media,
  shopifyProductMeta,
  params,
  depthProfile,
  neuralDepthMap,
  neuralDepthStatus,
  previewStartSec,
  onPreviewStartChange,
  onUploadFile,
  onAnalyzeDepth,
  onRunNeuralDepth,
  analyzingDepth,
  onFocusPointClick,
}: SplitViewportProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const imageRef = useRef<HTMLImageElement | null>(null);
  const engineRef = useRef<DepthPopOpticalEngine | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [splitX, setSplitX] = useState(0.46);
  const [draggingSplit, setDraggingSplit] = useState(false);
  const [isPlaying, setIsPlaying] = useState(true);
  const [isMuted, setIsMuted] = useState(true);
  const [currentTime, setCurrentTime] = useState(0);
  const [showDepthMap, setShowDepthMap] = useState(false);
  const [pickFocusMode, setPickFocusMode] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);
  const [mediaLoaded, setMediaLoaded] = useState(false);
  const [mediaError, setMediaError] = useState<string | null>(null);

  const paramsRef = useRef(params);
  paramsRef.current = params;
  const depthProfileRef = useRef(depthProfile);
  depthProfileRef.current = depthProfile;
  const neuralDepthMapRef = useRef(neuralDepthMap);
  neuralDepthMapRef.current = neuralDepthMap;
  const splitXRef = useRef(splitX);
  splitXRef.current = splitX;
  const showDepthMapRef = useRef(showDepthMap);
  showDepthMapRef.current = showDepthMap;
  const isPlayingRef = useRef(isPlaying);
  isPlayingRef.current = isPlaying;
  const lastAutoDepthKeyRef = useRef<string | null>(null);
  const onRunNeuralDepthRef = useRef(onRunNeuralDepth);
  onRunNeuralDepthRef.current = onRunNeuralDepth;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const engine = new DepthPopOpticalEngine(canvas);
    engineRef.current = engine;
    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  useEffect(() => {
    setMediaLoaded(false);
    setMediaError(null);
    setCurrentTime(0);
    engineRef.current?.resetTemporalSmoothing();

    if (media.kind === 'sample') {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        imageRef.current = img;
        setMediaLoaded(true);
      };
      img.onerror = () => {
        setMediaError('示例商品画面加载失败，请切换商品或上传本地视频。');
      };
      img.src = media.url;
      return;
    }

    const vid = videoRef.current;
    if (!vid) return;
    vid.src = media.url;
    vid.load();
  }, [media]);

  // Automatically run browser-local Depth-Anything-V2 once per loaded product image/video
  useEffect(() => {
    if (!mediaLoaded) return;
    const key = `${media.id}|${media.url}`;
    if (lastAutoDepthKeyRef.current === key) return;
    const sourceEl = media.kind === 'upload' ? videoRef.current : imageRef.current;
    if (!sourceEl) return;
    lastAutoDepthKeyRef.current = key;
    onRunNeuralDepthRef.current(sourceEl, false);
  }, [media.id, media.url, media.kind, mediaLoaded]);

  useEffect(() => {
    let rafId = 0;
    let sampleClock = 0;
    let lastTs = performance.now();

    const loop = (now: number) => {
      const dt = Math.min(0.1, (now - lastTs) / 1000);
      lastTs = now;

      const engine = engineRef.current;
      if (engine && mediaLoaded) {
        const activeDepthCanvas = neuralDepthMapRef.current?.canvas ?? null;
        if (media.kind === 'sample' && imageRef.current) {
          if (isPlayingRef.current) {
            sampleClock = (sampleClock + dt) % Math.max(1, media.durationSec);
            setCurrentTime(sampleClock);
          }
          const motionOffset = isPlayingRef.current
            ? activeDepthCanvas
              ? {
                  x: Math.sin(sampleClock * 0.95) * 0.014,
                  y: Math.cos(sampleClock * 0.7) * 0.008,
                }
              : {
                  x: Math.sin(sampleClock * 1.15) * 0.0095,
                  y: Math.cos(sampleClock * 0.85) * 0.006,
                }
            : { x: 0, y: 0 };

          engine.render({
            source: imageRef.current,
            params: paramsRef.current,
            depthProfile: depthProfileRef.current,
            depthMapCanvas: activeDepthCanvas,
            splitX: splitXRef.current,
            showDepthMap: showDepthMapRef.current,
            motionOffset,
          });
        } else if (media.kind === 'upload' && videoRef.current && videoRef.current.readyState >= 2) {
          engine.render({
            source: videoRef.current,
            params: paramsRef.current,
            depthProfile: depthProfileRef.current,
            depthMapCanvas: activeDepthCanvas,
            splitX: splitXRef.current,
            showDepthMap: showDepthMapRef.current,
          });
          setCurrentTime(videoRef.current.currentTime);
        }
      }

      rafId = requestAnimationFrame(loop);
    };

    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, [media, mediaLoaded]);

  const updateSplitFromClientX = useCallback((clientX: number) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    const ratio = (clientX - rect.left) / rect.width;
    setSplitX(Math.min(0.96, Math.max(0.04, ratio)));
  }, []);

  useEffect(() => {
    if (!draggingSplit) return;
    const onMove = (e: PointerEvent) => updateSplitFromClientX(e.clientX);
    const onUp = () => setDraggingSplit(false);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [draggingSplit, updateSplitFromClientX]);

  const handleTogglePlay = () => {
    if (media.kind === 'upload' && videoRef.current) {
      if (videoRef.current.paused) {
        videoRef.current.play().catch(() => undefined);
        setIsPlaying(true);
      } else {
        videoRef.current.pause();
        setIsPlaying(false);
      }
    } else {
      setIsPlaying((prev) => !prev);
    }
  };

  const handleToggleMute = () => {
    const next = !isMuted;
    setIsMuted(next);
    if (videoRef.current) {
      videoRef.current.muted = next;
    }
  };

  const handleTimelineSeek = (sec: number) => {
    setCurrentTime(sec);
    if (media.kind === 'upload' && videoRef.current) {
      videoRef.current.currentTime = sec;
    }
  };

  const isNeuralDepthBusy =
    neuralDepthStatus?.stage === 'loading_model' || neuralDepthStatus?.stage === 'inferring';

  const handleTriggerNeuralDepth = () => {
    const source = media.kind === 'upload' ? videoRef.current : imageRef.current;
    if (!source) return;
    onRunNeuralDepth(source, true);
  };

  const handleCaptureForAI = () => {
    const tempCanvas = document.createElement('canvas');
    const source = media.kind === 'upload' ? videoRef.current : imageRef.current;
    if (!source) return;

    const srcW = source instanceof HTMLVideoElement ? source.videoWidth : source.naturalWidth;
    const srcH = source instanceof HTMLVideoElement ? source.videoHeight : source.naturalHeight;
    if (!srcW || !srcH) return;

    const scale = Math.min(1, 768 / srcW, 768 / srcH);
    tempCanvas.width = Math.max(16, Math.round(srcW * scale));
    tempCanvas.height = Math.max(16, Math.round(srcH * scale));
    const ctx = tempCanvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(source, 0, 0, tempCanvas.width, tempCanvas.height);
    const dataUrl = tempCanvas.toDataURL('image/jpeg', 0.82);
    onAnalyzeDepth(dataUrl);
  };

  const handleViewportClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!pickFocusMode || draggingSplit) return;
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return;
    const nx = Math.min(0.95, Math.max(0.05, (e.clientX - rect.left) / rect.width));
    const ny = Math.min(0.95, Math.max(0.05, (e.clientY - rect.top) / rect.height));
    onFocusPointClick(nx, ny);
    setPickFocusMode(false);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file) onUploadFile(file);
  };

  const primaryRegion = depthProfile.regions[0];
  const previewEndSec = Math.min(media.durationSec, previewStartSec + 3);
  const maxPreviewStart = Math.max(0, media.durationSec - 3);

  return (
    <div className="flex flex-col gap-3.5">
      <video
        ref={videoRef}
        className="hidden"
        playsInline
        loop
        muted={isMuted}
        onLoadedData={() => {
          setMediaLoaded(true);
          if (videoRef.current && isPlaying) {
            videoRef.current.play().catch(() => setIsPlaying(false));
          }
        }}
        onError={() => setMediaError('无法解析上传的视频，请确保文件为 .mp4 或 .mov 格式。')}
      />

      <input
        ref={fileInputRef}
        type="file"
        accept="video/mp4,video/quicktime,image/jpeg,image/png,image/webp,.mp4,.mov,.jpg,.jpeg,.png,.webp"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) onUploadFile(file);
          e.target.value = '';
        }}
      />

      {/* Top Product Context + Optical Tool Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-base font-semibold text-[#1C1F23] truncate">
            {shopifyProductMeta ? shopifyProductMeta.title : media.title}
          </h1>
          <div className="flex flex-wrap items-center gap-2 text-xs text-[#5C6168] mt-0.5 font-mono tabular-nums">
            {shopifyProductMeta && (
              <>
                <span>SKU {shopifyProductMeta.sku}</span>
                <span aria-hidden="true">·</span>
                <span>${shopifyProductMeta.priceUsd.toFixed(2)}</span>
                <span aria-hidden="true">·</span>
              </>
            )}
            <span>{media.width}×{media.height}</span>
            <span aria-hidden="true">·</span>
            <span>{media.fps}fps</span>
            <span aria-hidden="true">·</span>
            <span>{media.durationSec.toFixed(1)}s</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setPickFocusMode((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              pickFocusMode
                ? 'bg-[#008060] border-[#008060] text-white'
                : 'bg-white border-[#D2D5D9] text-[#1C1F23] hover:bg-[#F4F5F7]'
            }`}
          >
            <Crosshair className="w-3.5 h-3.5" />
            <span>{pickFocusMode ? '点击画面选焦平面' : '点选对焦'}</span>
          </button>

          <button
            type="button"
            onClick={() => setShowDepthMap((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              showDepthMap
                ? 'bg-[#1C1F23] border-[#1C1F23] text-white'
                : 'bg-white border-[#D2D5D9] text-[#1C1F23] hover:bg-[#F4F5F7]'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>{showDepthMap ? '返回光学画面' : '深度视图'}</span>
          </button>

          <button
            type="button"
            onClick={handleTriggerNeuralDepth}
            disabled={!mediaLoaded || isNeuralDepthBusy}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-white border border-[#D2D5D9] text-[#1C1F23] hover:bg-[#F4F5F7] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Cpu className="w-3.5 h-3.5 text-[#008060]" />
            <span>
              {isNeuralDepthBusy
                ? `深度解算 ${neuralDepthStatus?.progress ?? 0}%`
                : 'WebGPU 像素深度'}
            </span>
          </button>

          <button
            type="button"
            onClick={handleCaptureForAI}
            disabled={analyzingDepth || !mediaLoaded}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-white border border-[#D2D5D9] text-[#1C1F23] hover:bg-[#F4F5F7] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5 text-[#008060]" />
            <span>{analyzingDepth ? '识别中…' : 'AI 语义锁焦'}</span>
          </button>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-[#1C1F23] text-white hover:bg-[#30353C] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>导入图片 / 视频</span>
          </button>
        </div>
      </div>

      {/* Calibrated Dark Optical Monitor + Playback Bar Unified Frame */}
      <div className="bg-[#0B0D11] rounded-xl overflow-hidden border border-[#242936]">
        <div
          ref={containerRef}
          onClick={handleViewportClick}
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragOver(true);
          }}
          onDragLeave={() => setIsDragOver(false)}
          onDrop={handleDrop}
          className={`relative w-full aspect-video bg-[#07090C] overflow-hidden select-none ${
            isDragOver
              ? 'ring-2 ring-inset ring-amber-400'
              : pickFocusMode
              ? 'cursor-crosshair'
              : ''
          }`}
        >
          <canvas
            ref={canvasRef}
            className="w-full h-full object-contain block bg-[#07090C]"
          />

          {!mediaLoaded && !mediaError && (
            <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#0B0D11]/90 text-slate-400 gap-2">
              <div className="w-6 h-6 border-2 border-amber-500/30 border-t-amber-500 rounded-full animate-spin" />
              <span className="text-xs">正在初始化本机 WebGL2 光学着色器…</span>
            </div>
          )}

          {mediaError && (
            <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#0B0D11]/95 p-6 text-center gap-3">
              <p className="text-sm text-rose-400">{mediaError}</p>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="px-4 py-2 text-xs font-medium bg-[#181C26] border border-[#2D3344] text-white rounded-lg hover:bg-[#222836] cursor-pointer"
              >
                重新选择视频文件
              </button>
            </div>
          )}

          {isDragOver && (
            <div className="absolute inset-0 z-30 bg-[#0B0D11]/85 backdrop-blur-sm flex flex-col items-center justify-center gap-2 pointer-events-none">
              <Upload className="w-8 h-8 text-amber-400" />
              <p className="text-sm font-medium text-white">松开即可导入该商品实拍视频（本机处理，不上传第三方）</p>
              <p className="text-xs text-slate-400">支持 .mp4 / .mov · 单文件 ≤ 200MB · 时长 ≤ 60 秒</p>
            </div>
          )}

          {(pickFocusMode || showDepthMap) && primaryRegion && (
            <div
              className="absolute pointer-events-none -translate-x-1/2 -translate-y-1/2 z-10"
              style={{
                left: `${primaryRegion.cx * 100}%`,
                top: `${primaryRegion.cy * 100}%`,
              }}
            >
              <div className="w-14 h-14 border border-amber-400/90 rounded-lg relative shadow-[0_0_20px_rgba(245,158,11,0.25)]">
                <div className="absolute -top-6 left-1/2 -translate-x-1/2 whitespace-nowrap text-[11px] font-mono tabular-nums text-amber-300 bg-[#0B0D11]/85 px-1.5 py-0.5 rounded">
                  锁焦 {params.focusDistance.toFixed(2)}m
                </div>
              </div>
            </div>
          )}

          {!showDepthMap && mediaLoaded && (
            <>
              <div className="absolute top-3 left-3 z-10 pointer-events-none bg-black/70 px-2.5 py-1 rounded text-[11px] font-medium text-slate-200">
                手机原片 · Before
              </div>
              <div className="absolute top-3 right-3 z-10 pointer-events-none bg-black/70 px-2.5 py-1 rounded text-[11px] font-medium text-amber-300">
                本机光学重塑 · After
              </div>
            </>
          )}

          {showDepthMap && (
            <div className="absolute bottom-3 left-3 z-20 pointer-events-none bg-black/75 px-3 py-2 rounded-lg border border-white/10 flex flex-wrap items-center gap-3 text-[11px] font-mono tabular-nums text-slate-200">
              <span className="text-amber-300">0.3m 近景商品</span>
              <div className="w-24 h-2 rounded-full bg-gradient-to-r from-[#FA9E24] via-[#29B8A8] to-[#1C2E5C]" />
              <span className="text-slate-400">3.0m+ 远景背景</span>
              <span className="text-emerald-300">
                · 绿线 = 当前焦平面 ({params.focusDistance.toFixed(2)}m)
              </span>
            </div>
          )}

          {!showDepthMap && mediaLoaded && (
            <div
              role="slider"
              tabIndex={0}
              aria-label="原片与光学重塑分屏对比滑杆"
              aria-valuemin={4}
              aria-valuemax={96}
              aria-valuenow={Math.round(splitX * 100)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowLeft') setSplitX((v) => Math.max(0.04, v - 0.04));
                if (e.key === 'ArrowRight') setSplitX((v) => Math.min(0.96, v + 0.04));
              }}
              onPointerDown={(e) => {
                e.stopPropagation();
                setDraggingSplit(true);
                updateSplitFromClientX(e.clientX);
              }}
              className="absolute top-0 bottom-0 z-20 w-8 -ml-4 cursor-ew-resize flex items-center justify-center group focus-visible:outline-none"
              style={{ left: `${splitX * 100}%` }}
            >
              <div className="w-[1.5px] h-full bg-white/85 shadow-[0_0_8px_rgba(0,0,0,0.8)]" />
              <div className="absolute w-8 h-8 rounded-full bg-[#0B0D11]/90 border border-amber-400 text-amber-300 flex items-center justify-center shadow-lg group-hover:scale-105 group-focus-visible:ring-2 group-focus-visible:ring-amber-400 transition-transform">
                <MoveHorizontal className="w-4 h-4" />
              </div>
            </div>
          )}
        </div>

        {/* Integrated Monitor Transport & 3-Second Preview Range */}
        <div className="px-4 py-3 bg-[#11141B] border-t border-[#1F2430] flex flex-col gap-2.5 text-slate-200">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={handleTogglePlay}
              aria-label={isPlaying ? '暂停播放' : '开始播放'}
              className="w-8 h-8 rounded-lg bg-[#1D2230] hover:bg-[#272E40] text-white flex items-center justify-center transition-colors shrink-0 cursor-pointer"
            >
              {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
            </button>

            {media.kind === 'upload' && (
              <button
                type="button"
                onClick={handleToggleMute}
                aria-label={isMuted ? '开启声音' : '静音'}
                className="w-8 h-8 rounded-lg bg-[#1D2230] hover:bg-[#272E40] text-slate-300 flex items-center justify-center transition-colors shrink-0 cursor-pointer"
              >
                {isMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
              </button>
            )}

            <div className="flex-1 flex items-center relative h-6">
              <div
                className="absolute h-2 rounded-full bg-amber-500/25 border border-amber-500/60 pointer-events-none"
                style={{
                  left: `${(previewStartSec / Math.max(1, media.durationSec)) * 100}%`,
                  width: `${(Math.min(3, media.durationSec) / Math.max(1, media.durationSec)) * 100}%`,
                }}
              />
              <input
                type="range"
                min={0}
                max={Math.max(1, media.durationSec)}
                step={0.1}
                value={Math.min(currentTime, media.durationSec)}
                onChange={(e) => handleTimelineSeek(Number(e.target.value))}
                aria-label="播放时间轴"
                className="monitor-slider relative z-10"
              />
            </div>

            <span className="text-xs font-mono tabular-nums text-slate-300 shrink-0">
              {currentTime.toFixed(1)}s / {media.durationSec.toFixed(1)}s
            </span>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#1D2230] text-xs">
            <div className="flex items-center gap-2 text-slate-400 min-w-0">
              <Eye className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              {isNeuralDepthBusy && neuralDepthStatus ? (
                <span className="text-amber-300 font-medium truncate">
                  {neuralDepthStatus.message}
                </span>
              ) : (
                <>
                  <span className="text-slate-100 font-medium truncate">
                    {depthProfile.subjectName}
                  </span>
                  <span aria-hidden="true" className="text-slate-600">·</span>
                  <span className="truncate hidden sm:inline">
                    {neuralDepthMap
                      ? `Depth-Anything-V2 像素深度 (${neuralDepthMap.device.toUpperCase()} · ${neuralDepthMap.inferenceMs}ms)`
                      : depthProfile.lightingNote}
                  </span>
                </>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <span className="text-slate-400 whitespace-nowrap">3 秒预览起点</span>
              <input
                type="range"
                min={0}
                max={maxPreviewStart}
                step={0.5}
                value={Math.min(previewStartSec, maxPreviewStart)}
                disabled={maxPreviewStart <= 0}
                onChange={(e) => onPreviewStartChange(Number(e.target.value))}
                aria-label="3秒预览起始时间"
                className="w-24 accent-amber-500 cursor-pointer"
              />
              <span className="font-mono tabular-nums text-amber-300 whitespace-nowrap">
                {previewStartSec.toFixed(1)}s – {previewEndSec.toFixed(1)}s
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
