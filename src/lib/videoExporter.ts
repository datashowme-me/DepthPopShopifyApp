import { ArrayBufferTarget, Muxer } from 'mp4-muxer';
import { DepthProfile, MediaSource, OpticalParams } from '../types/studio';
import { DepthPopOpticalEngine } from './opticalEngine';

export interface ExportRenderOptions {
  media: MediaSource;
  params: OpticalParams;
  depthProfile: DepthProfile;
  depthMapCanvas?: HTMLCanvasElement | null;
  startSec: number;
  durationSec: number;
  watermarked: boolean;
  onProgress: (percent: number, etaSec: number) => void;
  signal?: AbortSignal;
}

export interface ExportRenderResult {
  blob: Blob;
  url: string;
  mimeType: string;
  extension: string;
  width: number;
  height: number;
  durationSec: number;
}

function pickFallbackMediaRecorderMimeType(): { mimeType: string; extension: string } {
  const candidates = [
    { mimeType: 'video/webm;codecs=vp9,opus', extension: 'webm' },
    { mimeType: 'video/webm;codecs=vp8,opus', extension: 'webm' },
    { mimeType: 'video/webm', extension: 'webm' },
    { mimeType: 'video/mp4', extension: 'mp4' },
  ];
  for (const c of candidates) {
    if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(c.mimeType)) {
      return c;
    }
  }
  return { mimeType: 'video/webm', extension: 'webm' };
}

function drawWatermark(ctx: CanvasRenderingContext2D, w: number, h: number) {
  const pad = Math.round(Math.min(w, h) * 0.032);
  const fontSize = Math.max(14, Math.round(h * 0.024));
  ctx.save();
  ctx.font = `600 ${fontSize}px "Outfit", "Noto Sans SC", sans-serif`;
  const text = 'DepthPop Studio · 预览版';
  const metrics = ctx.measureText(text);
  const boxW = metrics.width + 24;
  const boxH = fontSize + 14;
  const x = w - boxW - pad;
  const y = h - boxH - pad;

  ctx.fillStyle = 'rgba(11, 13, 17, 0.72)';
  ctx.beginPath();
  ctx.roundRect(x, y, boxW, boxH, 6);
  ctx.fill();

  ctx.strokeStyle = 'rgba(245, 158, 11, 0.45)';
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.fillStyle = 'rgba(248, 250, 252, 0.92)';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x + 12, y + boxH / 2 + 1);
  ctx.restore();
}

async function pickSupportedAvcConfig(
  width: number,
  height: number,
  framerate: number
): Promise<VideoEncoderConfig | null> {
  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') {
    return null;
  }

  const codecs = [
    'avc1.640028', // High Profile Level 4.0 (up to 1080p30)
    'avc1.4d0028', // Main Profile Level 4.0
    'avc1.420028', // Baseline Level 4.0
    'avc1.42E01F', // Constrained Baseline Level 3.1
  ];

  const bitrate = Math.min(8_000_000, Math.max(2_500_000, Math.round(width * height * 4.5)));

  for (const codec of codecs) {
    const config: VideoEncoderConfig = {
      codec,
      width,
      height,
      bitrate,
      framerate,
      avc: { format: 'avc' },
    };
    try {
      const support = await VideoEncoder.isConfigSupported(config);
      if (support.supported) {
        return config;
      }
    } catch {
      // Try next profile
    }
  }
  return null;
}

function seekVideoTo(videoEl: HTMLVideoElement, targetSec: number): Promise<void> {
  return new Promise<void>((resolve) => {
    const clamped = Math.max(0, Math.min(targetSec, Math.max(0, (videoEl.duration || 0) - 0.02)));
    if (Math.abs(videoEl.currentTime - clamped) < 0.004) {
      resolve();
      return;
    }
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      videoEl.removeEventListener('seeked', done);
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(done, 180);
    videoEl.addEventListener('seeked', done, { once: true });
    videoEl.currentTime = clamped;
  });
}

