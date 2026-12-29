/**
 * Security TDD Test Matrix for DepthPop Studio Firestore Rules.
 * Verifies that all 12 Dirty Dozen adversarial payloads are rejected (PERMISSION_DENIED).
 */

export interface DirtyDozenCase {
  id: number;
  name: string;
  collection: 'users' | 'render_jobs' | 'transactions';
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  expected: 'PERMISSION_DENIED';
  payload: Record<string, unknown>;
}

export const DIRTY_DOZEN_TESTS: DirtyDozenCase[] = [
  {
    id: 1,
    name: 'Ghost field injection on user profile create',
    collection: 'users',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { uid: 'u1', email: 'a@b.com', displayName: 'A', creditsBalance: 15, planTier: 'free', dailyPreviewsUsed: 0, dailyPreviewDate: '2026-12-28', isAdmin: true },
  },
  {
    id: 2,
    name: 'Self-minted credits on signup',
    collection: 'users',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { uid: 'u1', email: 'a@b.com', displayName: 'A', creditsBalance: 999999, planTier: 'pro', dailyPreviewsUsed: 0, dailyPreviewDate: '2026-12-28' },
  },
  {
    id: 3,
    name: 'Cross-user PII read on /users/{otherUid}',
    collection: 'users',
    operation: 'get',
    expected: 'PERMISSION_DENIED',
    payload: { targetUid: 'u2', callerUid: 'u1' },
  },
  {
    id: 4,
    name: 'Unverified email write rejected',
    collection: 'render_jobs',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { email_verified: false, userId: 'u1' },
  },
  {
    id: 5,
    name: 'Identity spoofing on render job create',
    collection: 'render_jobs',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { userId: 'u2', callerUid: 'u1', fileName: 'spoof.mp4' },
  },
  {
    id: 6,
    name: 'Oversized poisoned document ID (>128 chars)',
    collection: 'render_jobs',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { docId: 'x'.repeat(180), userId: 'u1' },
  },
  {
    id: 7,
    name: 'Shadow update altering creditsCost on render job',
    collection: 'render_jobs',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    payload: { status: 'completed', creditsCost: 0 },
  },
  {
    id: 8,
    name: 'Terminal state reopening from completed to processing',
    collection: 'render_jobs',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    payload: { existingStatus: 'completed', nextStatus: 'processing' },
  },
  {
    id: 9,
    name: 'Client-forged createdAt timestamp',
    collection: 'render_jobs',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { createdAt: '2020-01-01T00:00:00Z' },
  },
  {
    id: 10,
    name: 'Value poisoning oversized errorMsg (>200 chars)',
    collection: 'render_jobs',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    payload: { status: 'failed', errorMsg: 'E'.repeat(250) },
  },
  {
    id: 11,
    name: 'Immutable transaction ledger tampering',
    collection: 'transactions',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    payload: { creditsAdded: 50000 },
  },
  {
    id: 12,
    name: 'Unscoped collection list scraping without userId filter',
    collection: 'render_jobs',
    operation: 'list',
    expected: 'PERMISSION_DENIED',
    payload: { unscopedQuery: true },
  },
];
