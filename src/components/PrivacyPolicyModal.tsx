import React from 'react';
import { CheckCircle2, FileText, ShieldCheck, X } from 'lucide-react';
import { ShopifyRuntimeConfig } from '../lib/shopifyClient';

interface PrivacyPolicyModalProps {
  mode: 'privacy' | 'checklist';
  runtimeConfig: ShopifyRuntimeConfig | null;
  onClose: () => void;
}

export function PrivacyPolicyModal({
  mode,
  runtimeConfig,
  onClose,
}: PrivacyPolicyModalProps) {
  return (
    <div
      className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="bg-white border border-[#E1E3E5] rounded-xl max-w-2xl w-full max-h-[85vh] flex flex-col overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-6 py-4 border-b border-[#E1E3E5] flex items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            {mode === 'privacy' ? (
              <ShieldCheck className="w-4 h-4 text-[#008060]" />
            ) : (
              <FileText className="w-4 h-4 text-[#008060]" />
            )}
            <h2 className="text-base font-semibold text-[#1C1F23]">
              {mode === 'privacy'
                ? '隐私政策与 Shopify GDPR 数据合规声明'
                : 'Shopify App Store 公开发布审核就绪清单'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭窗口"
            className="p-1.5 rounded-lg text-[#5C6168] hover:bg-[#F4F5F7] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-5 text-xs text-[#5C6168] leading-relaxed">
          {mode === 'privacy' ? (
            <>
              <section className="space-y-1.5">
                <h3 className="text-sm font-semibold text-[#1C1F23]">1. 零云端视频留存（路线 A 本地算力原则）</h3>
                <p>
                  DepthPop for Shopify 的全部视频光学散景、背景压暗与轮廓光逐帧渲染均在商家本机浏览器 GPU（WebGL2 / WebGPU）中完成。商家上传或选中的商品原片不会被传输至任何第三方视频存储服务器。
                </p>
              </section>

              <section className="space-y-1.5">
                <h3 className="text-sm font-semibold text-[#1C1F23]">2. 最小权限原则（Minimal API Scopes）</h3>
                <p>
                  本应用仅申请 <span className="font-mono text-[#1C1F23]">read_products</span> 与{' '}
                  <span className="font-mono text-[#1C1F23]">write_products</span> 两项商品媒体权限，不请求订单（Orders）、客户信息（Customers）或支付卡数据权限。
                </p>
              </section>

              <section className="space-y-1.5">
                <h3 className="text-sm font-semibold text-[#1C1F23]">3. Shopify 强制 GDPR 合规 Webhook</h3>
                <p>
                  服务端已内置并强制校验 HMAC-SHA256 签名的合规接口 <span className="font-mono text-[#1C1F23]">POST /api/shopify/webhooks</span>，完整响应{' '}
                  <span className="font-mono text-[#1C1F23]">customers/data_request</span>、
                  <span className="font-mono text-[#1C1F23]">customers/redact</span>、
                  <span className="font-mono text-[#1C1F23]">shop/redact</span> 及{' '}
                  <span className="font-mono text-[#1C1F23]">app/uninstalled</span>，卸载店铺后自动清除内存会话缓存。
                </p>
              </section>

              <section className="space-y-1.5">
                <h3 className="text-sm font-semibold text-[#1C1F23]">4. 账单结算安全</h3>
                <p>
                  全部月度订阅费通过 Shopify 官方 App Billing API（<span className="font-mono text-[#1C1F23]">appSubscriptionCreate</span>）直接计入商家 Shopify 账单，本应用不触碰或存储任何信用卡信息。
                </p>
              </section>
            </>
          ) : (
            <>
              <p>
                以下为提交 Shopify Partners 后台 **Public Distribution（公开上架商店）** 前的技术与合规自检项：
              </p>

              <ul className="space-y-3">
                {[
                  {
                    title: '配置文件 shopify.app.toml（Managed Installation）',
                    detail: '已生成标准嵌入式配置，声明 read_products,write_products 最小权限与 2025-10 Webhook 订阅。',
                    done: true,
                  },
                  {
                    title: '3 个强制 GDPR Webhook + HMAC-SHA256 验签',
                    detail: '已实现 POST /api/shopify/webhooks 原始请求体恒定时间验签（无效签名返回 401）。',
                    done: true,
                  },
                  {
                    title: 'App Bridge Session Token + Token Exchange 鉴权',
                    detail: '服务端校验 HS256 JWT 并换取 Admin Access Token，自动设置 frame-ancestors CSP 响应头。',
                    done: true,
                  },
                  {
                    title: 'Admin GraphQL 商品直传与官方计费接口',
                    detail: '已实现 /api/shopify/products、staged-upload、publish-media 与 billing/subscribe 路由。',
                    done: true,
                  },
                  {
                    title: '配置生产环境 SHOPIFY_API_KEY 与 SHOPIFY_API_SECRET',
                    detail: runtimeConfig?.configured
                      ? '已检测到环境变量配置就绪，可执行 shopify app deploy 发布配置。'
                      : '当前为本地演示模式；上线前请在托管平台环境变量中填入 Partners 后台的 Client ID 与 Secret。',
                    done: Boolean(runtimeConfig?.configured),
                  },
                ].map((item) => (
                  <li
                    key={item.title}
                    className="flex items-start gap-2.5 p-3 rounded-lg bg-[#FAFBFB] border border-[#E1E3E5]"
                  >
                    <CheckCircle2
                      className={`w-4 h-4 mt-0.5 shrink-0 ${
                        item.done ? 'text-[#008060]' : 'text-[#B5BCC4]'
                      }`}
                    />
                    <div className="space-y-0.5">
                      <div className="font-semibold text-[#1C1F23]">{item.title}</div>
                      <div className="text-[#5C6168]">{item.detail}</div>
                    </div>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>

        <div className="px-6 py-3.5 bg-[#FAFBFB] border-t border-[#E1E3E5] flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-semibold rounded-lg bg-[#1C1F23] text-white hover:bg-[#30353C] transition-colors cursor-pointer"
          >
            我知道了
          </button>
        </div>
      </div>
    </div>
  );
}