async function encodeWithWebCodecsMp4(input: {
  sourceElement: HTMLImageElement | HTMLVideoElement;
  videoEl: HTMLVideoElement | null;
  mediaKind: MediaSource['kind'];
  engine: DepthPopOpticalEngine;
  glCanvas: HTMLCanvasElement;
  outCanvas: HTMLCanvasElement;
  outCtx: CanvasRenderingContext2D;
  params: OpticalParams;
  depthProfile: DepthProfile;
  depthMapCanvas?: HTMLCanvasElement | null;
  startSec: number;
  durationSec: number;
  targetFps: number;
  watermarked: boolean;
  encoderConfig: VideoEncoderConfig;
  onProgress: (percent: number, etaSec: number) => void;
  signal?: AbortSignal;
}): Promise<Blob> {
  const {
    sourceElement,
    videoEl,
    mediaKind,
    engine,
    glCanvas,
    outCanvas,
    outCtx,
    params,
    depthProfile,
    depthMapCanvas,
    startSec,
    durationSec,
    targetFps,
    watermarked,
    encoderConfig,
    onProgress,
    signal,
  } = input;

  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    video: {
      codec: 'avc',
      width: outCanvas.width,
      height: outCanvas.height,
      frameRate: targetFps,
    },
    fastStart: 'in-memory',
    firstTimestampBehavior: 'offset',
  });

  let encodeError: Error | null = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      muxer.addVideoChunk(chunk, meta);
    },
    error: (err) => {
      encodeError = err instanceof Error ? err : new Error('H.264 硬件编码器发生错误。');
    },
  });

  encoder.configure(encoderConfig);

  const totalFrames = Math.max(targetFps, Math.round(durationSec * targetFps));
  const frameDurationUs = Math.round(1_000_000 / targetFps);
  const keyFrameInterval = targetFps * 2;
  const startedAt = performance.now();

  try {
    for (let frameIdx = 0; frameIdx < totalFrames; frameIdx++) {
      if (signal?.aborted) {
        throw new Error('渲染任务已取消。');
      }
      if (encodeError) {
        throw encodeError;
      }

      const elapsedSec = frameIdx / targetFps;
      if (videoEl) {
        await seekVideoTo(videoEl, startSec + elapsedSec);
      }

      const motionOffset =
        mediaKind === 'sample'
          ? depthMapCanvas
            ? {
                x: Math.sin(elapsedSec * 0.95) * 0.015,
                y: Math.cos(elapsedSec * 0.7) * 0.0085,
              }
            : {
                x: Math.sin(elapsedSec * 1.15) * 0.011,
                y: Math.cos(elapsedSec * 0.85) * 0.007,
              }
          : { x: 0, y: 0 };

      engine.render({
        source: sourceElement,
        params,
        depthProfile,
        depthMapCanvas,
        splitX: 0,
        showDepthMap: false,
        motionOffset,
      });

      outCtx.clearRect(0, 0, outCanvas.width, outCanvas.height);
      outCtx.drawImage(glCanvas, 0, 0, outCanvas.width, outCanvas.height);

      if (watermarked) {
        drawWatermark(outCtx, outCanvas.width, outCanvas.height);
      }

      const timestampUs = Math.round((frameIdx * 1_000_000) / targetFps);
      const frame = new VideoFrame(outCanvas, {
        timestamp: timestampUs,
        duration: frameDurationUs,
      });

      encoder.encode(frame, { keyFrame: frameIdx % keyFrameInterval === 0 });
      frame.close();

      while (encoder.encodeQueueSize > 8) {
        await new Promise((r) => setTimeout(r, 6));
      }

      if (frameIdx % 4 === 0 || frameIdx === totalFrames - 1) {
        const progressRatio = (frameIdx + 1) / totalFrames;
        const wallElapsedSec = (performance.now() - startedAt) / 1000;
        const estRemainingSec =
          progressRatio > 0.05
            ? Math.max(0, Math.ceil((wallElapsedSec / progressRatio) * (1 - progressRatio)))
            : Math.ceil(durationSec * 0.25);
        onProgress(Math.min(98, Math.round(progressRatio * 98)), estRemainingSec);
        await new Promise((r) => setTimeout(r, 0));
      }
    }

    await encoder.flush();
    if (encodeError) {
      throw encodeError;
    }
    muxer.finalize();

    const buffer = target.buffer;
    if (!buffer || buffer.byteLength < 1024) {
      throw new Error('MP4 封装输出为空，请重试。');
    }

    return new Blob([buffer], { type: 'video/mp4' });
  } finally {
    try {
      if (encoder.state !== 'closed') encoder.close();
    } catch {
      // Ignore cleanup error
    }
  }
}

