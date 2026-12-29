import { DepthProfile, MediaSource, OpticalParams } from '../types/studio';
import { DepthPopOpticalEngine } from './opticalEngine';

export interface ExportRenderOptions {
  media: MediaSource;
  params: OpticalParams;
  depthProfile: DepthProfile;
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

function pickSupportedMimeType(): { mimeType: string; extension: string } {
  const candidates = [
    { mimeType: 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', extension: 'mp4' },
    { mimeType: 'video/mp4', extension: 'mp4' },
    { mimeType: 'video/webm;codecs=vp9,opus', extension: 'webm' },
    { mimeType: 'video/webm;codecs=vp8,opus', extension: 'webm' },
    { mimeType: 'video/webm', extension: 'webm' },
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

export async function renderOpticalVideo(options: ExportRenderOptions): Promise<ExportRenderResult> {
  const { media, params, depthProfile, startSec, durationSec, watermarked, onProgress, signal } = options;

  if (typeof MediaRecorder === 'undefined') {
    throw new Error('当前浏览器不支持视频编码导出，请使用最新版 Chrome / Edge / Safari。');
  }

  const glCanvas = document.createElement('canvas');
  const outCanvas = document.createElement('canvas');
  const outCtx = outCanvas.getContext('2d');
  if (!outCtx) {
    throw new Error('无法初始化 2D 合成画布。');
  }

  const engine = new DepthPopOpticalEngine(glCanvas);
  const { mimeType, extension } = pickSupportedMimeType();

  const targetFps = Math.min(30, Math.max(24, media.fps || 30));
  const clampedDuration = Math.max(1, Math.min(durationSec, 60));

  let sourceElement: HTMLImageElement | HTMLVideoElement;
  let audioContext: AudioContext | null = null;
  let videoEl: HTMLVideoElement | null = null;

  try {
    if (media.kind === 'upload') {
      videoEl = document.createElement('video');
      videoEl.src = media.url;
      videoEl.crossOrigin = 'anonymous';
      videoEl.playsInline = true;
      videoEl.muted = false;
      videoEl.preload = 'auto';

      await new Promise<void>((resolve, reject) => {
        if (!videoEl) return reject(new Error('视频初始化失败'));
        videoEl.onloadeddata = () => resolve();
        videoEl.onerror = () => reject(new Error('无法解码该视频文件，请确认格式为 H.264 MP4 或 MOV。'));
      });

      const scale = Math.min(1, 1920 / videoEl.videoWidth, 1080 / videoEl.videoHeight);
      outCanvas.width = Math.max(2, Math.round((videoEl.videoWidth * scale) / 2) * 2);
      outCanvas.height = Math.max(2, Math.round((videoEl.videoHeight * scale) / 2) * 2);
      sourceElement = videoEl;

      // Seek to start offset
      videoEl.currentTime = Math.min(startSec, Math.max(0, videoEl.duration - 0.5));
      await new Promise<void>((resolve) => {
        if (!videoEl) return resolve();
        videoEl.onseeked = () => resolve();
      });
    } else {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.src = media.url;
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error('无法加载示例素材。'));
      });
      const scale = Math.min(1, 1280 / img.naturalWidth, 720 / img.naturalHeight);
      outCanvas.width = Math.max(2, Math.round((img.naturalWidth * scale) / 2) * 2);
      outCanvas.height = Math.max(2, Math.round((img.naturalHeight * scale) / 2) * 2);
      sourceElement = img;
    }

    const canvasStream = outCanvas.captureStream(targetFps);
    const combinedTracks: MediaStreamTrack[] = [...canvasStream.getVideoTracks()];

    // Preserve original audio track when rendering an uploaded video
    if (videoEl) {
      try {
        audioContext = new AudioContext();
        const mediaSource = audioContext.createMediaElementSource(videoEl);
        const dest = audioContext.createMediaStreamDestination();
        mediaSource.connect(dest);
        // Keep silent in speakers during render while routing audio cleanly into recorder
        const silentGain = audioContext.createGain();
        silentGain.gain.value = 0;
        mediaSource.connect(silentGain);
        silentGain.connect(audioContext.destination);

        dest.stream.getAudioTracks().forEach((track) => combinedTracks.push(track));
      } catch {
        // Video may have no audio track; proceed cleanly with video-only track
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

    recorder.start(250);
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
            ? {
                x: Math.sin((elapsedMs / 1000) * 1.15) * 0.011,
                y: Math.cos((elapsedMs / 1000) * 0.85) * 0.007,
              }
            : { x: 0, y: 0 };

        engine.render({
          source: sourceElement,
          params,
          depthProfile,
          splitX: 0, // Full remodeled frame
          showDepthMap: false,
          motionOffset,
        });

        outCtx.clearRect(0, 0, outCanvas.width, outCanvas.height);
        outCtx.drawImage(glCanvas, 0, 0, outCanvas.width, outCanvas.height);

        if (watermarked) {
          drawWatermark(outCtx, outCanvas.width, outCanvas.height);
        }

        onProgress(Math.min(99, Math.round(progressRatio * 100)), etaSec);

        const videoEnded = videoEl ? videoEl.ended || videoEl.currentTime >= startSec + clampedDuration : false;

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
    onProgress(100, 0);

    const url = URL.createObjectURL(blob);
    return {
      blob,
      url,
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
  frameSec?: number;
}): Promise<ExportImageResult> {
  const { media, params, depthProfile, frameSec = 0 } = options;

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

      const targetTime = Math.min(Math.max(0, frameSec), Math.max(0, videoEl.duration - 0.1));
      if (targetTime > 0) {
        videoEl.currentTime = targetTime;
        await new Promise<void>((resolve) => {
          if (!videoEl) return resolve();
          videoEl.onseeked = () => resolve();
        });
      }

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

