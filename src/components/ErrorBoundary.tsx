import React from 'react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || '应用运行时遇到意外错误。',
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('ErrorBoundary caught:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#F4F5F7] text-[#1C1F23] flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-white border border-[#E1E3E5] rounded-xl p-6 space-y-4">
            <h2 className="text-lg font-semibold text-[#1C1F23]">工作台遇到临时异常</h2>
            <p className="text-sm text-[#5C6168] leading-relaxed break-words">
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-4 py-2 text-sm font-medium bg-[#008060] text-white rounded-lg hover:bg-[#006E52] transition-colors cursor-pointer"
            >
              重新加载工作台
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