export async function renderOpticalVideo(options: ExportRenderOptions): Promise<ExportRenderResult> {
  const {
    media,
    params,
    depthProfile,
    depthMapCanvas,
    startSec,
    durationSec,
    watermarked,
    onProgress,
    signal,
  } = options;

  const glCanvas = document.createElement('canvas');
  const outCanvas = document.createElement('canvas');
  const outCtx = outCanvas.getContext('2d');
  if (!outCtx) {
    throw new Error('无法初始化 2D 合成画布。');
  }

  const engine = new DepthPopOpticalEngine(glCanvas);
  const targetFps = Math.min(30, Math.max(24, media.fps || 30));

  let sourceElement: HTMLImageElement | HTMLVideoElement;
  let audioContext: AudioContext | null = null;
  let videoEl: HTMLVideoElement | null = null;
  let clampedDuration = Math.max(1, Math.min(durationSec, 60));

  try {
    if (media.kind === 'upload') {
      videoEl = document.createElement('video');
      videoEl.src = media.url;
      videoEl.crossOrigin = 'anonymous';
      videoEl.playsInline = true;
      videoEl.muted = true;
      videoEl.preload = 'auto';

      await new Promise<void>((resolve, reject) => {
        if (!videoEl) return reject(new Error('视频初始化失败'));
        videoEl.onloadeddata = () => resolve();
        videoEl.onerror = () => reject(new Error('无法解码该视频文件，请确认格式为 H.264 MP4 或 MOV。'));
      });

      const availableSec = Math.max(1, (videoEl.duration || durationSec) - startSec);
      clampedDuration = Math.max(1, Math.min(durationSec, availableSec, 60));

      const scale = Math.min(1, 1920 / videoEl.videoWidth, 1080 / videoEl.videoHeight);
      outCanvas.width = Math.max(320, Math.round((videoEl.videoWidth * scale) / 2) * 2);
      outCanvas.height = Math.max(240, Math.round((videoEl.videoHeight * scale) / 2) * 2);
      sourceElement = videoEl;

      await seekVideoTo(videoEl, startSec);
    } else {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.src = media.url;
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error('无法加载当前商品图片。'));
      });
      const scale = Math.min(1, 1280 / img.naturalWidth, 720 / img.naturalHeight);
      outCanvas.width = Math.max(320, Math.round((img.naturalWidth * scale) / 2) * 2);
      outCanvas.height = Math.max(240, Math.round((img.naturalHeight * scale) / 2) * 2);
      sourceElement = img;
    }

    // Match WebGL render buffer size to exact output resolution
    glCanvas.width = outCanvas.width;
    glCanvas.height = outCanvas.height;

    // Primary Path: WebCodecs H.264 + mp4-muxer (fastStart non-fragmented MP4 with exact mvhd duration for Shopify)
    const avcConfig = await pickSupportedAvcConfig(outCanvas.width, outCanvas.height, targetFps);
    if (avcConfig) {
      const mp4Blob = await encodeWithWebCodecsMp4({
        sourceElement,
        videoEl,
        mediaKind: media.kind,
        engine,
        glCanvas,
        outCanvas,
        outCtx,
        params,
        depthProfile,
        depthMapCanvas,
        startSec,
        durationSec: clampedDuration,
        targetFps,
        watermarked,
        encoderConfig: avcConfig,
        onProgress,
        signal,
      });

      onProgress(100, 0);
      return {
        blob: mp4Blob,
        url: URL.createObjectURL(mp4Blob),
        mimeType: 'video/mp4',
        extension: 'mp4',
        width: outCanvas.width,
        height: outCanvas.height,
        durationSec: clampedDuration,
      };
    }

    // Fallback Path: MediaRecorder without timeslice so container header includes final duration
    if (typeof MediaRecorder === 'undefined') {
      throw new Error('当前浏览器不支持视频编码导出，请使用最新版 Chrome / Edge / Safari。');
    }

    const { mimeType, extension } = pickFallbackMediaRecorderMimeType();

    // Paint initial frame before starting MediaRecorder capture stream
    engine.render({
      source: sourceElement,
      params,
      depthProfile,
      depthMapCanvas,
      splitX: 0,
      showDepthMap: false,
      motionOffset: { x: 0, y: 0 },
    });
    outCtx.clearRect(0, 0, outCanvas.width, outCanvas.height);
    outCtx.drawImage(glCanvas, 0, 0, outCanvas.width, outCanvas.height);

    const canvasStream = outCanvas.captureStream(targetFps);
    const combinedTracks: MediaStreamTrack[] = [...canvasStream.getVideoTracks()];

    if (videoEl) {
      videoEl.muted = false;
      try {
        audioContext = new AudioContext();
        const mediaSource = audioContext.createMediaElementSource(videoEl);
        const dest = audioContext.createMediaStreamDestination();
        mediaSource.connect(dest);
        const silentGain = audioContext.createGain();
        silentGain.gain.value = 0;
        mediaSource.connect(silentGain);
        silentGain.connect(audioContext.destination);

        dest.stream.getAudioTracks().forEach((track) => combinedTracks.push(track));
      } catch {
        // Proceed cleanly with video-only track
      }
    }

    const combinedStream = new MediaStream(combinedTracks);
    const recorder = new MediaRecorder(combinedStream, {
      mimeType,
      videoBitsPerSecond: 6_500_000,
    });

    const chunks: BlobPart[] = [];
    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) chunks.push(ev.data);
    };

    const recorderStopped = new Promise<Blob>((resolve, reject) => {
      recorder.onstop = () => resolve(new Blob(chunks, { type: mimeType }));
      recorder.onerror = () => reject(new Error('视频编码过程中发生错误。'));
    });

    const startWallTime = performance.now();
    const totalMs = clampedDuration * 1000;

    // No timeslice argument so final container includes duration metadata
    recorder.start();
    if (videoEl) {
      await videoEl.play();
    }

    await new Promise<void>((resolve, reject) => {
      let rafId = 0;

      const step = () => {
        if (signal?.aborted) {
          cancelAnimationFrame(rafId);
          if (videoEl) videoEl.pause();
          if (recorder.state !== 'inactive') recorder.stop();
          reject(new Error('渲染任务已取消。'));
          return;
        }

        const elapsedMs = performance.now() - startWallTime;
        const progressRatio = Math.min(1, elapsedMs / totalMs);
        const etaSec = Math.max(0, Math.ceil((totalMs - elapsedMs) / 1000));

        const motionOffset =
          media.kind === 'sample'
            ? depthMapCanvas
              ? {
                  x: Math.sin((elapsedMs / 1000) * 0.95) * 0.015,
                  y: Math.cos((elapsedMs / 1000) * 0.7) * 0.0085,
                }
              : {
                  x: Math.sin((elapsedMs / 1000) * 1.15) * 0.011,
                  y: Math.cos((elapsedMs / 1000) * 0.85) * 0.007,
                }
            : { x: 0, y: 0 };

        engine.render({
          source: sourceElement,
          params,
          depthProfile,
          depthMapCanvas,
          splitX: 0,
          showDepthMap: false,
          motionOffset,
        });

        outCtx.clearRect(0, 0, outCanvas.width, outCanvas.height);
        outCtx.drawImage(glCanvas, 0, 0, outCanvas.width, outCanvas.height);

        if (watermarked) {
          drawWatermark(outCtx, outCanvas.width, outCanvas.height);
        }

        onProgress(Math.min(99, Math.round(progressRatio * 100)), etaSec);

        const videoEnded = videoEl
          ? videoEl.ended || videoEl.currentTime >= startSec + clampedDuration
          : false;

        if (elapsedMs >= totalMs || videoEnded) {
          cancelAnimationFrame(rafId);
          if (videoEl) videoEl.pause();
          if (recorder.state !== 'inactive') recorder.stop();
          resolve();
          return;
        }

        rafId = requestAnimationFrame(step);
      };

      rafId = requestAnimationFrame(step);
    });

    const blob = await recorderStopped;
    if (blob.size < 1024) {
      throw new Error('视频编码结果为空，请重试或升级至最新版 Chrome / Safari。');
    }

    onProgress(100, 0);
    return {
      blob,
      url: URL.createObjectURL(blob),
      mimeType,
      extension,
      width: outCanvas.width,
      height: outCanvas.height,
      durationSec: clampedDuration,
    };
  } finally {
    engine.dispose();
    if (videoEl) {
      videoEl.pause();
      videoEl.src = '';
    }
    if (audioContext) {
      await audioContext.close().catch(() => undefined);
    }
  }
}

