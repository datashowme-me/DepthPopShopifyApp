import { DepthProfile, NeuralDepthMap } from '../types/studio';

export interface DepthProgressUpdate {
  stage: 'loading_model' | 'inferring' | 'ready' | 'error';
  progress: number; // 0..100
  message: string;
  device?: 'webgpu' | 'wasm';
}

type DepthPipelineFn = (
  input: unknown
) => Promise<{
  depth: {
    data: Uint8Array | Uint8ClampedArray | Float32Array;
    width: number;
    height: number;
    channels?: number;
  };
}>;

interface LoadedEngine {
  run: DepthPipelineFn;
  rawImageFromCanvas: (canvas: HTMLCanvasElement) => unknown;
  device: 'webgpu' | 'wasm';
}

const MODEL_ID = 'onnx-community/depth-anything-v2-small';
const MAX_CACHE_ENTRIES = 16;

let enginePromise: Promise<LoadedEngine> | null = null;
const depthCache = new Map<string, NeuralDepthMap>();

async function detectWebGPUSupport(): Promise<{ supported: boolean; hasF16: boolean }> {
  if (typeof navigator === 'undefined' || !('gpu' in navigator)) {
    return { supported: false, hasF16: false };
  }
  try {
    const gpu = (
      navigator as Navigator & {
        gpu?: { requestAdapter: () => Promise<{ features?: { has: (f: string) => boolean } } | null> };
      }
    ).gpu;
    const adapter = await gpu?.requestAdapter();
    if (!adapter) return { supported: false, hasF16: false };
    const hasF16 = Boolean(adapter.features?.has('shader-f16'));
    return { supported: true, hasF16 };
  } catch {
    return { supported: false, hasF16: false };
  }
}

async function getOrLoadDepthEngine(
  onProgress?: (update: DepthProgressUpdate) => void
): Promise<LoadedEngine> {
  if (enginePromise) return enginePromise;

  enginePromise = (async () => {
    onProgress?.({
      stage: 'loading_model',
      progress: 4,
      message: '正在初始化本地 Depth-Anything-V2 深度引擎…',
    });

    const transformers = await import('@huggingface/transformers');
    transformers.env.allowLocalModels = false;
    transformers.env.useBrowserCache = true;

    const { supported: hasWebGPU, hasF16 } = await detectWebGPUSupport();

    const progressCallback = (info: {
      status?: string;
      progress?: number;
      file?: string;
    }) => {
      if (info.status === 'progress' && typeof info.progress === 'number') {
        const pct = Math.min(95, Math.max(5, Math.round(info.progress)));
        onProgress?.({
          stage: 'loading_model',
          progress: pct,
          message: `首次加载 Depth-Anything-V2 模型 (${pct}%)，缓存后秒开…`,
          device: hasWebGPU ? 'webgpu' : 'wasm',
        });
      }
    };

    const attempts: { device: 'webgpu' | 'wasm'; dtype: 'fp16' | 'q8' | 'fp32' }[] = [];
    if (hasWebGPU) {
      if (hasF16) attempts.push({ device: 'webgpu', dtype: 'fp16' });
      attempts.push({ device: 'webgpu', dtype: 'q8' });
      attempts.push({ device: 'webgpu', dtype: 'fp32' });
    }
    attempts.push({ device: 'wasm', dtype: 'q8' });

    let lastError: unknown = null;
    for (const attempt of attempts) {
      try {
        const pipe = await (transformers.pipeline as unknown as (
          task: string,
          model: string,
          opts: Record<string, unknown>
        ) => Promise<DepthPipelineFn>)('depth-estimation', MODEL_ID, {
          device: attempt.device,
          dtype: attempt.dtype,
          progress_callback: progressCallback,
        });

        return {
          run: pipe,
          rawImageFromCanvas: (canvas: HTMLCanvasElement) =>
            transformers.RawImage.fromCanvas(canvas),
          device: attempt.device,
        };
      } catch (err) {
        lastError = err;
      }
    }

    enginePromise = null;
    throw lastError instanceof Error
      ? lastError
      : new Error('本地 Depth-Anything-V2 模型加载失败。');
  })();

  try {
    return await enginePromise;
  } catch (err) {
    enginePromise = null;
    throw err;
  }
}

export function depthNormToMeters(depthNorm: number): number {
  const clamped = Math.max(0, Math.min(1, depthNorm));
  return Number((0.3 + (1 - clamped) * 2.7).toFixed(2));
}

export function metersToDepthNorm(meters: number): number {
  const clamped = Math.max(0.3, Math.min(3.0, meters));
  return 1 - (clamped - 0.3) / 2.7;
}

