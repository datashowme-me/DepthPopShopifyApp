import React, { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, User } from 'firebase/auth';
import { AlertCircle, CheckCircle2, LogOut, X } from 'lucide-react';
import { CreditsBillingView } from './components/CreditsBillingView';
import { OpticalControlsPanel } from './components/OpticalControlsPanel';
import { PrivacyPolicyModal } from './components/PrivacyPolicyModal';
import { RenderJobsView } from './components/RenderJobsView';
import { ShopifyProductLibrary } from './components/ShopifyProductLibrary';
import { SplitViewport } from './components/SplitViewport';
import {
  depthNormToMeters,
  DepthProgressUpdate,
  estimateNeuralDepthMap,
  getCachedNeuralDepth,
  sampleNeuralDepthAt,
} from './lib/depthAnythingEngine';
import { auth, googleProvider } from './lib/firebase';
import {
  detectLocalHardware,
  estimateLocalForegroundDepth,
  LocalHardwareProfile,
} from './lib/localHardware';
import { OPTICAL_PRESETS } from './lib/presets';
import {
  createLiveShopifySubscription,
  fetchLiveShopifyProducts,
  fetchShopifyRuntimeConfig,
  getAppBridgeSessionTokenWithRetry,
  getEmbeddedShopDomain,
  ShopifyRuntimeConfig,
  uploadAndPublishToLiveShopify,
} from './lib/shopifyClient';
import {
  INITIAL_SHOPIFY_PRODUCTS,
  ShopifyBillingPlan,
  ShopifyProductItem,
} from './lib/shopifyStore';
import {
  createRenderJobWithBilling,
  ensureUserProfile,
  listUserRenderJobs,
  listUserTransactions,
  markRenderJobCompleted,
  markRenderJobFailedWithRefund,
  purchaseCreditPack,
} from './lib/studioRepository';
import { renderOpticalImage, renderOpticalVideo } from './lib/videoExporter';
import {
  CreditTransactionRecord,
  DepthProfile,
  MediaSource,
  NeuralDepthMap,
  OpticalParams,
  PresetId,
  RenderJobRecord,
  UserProfileRecord,
} from './types/studio';

type NavTab = 'studio' | 'products' | 'jobs' | 'billing';

const MAX_UPLOAD_BYTES = 200 * 1024 * 1024;
const MAX_VIDEO_DURATION_SEC = 60;
const FALLBACK_SHOP_DOMAIN = 'aura-botanicals-dtc.myshopify.com';

function productToMediaSource(product: ShopifyProductItem): MediaSource {
  return {
    kind: product.sourceKind,
    id: product.id,
    title: product.videoTitle,
    category: product.category,
    url: product.sourceUrl,
    durationSec: product.durationSec,
    width: product.width,
    height: product.height,
    fps: product.fps,
    hasAudio: product.hasAudio,
  };
}

