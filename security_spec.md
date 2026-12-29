# DepthPop Studio — Firestore Security Specification (Phase 0)

## 1. Data Invariants
1. **User PII Isolation**: `/users/{userId}` contains `email` and billing quota data. Only the verified owner (`request.auth.uid == userId`) can `get`, `create`, or `update` their own profile. Blanket `list` queries on `/users` are strictly forbidden.
2. **Signup Anti-Abuse**: Creating `/users/{userId}` MUST initialize `creditsBalance == 15`, `planTier == 'free'`, `dailyPreviewsUsed == 0`, and `createdAt == request.time`.
3. **Render Job Ownership & Consistency**: Every `/render_jobs/{jobId}` MUST reference an existing parent user document (`/users/$(request.auth.uid)`), match `userId == request.auth.uid`, and start with `status == 'processing'` and `createdAt == request.time`.
4. **Terminal State Locking**: Once a `render_jobs` document reaches `status == 'completed'` or `status == 'failed'`, no further updates are permitted.
5. **Immutable Transaction Ledger**: `/transactions/{txId}` records are append-only by the verified owner and strictly immutable (`allow update, delete: if false`).
6. **Secure List Queries**: `allow list` on `/render_jobs` and `/transactions` explicitly validates `resource.data.userId == request.auth.uid`.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Ghost Field Injection on User Create**: Creating `/users/u1` with extra `isAdmin: true`.
2. **Self-Minted Free Credits on Signup**: Creating `/users/u1` with `creditsBalance: 999999`.
3. **PII Cross-User Read**: User `u2` attempting `get` on `/users/u1`.
4. **Unverified Email Write**: Authenticated token with `email_verified: false` attempting to create a render job.
5. **Identity Spoofing on Render Job**: User `u1` creating `/render_jobs/job_1` with `userId: "u2"`.
6. **Oversized Poisoned Document ID**: Creating `/render_jobs/${'a'.repeat(200)}` (fails `isValidId`).
7. **Shadow Field Update on Render Job**: Updating `/render_jobs/job_1` with `creditsCost: 0` during completion.
8. **Terminal State Re-Opening**: Updating `/render_jobs/job_1` from `status: 'completed'` back to `status: 'processing'`.
9. **Client Timestamp Forgery**: Creating `/render_jobs/job_1` with a backdated `createdAt` instead of `request.time`.
10. **Value Poisoning on Error Message**: Updating `errorMsg` with a 500-character string exceeding `maxLength: 200`.
11. **Transaction Tampering**: Attempting to `update` or `delete` an existing `/transactions/tx_1` record.
12. **Unscoped List Scraping**: Querying `/render_jobs` without `where('userId', '==', uid)`.