export function sampleNeuralDepthAt(map: NeuralDepthMap, nx: number, ny: number): number {
  const cx = Math.max(0, Math.min(map.width - 1, Math.round(nx * (map.width - 1))));
  const cy = Math.max(0, Math.min(map.height - 1, Math.round(ny * (map.height - 1))));

  let sum = 0;
  let count = 0;
  for (let dy = -2; dy <= 2; dy++) {
    const py = cy + dy;
    if (py < 0 || py >= map.height) continue;
    for (let dx = -2; dx <= 2; dx++) {
      const px = cx + dx;
      if (px < 0 || px >= map.width) continue;
      sum += map.normalizedDepth[py * map.width + px];
      count++;
    }
  }
  return count > 0 ? sum / count : 0.85;
}

export function getCachedNeuralDepth(cacheKey: string): NeuralDepthMap | null {
  return depthCache.get(cacheKey) || null;
}

/**
 * Runs Depth-Anything-V2-Small locally in the merchant's browser (WebGPU/WASM)
 * to produce a pixel-accurate continuous depth texture and auto-detected foreground focus plane.
 */
export async function estimateNeuralDepthMap(input: {
  source: HTMLImageElement | HTMLVideoElement | HTMLCanvasElement;
  cacheKey?: string;
  forceRefresh?: boolean;
  onProgress?: (update: DepthProgressUpdate) => void;
}): Promise<{ depthMap: NeuralDepthMap; suggestedProfile: Partial<DepthProfile> }> {
  const { source, cacheKey, forceRefresh, onProgress } = input;

  if (cacheKey && !forceRefresh) {
    const cached = depthCache.get(cacheKey);
    if (cached) {
      onProgress?.({
        stage: 'ready',
        progress: 100,
        message: `Depth-Anything-V2 像素级深度已就绪 (${cached.inferenceMs}ms · ${cached.device.toUpperCase()})`,
        device: cached.device,
      });
      return {
        depthMap: cached,
        suggestedProfile: {
          focusDistanceMeters: depthNormToMeters(cached.autoFocusDepthNorm),
          backgroundDepthMeters: depthNormToMeters(cached.backgroundDepthNorm),
        },
      };
    }
  }

  const engine = await getOrLoadDepthEngine(onProgress);

  onProgress?.({
    stage: 'inferring',
    progress: 96,
    message: `正在用本地 ${engine.device.toUpperCase()} 逐像素解算商品 3D 深度图…`,
    device: engine.device,
  });

  const srcW =
    source instanceof HTMLVideoElement
      ? source.videoWidth
      : source instanceof HTMLImageElement
      ? source.naturalWidth
      : source.width;
  const srcH =
    source instanceof HTMLVideoElement
      ? source.videoHeight
      : source instanceof HTMLImageElement
      ? source.naturalHeight
      : source.height;

  if (!srcW || !srcH) {
    throw new Error('当前画面尚未加载完成，无法估算深度。');
  }

  const maxSide = 518;
  const scale = Math.min(1, maxSide / Math.max(srcW, srcH));
  const inW = Math.max(32, Math.round((srcW * scale) / 2) * 2);
  const inH = Math.max(32, Math.round((srcH * scale) / 2) * 2);

  const inputCanvas = document.createElement('canvas');
  inputCanvas.width = inW;
  inputCanvas.height = inH;
  const inCtx = inputCanvas.getContext('2d');
  if (!inCtx) {
    throw new Error('无法创建深度推理输入画布。');
  }
  inCtx.drawImage(source, 0, 0, inW, inH);

  const t0 = performance.now();
  const rawImg = engine.rawImageFromCanvas(inputCanvas);
  const output = await engine.run(rawImg);
  const inferenceMs = Math.max(1, Math.round(performance.now() - t0));

  const depthRaw = output.depth;
  const w = depthRaw.width;
  const h = depthRaw.height;
  const channels = depthRaw.channels || Math.max(1, Math.round(depthRaw.data.length / (w * h)));
  const totalPixels = w * h;

  // Build histogram / sample values to find robust 2nd..98th percentile contrast stretch
  const rawValues = new Float32Array(totalPixels);
  const sampleStep = Math.max(1, Math.floor(totalPixels / 4096));
  const sampled: number[] = [];

  for (let i = 0; i < totalPixels; i++) {
    const val = depthRaw.data[i * channels];
    rawValues[i] = val;
    if (i % sampleStep === 0) sampled.push(val);
  }

  sampled.sort((a, b) => a - b);
  const pLow = sampled[Math.floor(sampled.length * 0.02)] ?? 0;
  const pHigh = sampled[Math.floor(sampled.length * 0.98)] ?? 255;
  const range = Math.max(1e-5, pHigh - pLow);

  const normalizedDepth = new Float32Array(totalPixels);
  const depthCanvas = document.createElement('canvas');
  depthCanvas.width = w;
  depthCanvas.height = h;
  const dCtx = depthCanvas.getContext('2d');
  if (!dCtx) {
    throw new Error('无法创建深度纹理画布。');
  }

  const imgData = dCtx.createImageData(w, h);
  const pixels = imgData.data;

  // Center-weighted foreground detection (ignore outer 8% border artifacts)
  const centerDepths: number[] = [];
  const bgDepths: number[] = [];

  for (let y = 0; y < h; y++) {
    const ny = y / h;
    for (let x = 0; x < w; x++) {
      const nx = x / w;
      const idx = y * w + x;
      const norm = Math.max(0, Math.min(1, (rawValues[idx] - pLow) / range));
      normalizedDepth[idx] = norm;

      const byte = Math.round(norm * 255);
      const p4 = idx * 4;
      pixels[p4] = byte;
      pixels[p4 + 1] = byte;
      pixels[p4 + 2] = byte;
      pixels[p4 + 3] = 255;

      if (x % 2 === 0 && y % 2 === 0) {
        if (nx > 0.14 && nx < 0.86 && ny > 0.12 && ny < 0.88) {
          centerDepths.push(norm);
        } else {
          bgDepths.push(norm);
        }
      }
    }
  }

  dCtx.putImageData(imgData, 0, 0);

  centerDepths.sort((a, b) => a - b);
  bgDepths.sort((a, b) => a - b);

  // Focus plane locks onto the prominent foreground product (85th percentile of center region)
  const autoFocusDepthNorm = Math.max(
    0.55,
    Math.min(0.96, centerDepths[Math.floor(centerDepths.length * 0.85)] ?? 0.84)
  );
  const backgroundDepthNorm = Math.max(
    0.05,
    Math.min(0.45, bgDepths[Math.floor(bgDepths.length * 0.35)] ?? 0.22)
  );

  // Compute foreground bounding centroid for legacy region metadata
  const fgThresh = Math.max(0.45, autoFocusDepthNorm - 0.18);
  let sumX = 0;
  let sumY = 0;
  let sumW = 0;
  let minX = 1;
  let maxX = 0;
  let minY = 1;
  let maxY = 0;

  for (let y = 0; y < h; y += 2) {
    const ny = y / h;
    for (let x = 0; x < w; x += 2) {
      const nx = x / w;
      const d = normalizedDepth[y * w + x];
      if (d >= fgThresh) {
        sumX += nx * d;
        sumY += ny * d;
        sumW += d;
        if (nx < minX) minX = nx;
        if (nx > maxX) maxX = nx;
        if (ny < minY) minY = ny;
        if (ny > maxY) maxY = ny;
      }
    }
  }

  const cx = sumW > 0 ? Math.max(0.15, Math.min(0.85, sumX / sumW)) : 0.5;
  const cy = sumW > 0 ? Math.max(0.15, Math.min(0.85, sumY / sumW)) : 0.5;
  const rx = sumW > 0 ? Math.max(0.08, Math.min(0.42, (maxX - minX) * 0.52)) : 0.22;
  const ry = sumW > 0 ? Math.max(0.1, Math.min(0.45, (maxY - minY) * 0.52)) : 0.28;

  const depthMap: NeuralDepthMap = {
    canvas: depthCanvas,
    normalizedDepth,
    width: w,
    height: h,
    autoFocusDepthNorm,
    backgroundDepthNorm,
    device: engine.device,
    inferenceMs,
    modelId: MODEL_ID,
  };

  if (cacheKey) {
    if (depthCache.size >= MAX_CACHE_ENTRIES) {
      const firstKey = depthCache.keys().next().value;
      if (firstKey) depthCache.delete(firstKey);
    }
    depthCache.set(cacheKey, depthMap);
  }

  const focusMeters = depthNormToMeters(autoFocusDepthNorm);
  const bgMeters = depthNormToMeters(backgroundDepthNorm);

  onProgress?.({
    stage: 'ready',
    progress: 100,
    message: `Depth-Anything-V2 像素级深度已就绪 (${inferenceMs}ms · ${engine.device.toUpperCase()})`,
    device: engine.device,
  });

  return {
    depthMap,
    suggestedProfile: {
      focusDistanceMeters: focusMeters,
      backgroundDepthMeters: Math.max(focusMeters + 0.6, bgMeters),
      lightingNote: `Depth-Anything-V2 (${engine.device.toUpperCase()}, ${inferenceMs}ms) 已生成逐像素 3D 深度图，焦平面锁定 ${focusMeters.toFixed(2)}m。`,
      regions: [
        {
          label: 'Depth-Anything-V2 像素前景',
          cx,
          cy,
          rx,
          ry,
          angle: 0,
          depthMeters: focusMeters,
        },
      ],
    },
  };
}