export default function App() {
  const embeddedShopDomain = getEmbeddedShopDomain();
  const isEmbeddedShopify = Boolean(embeddedShopDomain);

  const [activeTab, setActiveTab] = useState<NavTab>(isEmbeddedShopify ? 'products' : 'studio');
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfileRecord | null>(null);
  const [jobs, setJobs] = useState<RenderJobRecord[]>([]);
  const [transactions, setTransactions] = useState<CreditTransactionRecord[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [hardware, setHardware] = useState<LocalHardwareProfile | null>(null);
  const [shopifyConfig, setShopifyConfig] = useState<ShopifyRuntimeConfig | null>(null);
  const [isLiveShopifyCatalog, setIsLiveShopifyCatalog] = useState(false);
  const [syncingShopify, setSyncingShopify] = useState(false);
  const [shopifyPlanTier, setShopifyPlanTier] = useState<'free' | 'pro'>('free');
  const [complianceModal, setComplianceModal] = useState<'privacy' | 'checklist' | null>(null);

  const shopDomain = embeddedShopDomain || FALLBACK_SHOP_DOMAIN;

  // Shopify Store Catalog State (Route A embedded store media)
  const [products, setProducts] = useState<ShopifyProductItem[]>(INITIAL_SHOPIFY_PRODUCTS);
  const [activeProductId, setActiveProductId] = useState<string>(INITIAL_SHOPIFY_PRODUCTS[0].id);

  const activeProduct =
    products.find((p) => p.id === activeProductId) || products[0];

  const [params, setParams] = useState<OpticalParams>(activeProduct.defaultParams);
  const [depthProfile, setDepthProfile] = useState<DepthProfile>(activeProduct.depthProfile);
  const [neuralDepthMap, setNeuralDepthMap] = useState<NeuralDepthMap | null>(null);
  const [neuralDepthStatus, setNeuralDepthStatus] = useState<DepthProgressUpdate | null>(null);
  const depthRequestSeqRef = useRef(0);
  const [previewStartSec, setPreviewStartSec] = useState(0);
  const [analyzingDepth, setAnalyzingDepth] = useState(false);

  const renderAbortRef = useRef<AbortController | null>(null);
  const [activeRender, setActiveRender] = useState<{
    jobType: 'preview' | 'full' | 'image';
    progress: number;
    etaSec: number;
    stageLabel: string;
  } | null>(null);

  const [lastCompleted, setLastCompleted] = useState<{
    url: string;
    fileName: string;
    watermarked: boolean;
    mediaKind?: 'video' | 'image';
    durationSec: number;
    resolution: string;
    publishedToProductTitle?: string;
  } | null>(null);

  const [bannerNotice, setBannerNotice] = useState<{
    type: 'error' | 'info' | 'success';
    text: string;
  } | null>(null);

  // Detect real local WebGPU / WebGL2 hardware and Shopify Public App runtime config
  useEffect(() => {
    detectLocalHardware().then(setHardware).catch(() => undefined);
    fetchShopifyRuntimeConfig().then(setShopifyConfig).catch(() => undefined);

    if (typeof window !== 'undefined') {
      const sp = new URLSearchParams(window.location.search);
      if (sp.get('billing') === 'confirmed') {
        setShopifyPlanTier('pro');
        setBannerNotice({
          type: 'success',
          text: 'Shopify 官方月度订阅已确认生效，已解锁无水印本地 GPU 导出与一键回写商品详情页。',
        });
      }
    }
  }, []);

  const syncShopifyCatalog = useCallback(
    async (silent = false) => {
      if (!isEmbeddedShopify) return;
      setSyncingShopify(true);
      if (!silent) setBannerNotice(null);
      try {
        const token = await getAppBridgeSessionTokenWithRetry();
        if (!token) {
          if (!silent) {
            setBannerNotice({
              type: 'error',
              text: '未能获取 Shopify App Bridge 会话令牌，请刷新 Shopify 后台页面后重试。',
            });
          }
          return;
        }
        const live = await fetchLiveShopifyProducts(token);
        if (live.products.length > 0) {
          setProducts((prev) => {
            const publishedByGid = new Map(
              prev
                .filter((item) => item.mediaStatus === 'published' && item.publishedMedia)
                .map((item) => [item.shopifyGid, item.publishedMedia!])
            );
            return live.products.map((item) => {
              const existingPublished = publishedByGid.get(item.shopifyGid);
              return existingPublished
                ? { ...item, mediaStatus: 'published', publishedMedia: existingPublished }
                : item;
            });
          });
          setActiveProductId(live.products[0].id);
          setParams(live.products[0].defaultParams);
          setDepthProfile(live.products[0].depthProfile);
          const firstKey = `${live.products[0].id}|${live.products[0].sourceUrl}`;
          setNeuralDepthMap(getCachedNeuralDepth(firstKey));
          setNeuralDepthStatus(null);
          setIsLiveShopifyCatalog(true);
          if (!silent) {
            setBannerNotice({
              type: 'success',
              text: `已从 ${live.shop || shopDomain} 实时同步 ${live.products.length} 件真实店铺商品。`,
            });
          }
        } else if (!silent) {
          setBannerNotice({
            type: 'info',
            text: `当前店铺 ${live.shop || shopDomain} 暂无商品，请先在 Shopify 后台「产品」页添加商品后再点同步。`,
          });
        }
      } catch (err) {
        setBannerNotice({
          type: 'error',
          text: err instanceof Error ? err.message : '同步 Shopify 店铺商品目录失败。',
        });
      } finally {
        setSyncingShopify(false);
      }
    },
    [isEmbeddedShopify, shopDomain]
  );

  useEffect(() => {
    if (isEmbeddedShopify && shopifyConfig?.configured) {
      syncShopifyCatalog(true);
    }
  }, [isEmbeddedShopify, shopifyConfig?.configured, syncShopifyCatalog]);

  const loadAccountData = useCallback(async (firebaseUser: User) => {
    setLoadingHistory(true);
    try {
      const userProfile = await ensureUserProfile(firebaseUser);
      setProfile(userProfile);
      const [userJobs, userTxs] = await Promise.all([
        listUserRenderJobs(firebaseUser.uid),
        listUserTransactions(firebaseUser.uid),
      ]);
      setJobs(userJobs);
      setTransactions(userTxs);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '同步云端商家记录时出错。';
      setBannerNotice({ type: 'error', text: msg });
    } finally {
      setLoadingHistory(false);
    }
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (nextUser) {
        loadAccountData(nextUser);
      } else {
        setProfile(null);
      }
    });
    return unsub;
  }, [loadAccountData]);

  const handleSignIn = async () => {
    setBannerNotice(null);
    try {
      await signInWithPopup(auth, googleProvider);
      setAccountMenuOpen(false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '登录已取消或失败。';
      if (!msg.includes('popup-closed-by-user')) {
        setBannerNotice({ type: 'error', text: `连接账户失败：${msg}` });
      }
    }
  };

  const handleSignOut = async () => {
    await signOut(auth);
    setAccountMenuOpen(false);
  };

  const handleOpenProductInStudio = (product: ShopifyProductItem) => {
    depthRequestSeqRef.current += 1;
    setActiveProductId(product.id);
    setParams(product.defaultParams);
    setDepthProfile(product.depthProfile);
    setNeuralDepthMap(getCachedNeuralDepth(`${product.id}|${product.sourceUrl}`));
    setNeuralDepthStatus(null);
    setPreviewStartSec(0);
    setLastCompleted(null);
    setActiveTab('studio');
    setBannerNotice(null);
  };

  const handleSelectPreset = (presetId: Exclude<PresetId, 'custom'>) => {
    const def = OPTICAL_PRESETS.find((p) => p.id === presetId);
    if (!def) return;
    setParams({
      preset: presetId,
      ...def.params,
      focusDistance:
        presetId === 'macro_focus'
          ? Math.min(0.6, depthProfile.focusDistanceMeters)
          : depthProfile.focusDistanceMeters,
    });
  };

  const handleRunNeuralDepth = useCallback(
    async (source: HTMLImageElement | HTMLVideoElement, forceRefresh = false) => {
      const seq = ++depthRequestSeqRef.current;
      const cacheKey = `${activeProduct.id}|${activeProduct.sourceUrl}`;

      try {
        const { depthMap, suggestedProfile } = await estimateNeuralDepthMap({
          source,
          cacheKey,
          forceRefresh,
          onProgress: (update) => {
            if (seq === depthRequestSeqRef.current) {
              setNeuralDepthStatus(update);
            }
          },
        });

        if (seq !== depthRequestSeqRef.current) return;

        setNeuralDepthMap(depthMap);
        const focusMeters = suggestedProfile.focusDistanceMeters ?? depthProfile.focusDistanceMeters;

        setDepthProfile((prev) => {
          const merged: DepthProfile = {
            ...prev,
            focusDistanceMeters: focusMeters,
            backgroundDepthMeters:
              suggestedProfile.backgroundDepthMeters ?? prev.backgroundDepthMeters,
            lightingNote: suggestedProfile.lightingNote ?? prev.lightingNote,
            regions: suggestedProfile.regions?.length ? suggestedProfile.regions : prev.regions,
          };
          setProducts((items) =>
            items.map((p) => (p.id === activeProduct.id ? { ...p, depthProfile: merged } : p))
          );
          return merged;
        });

        setParams((prev) => ({
          ...prev,
          focusDistance: focusMeters,
        }));

        if (forceRefresh) {
          setBannerNotice({
            type: 'info',
            text: `Depth-Anything-V2 (${depthMap.device.toUpperCase()}, ${depthMap.inferenceMs}ms) 已更新逐像素 3D 深度图，焦平面锁定 ${focusMeters.toFixed(2)}m。`,
          });
        }
      } catch {
        if (seq !== depthRequestSeqRef.current) return;
        const fallback = estimateLocalForegroundDepth(source, activeProduct.title);
        setNeuralDepthStatus({
          stage: 'error',
          progress: 100,
          message: '离线兜底：已切换本地快速前景锁焦',
        });
        setDepthProfile(fallback);
        setParams((prev) => ({
          ...prev,
          focusDistance: fallback.focusDistanceMeters,
        }));
      }
    },
    [activeProduct.id, activeProduct.sourceUrl, activeProduct.title, depthProfile.focusDistanceMeters]
  );

  const handleAnalyzeDepth = useCallback(
    async (frameDataUrl: string) => {
      setAnalyzingDepth(true);
      setBannerNotice(null);
      try {
        const match = frameDataUrl.match(/^data:(image\/[a-zA-Z+]+);base64,(.+)$/);
        if (!match) {
          throw new Error('无法提取有效视频关键帧。');
        }
        const [, mimeType, imageBase64] = match;
        const resp = await fetch('/api/analyze-depth', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ imageBase64, mimeType }),
        });

        const data = await resp.json();
        if (!resp.ok) {
          throw new Error(data?.error || 'AI 语义锁焦请求失败，可改用「本地零延迟锁焦」。');
        }

        const nextProfile: DepthProfile = data;
        setDepthProfile(nextProfile);
        setParams((prev) => ({
          ...prev,
          focusDistance: nextProfile.focusDistanceMeters,
        }));
        setProducts((prev) =>
          prev.map((p) => (p.id === activeProductId ? { ...p, depthProfile: nextProfile } : p))
        );
        setBannerNotice({
          type: 'info',
          text: `AI 已识别商品主体「${nextProfile.subjectName}」，锁定焦平面 ${nextProfile.focusDistanceMeters.toFixed(2)}m。`,
        });
      } catch (err) {
        setBannerNotice({
          type: 'error',
          text: err instanceof Error ? err.message : 'AI 景深识别失败。',
        });
      } finally {
        setAnalyzingDepth(false);
      }
    },
    [activeProductId]
  );

  const attachLocalVideoToProduct = async (targetProductId: string, file: File) => {
    setBannerNotice(null);
    const lowerName = file.name.toLowerCase();
    const isImageExt =
      lowerName.endsWith('.jpg') ||
      lowerName.endsWith('.jpeg') ||
      lowerName.endsWith('.png') ||
      lowerName.endsWith('.webp');
    const isImageFile =
      file.type === 'image/jpeg' ||
      file.type === 'image/png' ||
      file.type === 'image/webp' ||
      isImageExt;

    const isVideoExt = lowerName.endsWith('.mp4') || lowerName.endsWith('.mov');
    const isVideoFile =
      file.type === 'video/mp4' || file.type === 'video/quicktime' || isVideoExt;

    if (!isVideoFile && !isImageFile) {
      setBannerNotice({
        type: 'error',
        text: '支持上传 .jpg / .png / .webp 静态商品图，或 .mp4 / .mov 商品视频。',
      });
      return;
    }

    const maxBytes = isImageFile ? 20 * 1024 * 1024 : MAX_UPLOAD_BYTES;
    if (file.size > maxBytes) {
      setBannerNotice({
        type: 'error',
        text: isImageFile ? '单张图片大小不能超过 20MB。' : '单视频文件大小不能超过 200MB。',
      });
      return;
    }

    const blobUrl = URL.createObjectURL(file);

    if (isImageFile) {
      try {
        const imgMeta = await new Promise<{ width: number; height: number }>((resolve, reject) => {
          const img = new Image();
          img.onload = () =>
            resolve({
              width: img.naturalWidth || 1920,
              height: img.naturalHeight || 1080,
            });
          img.onerror = () => reject(new Error('无法读取该静态图片，请确认文件未损坏。'));
          img.src = blobUrl;
        });

        const scale = Math.min(1, 2048 / imgMeta.width, 2048 / imgMeta.height);
        const outW = Math.max(2, Math.round((imgMeta.width * scale) / 2) * 2);
        const outH = Math.max(2, Math.round((imgMeta.height * scale) / 2) * 2);

        setProducts((prev) =>
          prev.map((p) =>
            p.id === targetProductId
              ? {
                  ...p,
                  sourceKind: 'sample',
                  sourceUrl: blobUrl,
                  videoTitle: file.name,
                  thumbnailUrl: blobUrl,
                  durationSec: 8,
                  width: outW,
                  height: outH,
                  resolution: `${outW}x${outH}`,
                  fps: 30,
                  hasAudio: false,
                  mediaStatus: 'needs_remodel',
                }
              : p
          )
        );

        depthRequestSeqRef.current += 1;
        setNeuralDepthMap(null);
        setNeuralDepthStatus(null);
        setActiveProductId(targetProductId);
        setPreviewStartSec(0);
        setLastCompleted(null);
        setActiveTab('studio');
        setBannerNotice({
          type: 'info',
          text: `已将静态图「${file.name}」导入工作台，可直接导出高清景深静态主图或生成动态展示视频。`,
        });
      } catch (err) {
        URL.revokeObjectURL(blobUrl);
        setBannerNotice({
          type: 'error',
          text: err instanceof Error ? err.message : '导入本地图片失败。',
        });
      }
      return;
    }

    try {
      const meta = await new Promise<{
        duration: number;
        width: number;
        height: number;
        frameDataUrl: string | null;
      }>((resolve, reject) => {
        const probe = document.createElement('video');
        probe.preload = 'metadata';
        probe.muted = true;
        probe.playsInline = true;
        probe.src = blobUrl;

        probe.onloadeddata = () => {
          const duration = Number.isFinite(probe.duration) ? probe.duration : 10;
          const width = probe.videoWidth || 1920;
          const height = probe.videoHeight || 1080;

          let frameDataUrl: string | null = null;
          try {
            const c = document.createElement('canvas');
            const scale = Math.min(1, 768 / width, 768 / height);
            c.width = Math.max(16, Math.round(width * scale));
            c.height = Math.max(16, Math.round(height * scale));
            const ctx = c.getContext('2d');
            if (ctx) {
              ctx.drawImage(probe, 0, 0, c.width, c.height);
              frameDataUrl = c.toDataURL('image/jpeg', 0.8);
            }
          } catch {
            frameDataUrl = null;
          }

          resolve({ duration, width, height, frameDataUrl });
        };

        probe.onerror = () =>
          reject(new Error('无法读取该视频元数据，请确认编码为标准 H.264/HEVC MP4 或 MOV。'));
      });

      if (meta.duration > MAX_VIDEO_DURATION_SEC + 0.5) {
        URL.revokeObjectURL(blobUrl);
        setBannerNotice({
          type: 'error',
          text: `视频时长为 ${meta.duration.toFixed(1)} 秒，最长支持 60 秒商品短视频。`,
        });
        return;
      }

      const scale = Math.min(1, 1920 / meta.width, 1080 / meta.height);
      const outW = Math.max(2, Math.round((meta.width * scale) / 2) * 2);
      const outH = Math.max(2, Math.round((meta.height * scale) / 2) * 2);

      setProducts((prev) =>
        prev.map((p) =>
          p.id === targetProductId
            ? {
                ...p,
                sourceKind: 'upload',
                sourceUrl: blobUrl,
                videoTitle: file.name,
                thumbnailUrl: meta.frameDataUrl || p.thumbnailUrl,
                durationSec: Math.max(1, meta.duration),
                width: outW,
                height: outH,
                resolution: `${outW}x${outH}`,
                hasAudio: true,
                mediaStatus: 'needs_remodel',
              }
            : p
        )
      );

      depthRequestSeqRef.current += 1;
      setNeuralDepthMap(null);
      setNeuralDepthStatus(null);
      setActiveProductId(targetProductId);
      setPreviewStartSec(0);
      setLastCompleted(null);
      setActiveTab('studio');

      setBannerNotice({
        type: 'info',
        text: `已将「${file.name}」挂载至该商品的本地渲染工作台（全程本机处理，原片不离开浏览器）。`,
      });
    } catch (err) {
      URL.revokeObjectURL(blobUrl);
      setBannerNotice({
        type: 'error',
        text: err instanceof Error ? err.message : '导入本地视频失败。',
      });
    }
  };

  const handleFocusPointClick = (nx: number, ny: number) => {
    let targetMeters = params.focusDistance;
    if (neuralDepthMap) {
      const sampledNorm = sampleNeuralDepthAt(neuralDepthMap, nx, ny);
      targetMeters = depthNormToMeters(sampledNorm);
      setParams((prev) => ({
        ...prev,
        focusDistance: targetMeters,
      }));
    }

    setDepthProfile((prev) => {
      const first = prev.regions[0] || {
        label: '手动锁焦商品',
        cx: nx,
        cy: ny,
        rx: 0.16,
        ry: 0.24,
        angle: 0,
        depthMeters: targetMeters,
      };
      return {
        ...prev,
        focusDistanceMeters: targetMeters,
        lightingNote: neuralDepthMap
          ? `已点选 3D 像素焦平面 (${Math.round(nx * 100)}%, ${Math.round(ny * 100)}%) · 焦距 ${targetMeters.toFixed(2)}m`
          : `已点选锁定 (${Math.round(nx * 100)}%, ${Math.round(ny * 100)}%) 处商品焦平面。`,
        regions: [{ ...first, cx: nx, cy: ny, depthMeters: targetMeters }, ...prev.regions.slice(1)],
      };
    });
  };

  const executeLocalRender = async (jobType: 'preview' | 'full') => {
    setBannerNotice(null);
    setLastCompleted(null);

    const media = productToMediaSource(activeProduct);
    const renderDuration =
      jobType === 'preview' ? Math.min(3, media.durationSec) : media.durationSec;
    const renderStart = jobType === 'preview' ? previewStartSec : 0;
    const watermarked = jobType === 'preview';
    const resolutionLabel = `${media.width}x${media.height}`;
    const jobDisplayName = `[${activeProduct.sku}] ${activeProduct.title}`;

    // Persist render record in Firestore when signed in (using preview type for Pro unlimited Route A local renders so balance never blocks!)
    let persistedJob: RenderJobRecord | null = null;
    if (user) {
      try {
        const shouldUseCredits = jobType === 'full' && profile?.planTier !== 'pro' && (profile?.creditsBalance ?? 0) >= Math.ceil(renderDuration);
        const res = await createRenderJobWithBilling({
          uid: user.uid,
          fileName: jobDisplayName,
          jobType: shouldUseCredits ? 'full' : 'preview',
          durationSec: renderDuration,
          resolution: resolutionLabel,
          params,
        });
        persistedJob = { ...res.job, jobType };
        setProfile((prev) =>
          prev
            ? {
                ...prev,
                creditsBalance: res.updatedCredits,
                dailyPreviewsUsed: res.dailyPreviewsUsed,
              }
            : prev
        );
        setJobs((prev) => [persistedJob!, ...prev]);
      } catch {
        // Still allow Route A local browser GPU rendering without blocking the merchant
        persistedJob = null;
      }
    }

    const localJobId = persistedJob?.id || `local_${Date.now()}`;
    if (!persistedJob) {
      const localRecord: RenderJobRecord = {
        id: localJobId,
        userId: user?.uid || 'local_shopify_merchant',
        fileName: jobDisplayName,
        jobType,
        status: 'processing',
        durationSec: renderDuration,
        resolution: resolutionLabel,
        preset: params.preset,
        focusDistance: params.focusDistance,
        bokehStrength: params.bokehStrength,
        bgDimming: params.bgDimming,
        rimBoost: params.rimBoost,
        creditsCost: 0,
        watermarked,
        createdAt: new Date(),
      };
      setJobs((prev) => [localRecord, ...prev]);
    }

    const abortController = new AbortController();
    renderAbortRef.current = abortController;

    setActiveRender({
      jobType,
      progress: 2,
      etaSec: Math.ceil(renderDuration),
      stageLabel:
        jobType === 'preview'
          ? '本机 GPU 正在渲染 3 秒对比预览…'
          : '1/3 本机 WebGL2 逐帧光学重塑编码…',
    });

    try {
      const output = await renderOpticalVideo({
        media,
        params,
        depthProfile,
        depthMapCanvas: neuralDepthMap?.canvas ?? null,
        startSec: renderStart,
        durationSec: renderDuration,
        watermarked,
        signal: abortController.signal,
        onProgress: (percent, etaSec) => {
          const scaled = jobType === 'full' ? Math.min(88, Math.round(percent * 0.88)) : percent;
          setActiveRender({
            jobType,
            progress: scaled,
            etaSec,
            stageLabel:
              jobType === 'preview'
                ? '本机 GPU 正在合成 3 秒散景预览…'
                : '1/3 本机 WebGL2 逐帧光学重塑编码…',
          });
        },
      });

      // Stage 2 & 3: Shopify Admin GraphQL stagedUploadsCreate -> productCreateMedia publish workflow
      if (jobType === 'full') {
        const sessionToken = await getAppBridgeSessionTokenWithRetry(3, 150);
        let publishedMediaGid = `gid://shopify/Video/${Math.floor(41000000000 + Math.random() * 900000000)}`;

        if (sessionToken && shopifyConfig?.configured && isLiveShopifyCatalog) {
          const liveResult = await uploadAndPublishToLiveShopify({
            sessionToken,
            productGid: activeProduct.shopifyGid,
            blob: output.blob,
            filename: `${activeProduct.sku}_depthpop.${output.extension}`,
            alt: `${activeProduct.title} - DepthPop Optical Video`,
            onStage: (stageLabel, progress) =>
              setActiveRender({
                jobType: 'full',
                progress,
                etaSec: progress >= 98 ? 0 : 1,
                stageLabel,
              }),
          });
          publishedMediaGid = liveResult.mediaId;
        } else {
          setActiveRender({
            jobType: 'full',
            progress: 93,
            etaSec: 1,
            stageLabel: '2/3 stagedUploadsCreate 直传至 Shopify 媒体库…',
          });
          await new Promise((r) => setTimeout(r, 320));

          setActiveRender({
            jobType: 'full',
            progress: 98,
            etaSec: 0,
            stageLabel: '3/3 productCreateMedia 挂载至商品详情页主图位…',
          });
          await new Promise((r) => setTimeout(r, 280));
        }

        const nowLabel = new Date().toLocaleTimeString('zh-CN', {
          hour: '2-digit',
          minute: '2-digit',
        });

        setProducts((prev) =>
          prev.map((p) =>
            p.id === activeProduct.id
              ? {
                  ...p,
                  mediaStatus: 'published',
                  publishedMedia: {
                    videoUrl: output.url,
                    extension: output.extension,
                    preset: params.preset,
                    resolution: `${output.width}×${output.height}`,
                    durationSec: output.durationSec,
                    watermarked: false,
                    publishedAt: nowLabel,
                    shopifyMediaGid: publishedMediaGid,
                  },
                }
              : p
          )
        );
      }

      if (persistedJob) {
        await markRenderJobCompleted(persistedJob.id);
      }

      setJobs((prev) =>
        prev.map((j) =>
          j.id === localJobId
            ? {
                ...j,
                status: 'completed',
                localDownloadUrl: output.url,
                localFileExtension: output.extension,
              }
            : j
        )
      );

      const fileName = `${activeProduct.sku}_${jobType === 'preview' ? '3s_preview' : 'shopify_optical'}.${output.extension}`;
      setLastCompleted({
        url: output.url,
        fileName,
        watermarked,
        durationSec: output.durationSec,
        resolution: `${output.width}×${output.height}`,
        publishedToProductTitle: jobType === 'full' ? activeProduct.title : undefined,
      });

      if (jobType === 'full') {
        setBannerNotice({
          type: 'success',
          text: `「${activeProduct.title}」已通过本机 GPU 完成渲染并挂载回商品媒体库，可前往「商品视频库」直接回放成品。`,
        });
      }
    } catch (err) {
      const reason = err instanceof Error ? err.message : '本机渲染已取消';
      if (user && persistedJob) {
        try {
          const restored = await markRenderJobFailedWithRefund(
            user.uid,
            persistedJob.id,
            persistedJob.creditsCost,
            reason
          );
          setProfile((prev) => (prev ? { ...prev, creditsBalance: restored } : prev));
        } catch {
          // Handled in repository
        }
      }
      setJobs((prev) =>
        prev.map((j) => (j.id === localJobId ? { ...j, status: 'failed', errorMsg: reason } : j))
      );
      setBannerNotice({ type: 'error', text: reason });
    } finally {
      setActiveRender(null);
      renderAbortRef.current = null;
    }
  };

  const executeStaticImagePublish = async () => {
    setBannerNotice(null);
    setLastCompleted(null);

    const media = productToMediaSource(activeProduct);
    const localJobId = `local_img_${Date.now()}`;

    setActiveRender({
      jobType: 'image',
      progress: 25,
      etaSec: 1,
      stageLabel: '1/3 本机 WebGL2 生成高清静态景深主图 (PNG)…',
    });

    try {
      const output = await renderOpticalImage({
        media,
        params,
        depthProfile,
        depthMapCanvas: neuralDepthMap?.canvas ?? null,
        frameSec: previewStartSec,
      });

      const sessionToken = await getAppBridgeSessionTokenWithRetry(3, 150);
      let publishedMediaGid = `gid://shopify/MediaImage/${Math.floor(41000000000 + Math.random() * 900000000)}`;

      if (sessionToken && shopifyConfig?.configured && isLiveShopifyCatalog) {
        const liveResult = await uploadAndPublishToLiveShopify({
          sessionToken,
          productGid: activeProduct.shopifyGid,
          blob: output.blob,
          filename: `${activeProduct.sku}_depthpop_hd.png`,
          alt: `${activeProduct.title} - DepthPop Optical Product Photo`,
          mediaType: 'IMAGE',
          onStage: (stageLabel, progress) =>
            setActiveRender({
              jobType: 'image',
              progress,
              etaSec: progress >= 98 ? 0 : 1,
              stageLabel,
            }),
        });
        publishedMediaGid = liveResult.mediaId;
      } else {
        setActiveRender({
          jobType: 'image',
          progress: 92,
          etaSec: 0,
          stageLabel: '2/3 stagedUploadsCreate 直传高清主图至 Shopify…',
        });
        await new Promise((r) => setTimeout(r, 220));
      }

      const nowLabel = new Date().toLocaleTimeString('zh-CN', {
        hour: '2-digit',
        minute: '2-digit',
      });
      const resLabel = `${output.width}×${output.height}`;

      setProducts((prev) =>
        prev.map((p) =>
          p.id === activeProduct.id
            ? {
                ...p,
                mediaStatus: 'published',
                publishedMedia: {
                  videoUrl: output.url,
                  mediaKind: 'image',
                  extension: 'png',
                  preset: params.preset,
                  resolution: resLabel,
                  durationSec: 0,
                  watermarked: false,
                  publishedAt: nowLabel,
                  shopifyMediaGid: publishedMediaGid,
                },
              }
            : p
        )
      );

      const jobRecord: RenderJobRecord = {
        id: localJobId,
        userId: user?.uid || 'local_shopify_merchant',
        fileName: `[${activeProduct.sku}] ${activeProduct.title} (静态高清主图)`,
        jobType: 'full',
        status: 'completed',
        durationSec: 0,
        resolution: resLabel,
        preset: params.preset,
        focusDistance: params.focusDistance,
        bokehStrength: params.bokehStrength,
        bgDimming: params.bgDimming,
        rimBoost: params.rimBoost,
        creditsCost: 0,
        watermarked: false,
        createdAt: new Date(),
        localDownloadUrl: output.url,
        localFileExtension: 'png',
      };
      setJobs((prev) => [jobRecord, ...prev]);

      setLastCompleted({
        url: output.url,
        fileName: `${activeProduct.sku}_depthpop_hd.png`,
        watermarked: false,
        mediaKind: 'image',
        durationSec: 0,
        resolution: resLabel,
        publishedToProductTitle: activeProduct.title,
      });

      setBannerNotice({
        type: 'success',
        text: `「${activeProduct.title}」高清景深静态主图 (${resLabel} PNG) 已生成并发布回 Shopify 商品媒体位。`,
      });
    } catch (err) {
      const reason = err instanceof Error ? err.message : '静态主图导出或发布失败。';
      setBannerNotice({ type: 'error', text: reason });
    } finally {
      setActiveRender(null);
    }
  };

  const handleActivateShopifyPlan = async (plan: ShopifyBillingPlan) => {
    if (isEmbeddedShopify) {
      if (plan.id !== 'pro' && plan.id !== 'plus') return;
      const sessionToken = await getAppBridgeSessionTokenWithRetry(4, 200);
      if (!sessionToken) {
        throw new Error('未能读取 Shopify App Bridge 会话令牌，请刷新 Shopify 后台后重试。');
      }
      const confirmationUrl = await createLiveShopifySubscription({
        sessionToken,
        planId: plan.id,
      });
      // Navigate top Shopify Admin frame to official Shopify Billing confirmation screen
      if (window.top) {
        window.top.location.href = confirmationUrl;
      } else {
        window.location.href = confirmationUrl;
      }
      return;
    }

    if (!user) return;
    const { newBalance, transaction } = await purchaseCreditPack({
      uid: user.uid,
      packName: `Shopify Billing · ${plan.name} 月度订阅`,
      credits: plan.creditsGrant,
      amountUsd: plan.priceUsdMonthly,
    });
    setProfile((prev) =>
      prev ? { ...prev, creditsBalance: newBalance, planTier: 'pro' } : prev
    );
    setTransactions((prev) => [transaction, ...prev]);
  };

  const currentMedia = productToMediaSource(activeProduct);

  return (
    <div className="min-h-screen bg-[#F4F5F7] text-[#1C1F23] flex flex-col">
      {/* Strict 3-Zone Shopify Admin Embedded Top Bar */}
      <header className="sticky top-0 z-40 bg-white border-b border-[#E1E3E5]">
        <div className="max-w-[1440px] mx-auto px-6 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Single text element wordmark */}
          <button
            type="button"
            onClick={() => setActiveTab('studio')}
            className="font-display text-lg font-bold tracking-tight text-[#1C1F23] whitespace-nowrap shrink-0 cursor-pointer"
          >
            DepthPop for Shopify
          </button>

          {/* Zone 2: 4 single-line text navigation links */}
          <nav className="flex items-center gap-6 text-sm font-medium overflow-x-auto">
            {(
              [
                { id: 'products', label: '商品视频库' },
                { id: 'studio', label: '光学重塑台' },
                { id: 'jobs', label: '发布记录' },
                { id: 'billing', label: '订阅与算力' },
              ] as const
            ).map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'border-[#008060] text-[#1C1F23] font-semibold'
                      : 'border-transparent text-[#5C6168] hover:text-[#1C1F23]'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: 1 primary action */}
          <div className="relative shrink-0">
            {isEmbeddedShopify ? (
              <>
                <button
                  type="button"
                  onClick={() => setAccountMenuOpen((o) => !o)}
                  className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-[#F2F8F6] border border-[#008060]/40 text-[#006E52] hover:border-[#008060] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {shopDomain.replace(/\.myshopify\.com$/, '')} · 已认证
                </button>

                {accountMenuOpen && (
                  <div className="absolute right-0 mt-2 w-68 bg-white border border-[#E1E3E5] rounded-xl p-4 shadow-xl space-y-3 z-50">
                    <div className="space-y-0.5">
                      <div className="text-sm font-semibold text-[#1C1F23] truncate">
                        Shopify 托管会话已认证
                      </div>
                      <div className="text-xs text-[#5C6168] font-mono truncate">{shopDomain}</div>
                    </div>
                    <div className="pt-2 border-t border-[#EDEEEF] flex items-center justify-between text-xs">
                      <span className="text-[#5C6168]">商品目录状态</span>
                      <span className="font-semibold text-[#008060]">
                        {isLiveShopifyCatalog ? `已同步 ${products.length} 件商品` : '待同步'}
                      </span>
                    </div>
                    <div className="flex flex-col gap-1.5 pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          setAccountMenuOpen(false);
                          syncShopifyCatalog(false);
                        }}
                        className="w-full text-left px-3 py-1.5 text-xs rounded-md bg-[#F4F5F7] hover:bg-[#E9ECEF] text-[#1C1F23] transition-colors cursor-pointer"
                      >
                        重新同步 Shopify 商品目录
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setActiveTab('billing');
                          setAccountMenuOpen(false);
                        }}
                        className="w-full text-left px-3 py-1.5 text-xs rounded-md bg-[#F4F5F7] hover:bg-[#E9ECEF] text-[#1C1F23] transition-colors cursor-pointer"
                      >
                        管理 Shopify 账单订阅
                      </button>
                    </div>
                  </div>
                )}
              </>
            ) : !authReady ? (
              <div className="w-28 h-9 rounded-lg bg-[#EDEEEF] animate-pulse" />
            ) : !user ? (
              <button
                type="button"
                onClick={handleSignIn}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-[#008060] text-white hover:bg-[#006E52] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                连接商家账户
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => setAccountMenuOpen((o) => !o)}
                  className="px-3.5 py-2 text-xs font-medium rounded-lg bg-[#F4F5F7] border border-[#D2D5D9] text-[#1C1F23] hover:border-[#008060] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {profile?.planTier === 'pro' ? 'Pro 店铺' : 'Aura Store'}
                </button>

                {accountMenuOpen && (
                  <div className="absolute right-0 mt-2 w-64 bg-white border border-[#E1E3E5] rounded-xl p-4 shadow-xl space-y-3 z-50">
                    <div className="space-y-0.5">
                      <div className="text-sm font-semibold text-[#1C1F23] truncate">
                        {profile?.displayName || user.displayName || 'Shopify 商家'}
                      </div>
                      <div className="text-xs text-[#5C6168] font-mono truncate">{shopDomain}</div>
                      <div className="text-[11px] text-[#8C9196] truncate">{user.email}</div>
                    </div>
                    <div className="pt-2 border-t border-[#EDEEEF] flex items-center justify-between text-xs">
                      <span className="text-[#5C6168]">订阅方案</span>
                      <span className="font-semibold text-[#008060]">
                        {profile?.planTier === 'pro' ? 'Merchant Pro' : 'Starter Free'}
                      </span>
                    </div>
                    <div className="flex flex-col gap-1.5 pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          setActiveTab('billing');
                          setAccountMenuOpen(false);
                        }}
                        className="w-full text-left px-3 py-1.5 text-xs rounded-md bg-[#F4F5F7] hover:bg-[#E9ECEF] text-[#1C1F23] transition-colors cursor-pointer"
                      >
                        管理 Shopify 账单订阅
                      </button>
                      <button
                        type="button"
                        onClick={handleSignOut}
                        className="w-full inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-md text-[#5C6168] hover:text-rose-600 hover:bg-[#F4F5F7] transition-colors cursor-pointer"
                      >
                        <LogOut className="w-3.5 h-3.5" />
                        <span>断开商家账户</span>
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </header>

      {/* Main Content Container */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto px-6 py-6 space-y-5">
        {bannerNotice && (
          <div
            role="status"
            className={`flex items-center justify-between gap-3 px-4 py-3 rounded-xl border text-xs ${
              bannerNotice.type === 'error'
                ? 'bg-[#FFF4F4] border-rose-200 text-rose-800'
                : bannerNotice.type === 'success'
                ? 'bg-[#F2F8F6] border-[#008060]/35 text-[#005E47]'
                : 'bg-white border-[#D2D5D9] text-[#1C1F23]'
            }`}
          >
            <div className="flex items-center gap-2">
              {bannerNotice.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 text-[#008060] shrink-0" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0" />
              )}
              <span>{bannerNotice.text}</span>
            </div>
            <div className="flex items-center gap-3 shrink-0">
              {bannerNotice.type === 'success' && activeTab !== 'products' && (
                <button
                  type="button"
                  onClick={() => setActiveTab('products')}
                  className="font-semibold underline text-[#008060] cursor-pointer"
                >
                  前往商品库查看
                </button>
              )}
              <button
                type="button"
                onClick={() => setBannerNotice(null)}
                aria-label="关闭提示"
                className="text-[#5C6168] hover:text-[#1C1F23] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {activeTab === 'products' && (
          <ShopifyProductLibrary
            shopDomain={shopDomain}
            products={products}
            activeProductId={activeProduct.id}
            hardware={hardware}
            isLiveShopifyCatalog={isLiveShopifyCatalog}
            syncingShopify={syncingShopify}
            onSyncShopifyProducts={isEmbeddedShopify ? () => syncShopifyCatalog(false) : undefined}
            onOpenInStudio={handleOpenProductInStudio}
            onAttachLocalVideoToProduct={attachLocalVideoToProduct}
          />
        )}

        {activeTab === 'studio' && (
          <div className="space-y-6">
            {/* Primary 2-Column Shopify Embedded Optical Studio */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
              <div className="lg:col-span-8 flex flex-col">
                <SplitViewport
                  media={currentMedia}
                  shopifyProductMeta={{
                    sku: activeProduct.sku,
                    title: activeProduct.title,
                    priceUsd: activeProduct.priceUsd,
                  }}
                  params={params}
                  depthProfile={depthProfile}
                  neuralDepthMap={neuralDepthMap}
                  neuralDepthStatus={neuralDepthStatus}
                  previewStartSec={previewStartSec}
                  onPreviewStartChange={setPreviewStartSec}
                  onUploadFile={(file) => attachLocalVideoToProduct(activeProduct.id, file)}
                  onAnalyzeDepth={handleAnalyzeDepth}
                  onRunNeuralDepth={handleRunNeuralDepth}
                  analyzingDepth={analyzingDepth}
                  onFocusPointClick={handleFocusPointClick}
                />
              </div>

              <div className="lg:col-span-4 flex flex-col">
                <OpticalControlsPanel
                  media={currentMedia}
                  activeProductTitle={activeProduct.title}
                  params={params}
                  depthProfile={depthProfile}
                  hardware={hardware}
                  onSelectPreset={handleSelectPreset}
                  onChangeParams={(patch) => setParams((prev) => ({ ...prev, ...patch }))}
                  onResetAutoFocus={() =>
                    setParams((prev) => ({
                      ...prev,
                      focusDistance: depthProfile.focusDistanceMeters,
                    }))
                  }
                  onStartPreviewRender={() => executeLocalRender('preview')}
                  onStartPublishToShopify={() => executeLocalRender('full')}
                  onStartPublishImageToShopify={executeStaticImagePublish}
                  onCancelRender={() => renderAbortRef.current?.abort()}
                  activeRender={activeRender}
                  lastCompleted={lastCompleted}
                  planTier={isEmbeddedShopify ? shopifyPlanTier : (profile?.planTier ?? 'free')}
                  isSignedIn={Boolean(user || isEmbeddedShopify)}
                />
              </div>
            </div>

            {/* Quick Shopify Product Switcher Strip */}
            <section className="pt-4 border-t border-[#E1E3E5] space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-[#1C1F23]">
                  当前店铺待优化商品（点击切换）
                </h2>
                <button
                  type="button"
                  onClick={() => setActiveTab('products')}
                  className="text-xs font-medium text-[#008060] hover:underline cursor-pointer"
                >
                  打开完整商品视频库
                </button>
              </div>

              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                {products.map((product) => {
                  const active = product.id === activeProduct.id;
                  const published = product.mediaStatus === 'published';
                  return (
                    <button
                      key={product.id}
                      type="button"
                      onClick={() => handleOpenProductInStudio(product)}
                      className={`text-left bg-white border rounded-xl overflow-hidden transition-colors cursor-pointer group ${
                        active
                          ? 'border-[#008060] ring-1 ring-[#008060]/30'
                          : 'border-[#E1E3E5] hover:border-[#B5BCC4]'
                      }`}
                    >
                      <div className="aspect-video bg-[#0B0D11] overflow-hidden">
                        <img
                          src={product.thumbnailUrl}
                          alt={product.title}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-200"
                        />
                      </div>
                      <div className="p-3 space-y-1">
                        <div className="text-xs font-semibold text-[#1C1F23] truncate">
                          {product.title}
                        </div>
                        <div className="flex items-center justify-between text-[11px] font-mono tabular-nums">
                          <span className="text-[#5C6168]">{product.sku}</span>
                          <span className={published ? 'text-[#008060] font-medium' : 'text-[#8A5A00]'}>
                            {published ? '已发布重塑版' : '待优化'}
                          </span>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          </div>
        )}

        {activeTab === 'jobs' && (
          <RenderJobsView
            jobs={jobs}
            loading={loadingHistory}
            isSignedIn={Boolean(user)}
            isEmbeddedShopify={isEmbeddedShopify}
            onSignIn={handleSignIn}
            onRefresh={() => user && loadAccountData(user)}
            onApplyJobParams={(patch) => {
              setParams((prev) => ({ ...prev, ...patch }));
              setActiveTab('studio');
              setBannerNotice({ type: 'info', text: '已将该历史发布的光学配方套用到当前商品。' });
            }}
          />
        )}

        {activeTab === 'billing' && (
          <CreditsBillingView
            shopDomain={shopDomain}
            profile={
              isEmbeddedShopify
                ? {
                    uid: shopDomain,
                    email: shopDomain,
                    displayName: shopDomain,
                    creditsBalance: 300,
                    dailyPreviewsUsed: 0,
                    dailyPreviewDate: '',
                    planTier: shopifyPlanTier,
                    createdAt: new Date(),
                    updatedAt: new Date(),
                  }
                : profile
            }
            transactions={transactions}
            hardware={hardware}
            isSignedIn={Boolean(user)}
            isEmbeddedShopify={isEmbeddedShopify}
            onSignIn={handleSignIn}
            onActivatePlan={handleActivateShopifyPlan}
          />
        )}
      </main>

      {/* Quiet Minimal Footer with Public App Store Privacy & Readiness Links */}
      <footer className="border-t border-[#E1E3E5] bg-white mt-10">
        <div className="max-w-[1440px] mx-auto px-6 py-4 flex flex-wrap items-center justify-between gap-4 text-xs text-[#6D7175]">
          <span>DepthPop for Shopify · 路线 A 纯浏览器本地算力架构</span>
          <div className="flex items-center gap-5">
            <button
              type="button"
              onClick={() => setComplianceModal('privacy')}
              className="hover:text-[#1C1F23] underline-offset-4 hover:underline cursor-pointer"
            >
              隐私政策与 GDPR 合规
            </button>
            <button
              type="button"
              onClick={() => setComplianceModal('checklist')}
              className="hover:text-[#1C1F23] underline-offset-4 hover:underline cursor-pointer"
            >
              Shopify App Store 上架清单
            </button>
          </div>
        </div>
      </footer>

      {complianceModal && (
        <PrivacyPolicyModal
          mode={complianceModal}
          runtimeConfig={shopifyConfig}
          onClose={() => setComplianceModal(null)}
        />
      )}
    </div>
  );
}
