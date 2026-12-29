import React, { useState } from 'react';
import { Check, Cpu, CreditCard, ShieldCheck, Store } from 'lucide-react';
import { LocalHardwareProfile } from '../lib/localHardware';
import { SHOPIFY_BILLING_PLANS, ShopifyBillingPlan } from '../lib/shopifyStore';
import { CreditTransactionRecord, UserProfileRecord } from '../types/studio';

interface CreditsBillingViewProps {
  shopDomain: string;
  profile: UserProfileRecord | null;
  transactions: CreditTransactionRecord[];
  hardware: LocalHardwareProfile | null;
  isSignedIn: boolean;
  isEmbeddedShopify?: boolean;
  onSignIn: () => void;
  onActivatePlan: (plan: ShopifyBillingPlan) => Promise<void>;
}

function formatDate(ts: unknown): string {
  if (!ts) return '刚刚';
  let d: Date | null = null;
  if (ts instanceof Date) d = ts;
  else if (typeof ts === 'object' && ts !== null && 'seconds' in ts) {
    d = new Date(Number((ts as { seconds: number }).seconds) * 1000);
  }
  if (!d || Number.isNaN(d.getTime())) return '刚刚';
  return d.toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function CreditsBillingView({
  shopDomain,
  profile,
  transactions,
  hardware,
  isSignedIn,
  isEmbeddedShopify,
  onSignIn,
  onActivatePlan,
}: CreditsBillingViewProps) {
  const [subscribingId, setSubscribingId] = useState<string | null>(null);
  const [successNote, setSuccessNote] = useState<string | null>(null);
  const [errorNote, setErrorNote] = useState<string | null>(null);

  const canSubscribeDirectly = Boolean(isEmbeddedShopify || isSignedIn);

  const handleSelectPlan = async (plan: ShopifyBillingPlan) => {
    if (plan.priceUsdMonthly === 0) return;
    if (!canSubscribeDirectly) {
      onSignIn();
      return;
    }
    setSubscribingId(plan.id);
    setSuccessNote(null);
    setErrorNote(null);
    try {
      await onActivatePlan(plan);
      if (!isEmbeddedShopify) {
        setSuccessNote(
          `已通过 Shopify Billing API 激活「${plan.name}」订阅（$${plan.priceUsdMonthly}/月，含 ${plan.trialDays} 天试用），本机无限次无水印导出与一键回写商品页已开启。`
        );
      }
    } catch (err) {
      setErrorNote(err instanceof Error ? err.message : '发起 Shopify 官方账单订阅失败，请重试。');
    } finally {
      setSubscribingId(null);
    }
  };

  const activeTier = profile?.planTier ?? 'free';

  return (
    <div className="space-y-8">
      {/* Header Summary */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="text-xs text-[#5C6168] font-mono tabular-nums">
            {shopDomain} · Shopify App Billing API 统一结算
          </div>
          <h1 className="text-2xl font-semibold text-[#1C1F23] mt-1">
            订阅方案与本机零后端架构
          </h1>
          <p className="text-sm text-[#5C6168] mt-1">
            采用路线 A 纯浏览器本地 GPU 渲染架构，无需支付云端 GPU 费用，订阅直接随 Shopify 店铺月账单结算，免绑额外信用卡。
          </p>
        </div>

        <div className="flex items-center gap-6 bg-white border border-[#E1E3E5] rounded-xl px-5 py-3">
          <div>
            <div className="text-xs text-[#5C6168]">当前店铺版本</div>
            <div className="text-base font-semibold text-[#008060] mt-0.5">
              {activeTier === 'pro' ? 'Merchant Pro（无限次本地无水印）' : 'Starter Free 体验版'}
            </div>
          </div>
          <div className="w-px h-8 bg-[#E1E3E5]" />
          <div>
            <div className="text-xs text-[#5C6168]">本机算力引擎</div>
            <div className="text-xs font-mono tabular-nums text-[#1C1F23] mt-1">
              {hardware ? `${hardware.gpuRenderer.slice(0, 26)}` : 'WebGL2 本地加速'}
            </div>
          </div>
        </div>
      </div>

      {successNote && (
        <div className="bg-[#F2F8F6] border border-[#008060]/40 rounded-xl px-4 py-3 text-xs text-[#006E52] flex items-center gap-2">
          <Check className="w-4 h-4 shrink-0" />
          <span>{successNote}</span>
        </div>
      )}

      {errorNote && (
        <div className="bg-[#FFF4F4] border border-rose-200 rounded-xl px-4 py-3 text-xs text-rose-800">
          {errorNote}
        </div>
      )}

      {/* 3-Column Shopify Monthly Subscription Plans */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        {SHOPIFY_BILLING_PLANS.map((plan) => {
          const isCurrent =
            (plan.id === 'free' && activeTier === 'free') ||
            (plan.id === 'pro' && activeTier === 'pro');
          const isLoading = subscribingId === plan.id;

          return (
            <div
              key={plan.id}
              className={`bg-white rounded-xl p-6 flex flex-col justify-between border ${
                plan.recommended ? 'border-[#008060]' : 'border-[#E1E3E5]'
              }`}
            >
              <div className="space-y-4">
                <div>
                  <div className="text-xs text-[#5C6168]">{plan.audience}</div>
                  <h2 className="text-lg font-semibold text-[#1C1F23] mt-1">{plan.name}</h2>
                </div>

                <div className="flex items-baseline gap-1.5">
                  <span className="text-3xl font-semibold font-mono tabular-nums text-[#1C1F23]">
                    ${plan.priceUsdMonthly}
                  </span>
                  <span className="text-xs text-[#5C6168]">
                    / 月{plan.trialDays > 0 ? ` · ${plan.trialDays} 天免费试用` : ''}
                  </span>
                </div>

                <p className="text-xs text-[#5C6168] leading-relaxed">{plan.summary}</p>

                <ul className="space-y-2 pt-3 border-t border-[#EDEEEF] text-xs text-[#1C1F23]">
                  {plan.limits.map((item) => (
                    <li key={item} className="flex items-start gap-2">
                      <Check className="w-3.5 h-3.5 text-[#008060] mt-0.5 shrink-0" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <button
                type="button"
                disabled={isLoading || plan.priceUsdMonthly === 0}
                onClick={() => handleSelectPlan(plan)}
                className={`mt-6 w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer disabled:cursor-default ${
                  plan.priceUsdMonthly === 0
                    ? 'bg-[#F4F5F7] text-[#5C6168] border border-[#E1E3E5]'
                    : plan.recommended
                    ? 'bg-[#008060] text-white hover:bg-[#006E52]'
                    : 'bg-[#1C1F23] text-white hover:bg-[#30353C]'
                }`}
              >
                <CreditCard className="w-3.5 h-3.5" />
                <span>
                  {isLoading
                    ? '正在确认 Shopify 账单…'
                    : plan.priceUsdMonthly === 0
                    ? isCurrent
                      ? '当前所在方案'
                      : '已包含基础权益'
                    : canSubscribeDirectly
                    ? `通过 Shopify 账单开通 ($${plan.priceUsdMonthly}/月)`
                    : '连接商家账户后开通'}
                </span>
              </button>
            </div>
          );
        })}
      </div>

      {/* Route A Architecture Blueprint Summary */}
      <section className="bg-white border border-[#E1E3E5] rounded-xl p-6 space-y-4">
        <div className="flex items-center gap-2">
          <Cpu className="w-4 h-4 text-[#008060]" />
          <h2 className="text-base font-semibold text-[#1C1F23]">
            路线 A：Shopify 零独立后端算力架构清单
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 pt-2 text-xs text-[#5C6168]">
          <div className="space-y-1.5">
            <div className="font-semibold text-[#1C1F23] flex items-center gap-1.5">
              <Store className="w-3.5 h-3.5 text-[#008060]" />
              <span>1. 身份与支付全托管 Shopify</span>
            </div>
            <p className="leading-relaxed">
              嵌入 Shopify Admin 后直接复用 App Bridge Session Token 鉴权，使用 Shopify Billing API 订阅计费，无需自建登录页与 Stripe 支付系统。
            </p>
          </div>

          <div className="space-y-1.5">
            <div className="font-semibold text-[#1C1F23] flex items-center gap-1.5">
              <Cpu className="w-3.5 h-3.5 text-[#008060]" />
              <span>2. 100% 浏览器本地 GPU 渲染</span>
            </div>
            <p className="leading-relaxed">
              利用商家电脑 WebGL2 / WebGPU 着色器完成前景锁焦、圆形光圈散景、背景压暗与轮廓光合成，云端 GPU 成本恒定为 $0，且视频原片不离本地。
            </p>
          </div>

          <div className="space-y-1.5">
            <div className="font-semibold text-[#1C1F23] flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-[#008060]" />
              <span>3. Admin GraphQL 直传商品媒体</span>
            </div>
            <p className="leading-relaxed">
              渲染完毕直接通过 <span className="font-mono text-[#1C1F23]">stagedUploadsCreate</span> 与{' '}
              <span className="font-mono text-[#1C1F23]">productCreateMedia</span> 回写商品详情页，无需自建对象存储桶或视频 CDN。
            </p>
          </div>
        </div>
      </section>

      {/* Billing Ledger */}
      <section className="space-y-3">
        <h2 className="text-base font-semibold text-[#1C1F23]">Shopify 账单订阅记录</h2>
        <div className="bg-white border border-[#E1E3E5] rounded-xl overflow-x-auto">
          {!canSubscribeDirectly ? (
            <div className="py-10 text-center text-xs text-[#5C6168]">
              连接商家账户后即可查看历史 Shopify App Billing 账单流水。
            </div>
          ) : transactions.length === 0 ? (
            <div className="py-10 text-center text-xs text-[#5C6168]">
              暂无付费账单记录；当前店铺可免费使用本地 GPU 预览与 15 秒无水印体验额度。
            </div>
          ) : (
            <table className="w-full text-left border-collapse min-w-[540px]">
              <thead>
                <tr className="border-b border-[#E1E3E5] bg-[#FAFBFB] text-xs text-[#5C6168]">
                  <th className="py-3 px-4 font-medium">Shopify 订阅项目</th>
                  <th className="py-3 px-4 font-medium">开通时间</th>
                  <th className="py-3 px-4 font-medium text-right">月费 (USD)</th>
                  <th className="py-3 px-4 font-medium">结算状态</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EDEEEF] text-xs">
                {transactions.map((tx) => (
                  <tr key={tx.id}>
                    <td className="py-3 px-4 text-[#1C1F23] font-medium">{tx.packName}</td>
                    <td className="py-3 px-4 text-[#5C6168] font-mono tabular-nums">
                      {formatDate(tx.createdAt)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-[#1C1F23]">
                      ${tx.amountUsd.toFixed(2)}
                    </td>
                    <td className="py-3 px-4 text-[#008060] font-medium">
                      {tx.status === 'refunded' ? '已退还' : 'Shopify 月账单已生效'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>
    </div>
  );
}
