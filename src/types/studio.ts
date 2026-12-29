export type PresetId = 'clean_studio' | 'cinematic_warm' | 'macro_focus' | 'custom';

export interface OpticalParams {
  preset: PresetId;
  /** Focus plane distance in meters (0.3m ~ 3.0m) */
  focusDistance: number;
  /** Depth-of-field tolerance in meters (e.g., 0.25m) */
  dofTolerance: number;
  /** Variable bokeh strength (0 ~ 100) */
  bokehStrength: number;
  /** Background dimming percentage (0 ~ 60) */
  bgDimming: number;
  /** Rim light & subject micro-contrast boost (0 ~ 100) */
  rimBoost: number;
  /** Background desaturation (0 ~ 40) */
  bgDesaturation: number;
  /** Warmth split: positive warms subject & cools bg (-20 ~ 30) */
  colorSplit: number;
}

export interface DepthRegion {
  label: string;
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  angle: number;
  depthMeters: number;
}

export interface DepthProfile {
  subjectName: string;
  subjectCategory: string;
  focusDistanceMeters: number;
  backgroundDepthMeters: number;
  recommendedPreset: Exclude<PresetId, 'custom'>;
  lightingNote: string;
  regions: DepthRegion[];
}

export interface NeuralDepthMap {
  canvas: HTMLCanvasElement;
  normalizedDepth: Float32Array;
  width: number;
  height: number;
  autoFocusDepthNorm: number;
  backgroundDepthNorm: number;
  device: 'webgpu' | 'wasm';
  inferenceMs: number;
  modelId: string;
}

export interface SampleScene {
  id: string;
  title: string;
  category: string;
  resolution: string;
  fps: number;
  durationSec: number;
  imageUrl: string;
  defaultParams: OpticalParams;
  depthProfile: DepthProfile;
}

export interface MediaSource {
  kind: 'sample' | 'upload';
  id: string;
  title: string;
  category: string;
  url: string;
  durationSec: number;
  width: number;
  height: number;
  fps: number;
  fileSizeBytes?: number;
  hasAudio: boolean;
  hdrConverted?: boolean;
  rotationNormalized?: boolean;
}

export interface OpticalPresetDefinition {
  id: Exclude<PresetId, 'custom'>;
  nameEn: string;
  nameZh: string;
  summary: string;
  params: Omit<OpticalParams, 'preset'>;
}

export type JobType = 'preview' | 'full';
export type JobStatus = 'queued' | 'processing' | 'completed' | 'failed';

export interface RenderJobRecord {
  id: string;
  userId: string;
  fileName: string;
  jobType: JobType;
  status: JobStatus;
  durationSec: number;
  resolution: string;
  preset: PresetId;
  focusDistance: number;
  bokehStrength: number;
  bgDimming: number;
  rimBoost: number;
  creditsCost: number;
  watermarked: boolean;
  errorMsg?: string;
  createdAt?: unknown;
  completedAt?: unknown;
  /** Local session blob URL for immediate download (never stored in Firestore) */
  localDownloadUrl?: string;
  localFileExtension?: string;
}

export interface UserProfileRecord {
  uid: string;
  email: string;
  displayName: string;
  creditsBalance: number;
  planTier: 'free' | 'pro';
  dailyPreviewsUsed: number;
  dailyPreviewDate: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CreditTransactionRecord {
  id: string;
  userId: string;
  packName: string;
  creditsAdded: number;
  amountUsd: number;
  status: 'completed' | 'refunded';
  createdAt?: unknown;
}