export interface ExportImageResult {
  blob: Blob;
  url: string;
  mimeType: 'image/png';
  extension: 'png';
  width: number;
  height: number;
}

export async function renderOpticalImage(options: {
  media: MediaSource;
  params: OpticalParams;
  depthProfile: DepthProfile;
  depthMapCanvas?: HTMLCanvasElement | null;
  frameSec?: number;
}): Promise<ExportImageResult> {
  const { media, params, depthProfile, depthMapCanvas, frameSec = 0 } = options;

  const glCanvas = document.createElement('canvas');
  const outCanvas = document.createElement('canvas');
  const outCtx = outCanvas.getContext('2d');
  if (!outCtx) {
    throw new Error('无法初始化静态图合成画布。');
  }

  const engine = new DepthPopOpticalEngine(glCanvas);
  let videoEl: HTMLVideoElement | null = null;

  try {
    let sourceElement: HTMLImageElement | HTMLVideoElement;

    if (media.kind === 'upload') {
      videoEl = document.createElement('video');
      videoEl.src = media.url;
      videoEl.crossOrigin = 'anonymous';
      videoEl.playsInline = true;
      videoEl.muted = true;
      videoEl.preload = 'auto';

      await new Promise<void>((resolve, reject) => {
        if (!videoEl) return reject(new Error('视频初始化失败'));
        videoEl.onloadeddata = () => resolve();
        videoEl.onerror = () => reject(new Error('无法解码当前视频帧。'));
      });

      await seekVideoTo(videoEl, frameSec);

      const scale = Math.min(1, 2048 / videoEl.videoWidth, 2048 / videoEl.videoHeight);
      outCanvas.width = Math.max(2, Math.round((videoEl.videoWidth * scale) / 2) * 2);
      outCanvas.height = Math.max(2, Math.round((videoEl.videoHeight * scale) / 2) * 2);
      sourceElement = videoEl;
    } else {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.src = media.url;
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error('无法加载当前商品图片，请重新导入。'));
      });

      const scale = Math.min(1, 2048 / img.naturalWidth, 2048 / img.naturalHeight);
      outCanvas.width = Math.max(2, Math.round((img.naturalWidth * scale) / 2) * 2);
      outCanvas.height = Math.max(2, Math.round((img.naturalHeight * scale) / 2) * 2);
      sourceElement = img;
    }

    glCanvas.width = outCanvas.width;
    glCanvas.height = outCanvas.height;

    engine.render({
      source: sourceElement,
      params,
      depthProfile,
      depthMapCanvas,
      splitX: 0,
      showDepthMap: false,
      motionOffset: { x: 0, y: 0 },
    });

    outCtx.drawImage(glCanvas, 0, 0, outCanvas.width, outCanvas.height);

    const blob = await new Promise<Blob>((resolve, reject) => {
      outCanvas.toBlob(
        (result) => {
          if (result) resolve(result);
          else reject(new Error('生成高清 PNG 图片失败。'));
        },
        'image/png'
      );
    });

    return {
      blob,
      url: URL.createObjectURL(blob),
      mimeType: 'image/png',
      extension: 'png',
      width: outCanvas.width,
      height: outCanvas.height,
    };
  } finally {
    engine.dispose();
    if (videoEl) {
      videoEl.pause();
      videoEl.src = '';
    }
  }
}
