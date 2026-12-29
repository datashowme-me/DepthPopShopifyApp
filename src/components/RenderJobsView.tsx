import React, { useMemo, useState } from 'react';
import { Download, RefreshCw, Search, SlidersHorizontal } from 'lucide-react';
import { OpticalParams, PresetId, RenderJobRecord } from '../types/studio';

interface RenderJobsViewProps {
  jobs: RenderJobRecord[];
  loading: boolean;
  isSignedIn: boolean;
  isEmbeddedShopify?: boolean;
  onSignIn: () => void;
  onRefresh: () => void;
  onApplyJobParams: (params: Partial<OpticalParams>) => void;
}

const PRESET_LABEL: Record<PresetId, string> = {
  clean_studio: '极简棚拍',
  cinematic_warm: '电影暖光',
  macro_focus: '细节特写',
  custom: '手动微调',
};

const STATUS_LABEL: Record<RenderJobRecord['status'], { text: string; className: string }> = {
  queued: { text: '排队中', className: 'text-[#5C6168]' },
  processing: { text: '本机编码中', className: 'text-[#8A5A00]' },
  completed: { text: '已回写商品页', className: 'text-[#008060]' },
  failed: { text: '已中止 / 失败', className: 'text-rose-600' },
};

function formatTimestamp(ts: unknown): string {
  if (!ts) return '刚刚';
  let date: Date | null = null;
  if (ts instanceof Date) {
    date = ts;
  } else if (typeof ts === 'object' && ts !== null && 'seconds' in ts) {
    date = new Date(Number((ts as { seconds: number }).seconds) * 1000);
  }
  if (!date || Number.isNaN(date.getTime())) return '刚刚';
  return date.toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function RenderJobsView({
  jobs,
  loading,
  isSignedIn,
  isEmbeddedShopify,
  onSignIn,
  onRefresh,
  onApplyJobParams,
}: RenderJobsViewProps) {
  const [filterType, setFilterType] = useState<'all' | 'full' | 'preview' | 'failed'>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const filteredJobs = useMemo(() => {
    return jobs.filter((job) => {
      if (filterType === 'full' && job.jobType !== 'full') return false;
      if (filterType === 'preview' && job.jobType !== 'preview') return false;
      if (filterType === 'failed' && job.status !== 'failed') return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return (
          job.fileName.toLowerCase().includes(q) ||
          PRESET_LABEL[job.preset].toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [jobs, filterType, searchQuery]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-[#1C1F23]">商品视频发布记录</h1>
          <p className="text-sm text-[#5C6168] mt-1">
            记录每一次本机 GPU 渲染与 Shopify 商品媒体位回写操作，随时一键复用光学参数到其他 SKU。
          </p>
        </div>

        <div className="flex items-center gap-2">
          {!isSignedIn && !isEmbeddedShopify && (
            <button
              type="button"
              onClick={onSignIn}
              className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-[#008060] text-white hover:bg-[#006E52] transition-colors cursor-pointer"
            >
              登录同步云端历史
            </button>
          )}
          {isSignedIn && (
            <button
              type="button"
              onClick={onRefresh}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-white border border-[#D2D5D9] text-[#1C1F23] hover:bg-[#F4F5F7] transition-colors cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>刷新记录</span>
            </button>
          )}
        </div>
      </div>

      {/* Filter Tabs + Search */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-white border border-[#E1E3E5] rounded-lg">
          {(
            [
              { id: 'all', label: '全部记录' },
              { id: 'full', label: '全片回写商品页' },
              { id: 'preview', label: '3 秒对比预览' },
              { id: 'failed', label: '失败记录' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilterType(tab.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                filterType === tab.id
                  ? 'bg-[#1C1F23] text-white'
                  : 'text-[#5C6168] hover:text-[#1C1F23]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="w-3.5 h-3.5 text-[#8C9196] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="搜索商品名称或光学预设…"
            className="w-full pl-8 pr-3 py-2 text-xs bg-white border border-[#D2D5D9] rounded-lg text-[#1C1F23] placeholder:text-[#8C9196] focus:outline-none focus:border-[#008060]"
          />
        </div>
      </div>

      {/* High-Density Data Table */}
      <div className="bg-white border border-[#E1E3E5] rounded-xl overflow-x-auto">
        {loading ? (
          <div className="p-6 space-y-3">
            {[1, 2, 3].map((row) => (
              <div key={row} className="h-10 bg-[#F4F5F7] rounded animate-pulse" />
            ))}
          </div>
        ) : filteredJobs.length === 0 ? (
          <div className="py-14 px-6 text-center space-y-2">
            <p className="text-sm font-medium text-[#1C1F23]">暂无渲染与发布记录</p>
            <p className="text-xs text-[#5C6168]">
              前往「光学重塑台」点击「本机渲染并发布回商品页」或生成 3 秒预览后，记录会立即展示在这里。
            </p>
          </div>
        ) : (
          <table className="w-full text-left border-collapse min-w-[780px]">
            <thead>
              <tr className="border-b border-[#E1E3E5] bg-[#FAFBFB] text-xs text-[#5C6168]">
                <th className="py-3 px-4 font-medium">商品与视频</th>
                <th className="py-3 px-4 font-medium">输出类型</th>
                <th className="py-3 px-4 font-medium">光学配方</th>
                <th className="py-3 px-4 font-medium text-right">规格 / 时长</th>
                <th className="py-3 px-4 font-medium">算力来源</th>
                <th className="py-3 px-4 font-medium">状态</th>
                <th className="py-3 px-4 font-medium text-right">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EDEEEF] text-xs">
              {filteredJobs.map((job) => {
                const statusInfo = STATUS_LABEL[job.status] || STATUS_LABEL.completed;
                return (
                  <tr key={job.id} className="hover:bg-[#FAFBFB] transition-colors">
                    <td className="py-3 px-4">
                      <div className="font-medium text-[#1C1F23] max-w-[230px] truncate">
                        {job.fileName}
                      </div>
                      <div className="text-[11px] text-[#8C9196] font-mono tabular-nums mt-0.5">
                        {formatTimestamp(job.createdAt)}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-[#5C6168] whitespace-nowrap">
                      {job.jobType === 'full' ? '全片回写商品页' : '3 秒对比预览'}
                    </td>
                    <td className="py-3 px-4 text-[#5C6168] font-mono tabular-nums whitespace-nowrap">
                      {PRESET_LABEL[job.preset]} · {job.focusDistance.toFixed(2)}m · 虚化 {job.bokehStrength} · 压暗 {job.bgDimming}%
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-[#1C1F23] whitespace-nowrap">
                      {job.resolution} · {job.durationSec.toFixed(1)}s
                    </td>
                    <td className="py-3 px-4 text-[#5C6168] whitespace-nowrap">
                      本机浏览器 GPU ($0)
                    </td>
                    <td className={`py-3 px-4 font-medium whitespace-nowrap ${statusInfo.className}`}>
                      {statusInfo.text}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            onApplyJobParams({
                              preset: job.preset,
                              focusDistance: job.focusDistance,
                              bokehStrength: job.bokehStrength,
                              bgDimming: job.bgDimming,
                              rimBoost: job.rimBoost,
                            })
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs rounded-md border border-[#D2D5D9] bg-white hover:bg-[#F4F5F7] text-[#1C1F23] transition-colors cursor-pointer"
                        >
                          <SlidersHorizontal className="w-3 h-3" />
                          <span>复用配方</span>
                        </button>
                        {job.localDownloadUrl && (
                          <a
                            href={job.localDownloadUrl}
                            download={`shopify_depthpop_${job.id}.${job.localFileExtension || 'webm'}`}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs rounded-md bg-[#F2F8F6] text-[#008060] hover:bg-[#E4F2EC] font-medium transition-colors"
                          >
                            <Download className="w-3 h-3" />
                            <span>下载</span>
                          </a>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
