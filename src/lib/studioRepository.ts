import { User } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  CreditTransactionRecord,
  JobType,
  OpticalParams,
  RenderJobRecord,
  UserProfileRecord,
} from '../types/studio';
import { db, handleFirestoreError, OperationType } from './firebase';

const FREE_INITIAL_CREDITS = 15;
export const FREE_DAILY_PREVIEW_LIMIT = 3;

function todayDateKey(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function makeDocId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now()}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '');
}

function clampStr(val: string, maxLen: number): string {
  return val.trim().slice(0, maxLen);
}

export async function ensureUserProfile(user: User): Promise<UserProfileRecord> {
  const path = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);
  try {
    const snap = await getDoc(ref);
    const today = todayDateKey();
    if (snap.exists()) {
      const data = snap.data() as UserProfileRecord;
      return {
        ...data,
        uid: user.uid,
        dailyPreviewsUsed: data.dailyPreviewDate === today ? data.dailyPreviewsUsed : 0,
        dailyPreviewDate: today,
      };
    }

    const initialProfile: UserProfileRecord = {
      uid: user.uid,
      email: clampStr(user.email || 'creator@depthpop.studio', 120),
      displayName: clampStr(user.displayName || 'DTC 创作者', 60),
      creditsBalance: FREE_INITIAL_CREDITS,
      planTier: 'free',
      dailyPreviewsUsed: 0,
      dailyPreviewDate: today,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    await setDoc(ref, initialProfile);
    return {
      ...initialProfile,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function listUserRenderJobs(uid: string): Promise<RenderJobRecord[]> {
  const path = 'render_jobs';
  try {
    const q = query(
      collection(db, path),
      where('userId', '==', uid),
      orderBy('createdAt', 'desc'),
      limit(30)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({
      ...(d.data() as Omit<RenderJobRecord, 'id'>),
      id: d.id,
    }));
  } catch (error) {
    // Fallback query without composite index if index is still building
    try {
      const fallbackQ = query(
        collection(db, path),
        where('userId', '==', uid),
        limit(30)
      );
      const snap = await getDocs(fallbackQ);
      return snap.docs
        .map((d) => ({
          ...(d.data() as Omit<RenderJobRecord, 'id'>),
          id: d.id,
        }))
        .sort((a, b) => {
          const ta = (a.createdAt as { seconds?: number } | undefined)?.seconds ?? 0;
          const tb = (b.createdAt as { seconds?: number } | undefined)?.seconds ?? 0;
          return tb - ta;
        });
    } catch (innerErr) {
      handleFirestoreError(innerErr, OperationType.LIST, path);
    }
  }
}

export async function listUserTransactions(uid: string): Promise<CreditTransactionRecord[]> {
  const path = 'transactions';
  try {
    const q = query(
      collection(db, path),
      where('userId', '==', uid),
      limit(25)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({
        ...(d.data() as Omit<CreditTransactionRecord, 'id'>),
        id: d.id,
      }))
      .sort((a, b) => {
        const ta = (a.createdAt as { seconds?: number } | undefined)?.seconds ?? 0;
        const tb = (b.createdAt as { seconds?: number } | undefined)?.seconds ?? 0;
        return tb - ta;
      });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createRenderJobWithBilling(input: {
  uid: string;
  fileName: string;
  jobType: JobType;
  durationSec: number;
  resolution: string;
  params: OpticalParams;
}): Promise<{ job: RenderJobRecord; updatedCredits: number; dailyPreviewsUsed: number }> {
  const jobId = makeDocId('job');
  const userRef = doc(db, 'users', input.uid);
  const jobRef = doc(db, 'render_jobs', jobId);
  const today = todayDateKey();

  const creditsCost = input.jobType === 'preview' ? 0 : Math.max(1, Math.ceil(input.durationSec));
  const watermarked = input.jobType === 'preview';

  try {
    let updatedCredits = 0;
    let nextDailyPreviews = 0;

    await runTransaction(db, async (tx) => {
      const userSnap = await tx.get(userRef);
      if (!userSnap.exists()) {
        throw new Error('用户档案尚未初始化，请刷新页面后重试。');
      }
      const userData = userSnap.data() as UserProfileRecord;
      const currentDailyUsed = userData.dailyPreviewDate === today ? userData.dailyPreviewsUsed : 0;

      if (input.jobType === 'preview') {
        if (userData.planTier === 'free' && currentDailyUsed >= FREE_DAILY_PREVIEW_LIMIT) {
          throw new Error(`免费版每天最多提交 ${FREE_DAILY_PREVIEW_LIMIT} 次 3 秒预览，请升级 Credits 包继续使用。`);
        }
        updatedCredits = userData.creditsBalance;
        nextDailyPreviews = currentDailyUsed + 1;
        tx.update(userRef, {
          dailyPreviewsUsed: nextDailyPreviews,
          dailyPreviewDate: today,
          updatedAt: serverTimestamp(),
        });
      } else {
        if (userData.creditsBalance < creditsCost) {
          throw new Error(`Credits 余额不足（需要 ${creditsCost} Credits，当前剩余 ${userData.creditsBalance}）。`);
        }
        updatedCredits = userData.creditsBalance - creditsCost;
        nextDailyPreviews = currentDailyUsed;
        tx.update(userRef, {
          creditsBalance: updatedCredits,
          updatedAt: serverTimestamp(),
        });
      }

      tx.set(jobRef, {
        userId: input.uid,
        fileName: clampStr(input.fileName, 120),
        jobType: input.jobType,
        status: 'processing',
        durationSec: Math.max(1, Math.min(60, Math.round(input.durationSec * 10) / 10)),
        resolution: clampStr(input.resolution, 32),
        preset: input.params.preset,
        focusDistance: Math.round(input.params.focusDistance * 100) / 100,
        bokehStrength: Math.round(input.params.bokehStrength),
        bgDimming: Math.round(input.params.bgDimming),
        rimBoost: Math.round(input.params.rimBoost),
        creditsCost,
        watermarked,
        errorMsg: '',
        createdAt: serverTimestamp(),
      });
    });

    const job: RenderJobRecord = {
      id: jobId,
      userId: input.uid,
      fileName: clampStr(input.fileName, 120),
      jobType: input.jobType,
      status: 'processing',
      durationSec: Math.max(1, Math.min(60, Math.round(input.durationSec * 10) / 10)),
      resolution: clampStr(input.resolution, 32),
      preset: input.params.preset,
      focusDistance: Math.round(input.params.focusDistance * 100) / 100,
      bokehStrength: Math.round(input.params.bokehStrength),
      bgDimming: Math.round(input.params.bgDimming),
      rimBoost: Math.round(input.params.rimBoost),
      creditsCost,
      watermarked,
      errorMsg: '',
      createdAt: new Date(),
    };

    return { job, updatedCredits, dailyPreviewsUsed: nextDailyPreviews };
  } catch (error) {
    if (error instanceof Error && (error.message.includes('Credits') || error.message.includes('免费版'))) {
      throw error;
    }
    handleFirestoreError(error, OperationType.CREATE, `render_jobs/${jobId}`);
  }
}

export async function markRenderJobCompleted(jobId: string): Promise<void> {
  const path = `render_jobs/${jobId}`;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'render_jobs', jobId), {
      status: 'completed',
      completedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function markRenderJobFailedWithRefund(
  uid: string,
  jobId: string,
  creditsCost: number,
  errorMsg: string
): Promise<number> {
  const userRef = doc(db, 'users', uid);
  const jobRef = doc(db, 'render_jobs', jobId);
  const refundTxId = makeDocId('refund');
  const txRef = doc(db, 'transactions', refundTxId);

  try {
    let restoredBalance = 0;
    await runTransaction(db, async (tx) => {
      const userSnap = await tx.get(userRef);
      if (userSnap.exists()) {
        const userData = userSnap.data() as UserProfileRecord;
        restoredBalance = userData.creditsBalance + creditsCost;
        if (creditsCost > 0) {
          tx.update(userRef, {
            creditsBalance: restoredBalance,
            updatedAt: serverTimestamp(),
          });
          tx.set(txRef, {
            userId: uid,
            packName: '渲染失败自动全额退还',
            creditsAdded: creditsCost,
            amountUsd: 0,
            status: 'refunded',
            createdAt: serverTimestamp(),
          });
        }
      }

      tx.update(jobRef, {
        status: 'failed',
        errorMsg: clampStr(errorMsg, 200),
        completedAt: serverTimestamp(),
      });
    });

    return restoredBalance;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `render_jobs/${jobId}`);
  }
}

export async function purchaseCreditPack(input: {
  uid: string;
  packName: string;
  credits: number;
  amountUsd: number;
}): Promise<{ newBalance: number; transaction: CreditTransactionRecord }> {
  const txId = makeDocId('tx');
  const userRef = doc(db, 'users', input.uid);
  const txRef = doc(db, 'transactions', txId);

  try {
    let newBalance = 0;
    await runTransaction(db, async (tx) => {
      const userSnap = await tx.get(userRef);
      if (!userSnap.exists()) {
        throw new Error('请先登录后再购买 Credits。');
      }
      const userData = userSnap.data() as UserProfileRecord;
      newBalance = userData.creditsBalance + input.credits;
      tx.update(userRef, {
        creditsBalance: newBalance,
        planTier: 'pro',
        updatedAt: serverTimestamp(),
      });
      tx.set(txRef, {
        userId: input.uid,
        packName: clampStr(input.packName, 60),
        creditsAdded: input.credits,
        amountUsd: input.amountUsd,
        status: 'completed',
        createdAt: serverTimestamp(),
      });
    });

    return {
      newBalance,
      transaction: {
        id: txId,
        userId: input.uid,
        packName: clampStr(input.packName, 60),
        creditsAdded: input.credits,
        amountUsd: input.amountUsd,
        status: 'completed',
        createdAt: new Date(),
      },
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `transactions/${txId}`);
  }
}
