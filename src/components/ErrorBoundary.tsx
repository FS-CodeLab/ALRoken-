import React from 'react';
import { AlertTriangle, MessageCircle, RefreshCw } from 'lucide-react';

interface State {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, errorMessage: error.message || 'حدث خطأ غير متوقع في النظام' };
  }

  render() {
    if (this.state.hasError) {
      let friendlyMsg = this.state.errorMessage;
      try {
        const parsed = JSON.parse(this.state.errorMessage);
        if (parsed && parsed.error) {
          friendlyMsg = `تعذر إتمام العملية (${parsed.operationType || 'read'}): ${parsed.error}`;
        }
      } catch {
        // plain string message
      }

      return (
        <div className="min-h-screen bg-[#F8F7F3] dark:bg-[#0B1523] flex items-center justify-center p-6">
          <div className="max-w-lg w-full bg-white dark:bg-[#122238] border border-[#172C46]/10 dark:border-white/10 rounded-2xl p-8 text-center shadow-sm">
            <div className="w-14 h-14 mx-auto mb-4 rounded-xl bg-amber-500/10 text-amber-600 flex items-center justify-center">
              <AlertTriangle className="w-7 h-7" />
            </div>
            <h1 className="text-xl font-bold text-[#172C46] dark:text-white mb-2">
              تنبيه أمان وتشغيل – RUKN WALLET
            </h1>
            <p className="text-sm text-[#172C46]/70 dark:text-slate-300 mb-6 leading-relaxed break-words">
              {friendlyMsg}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-3">
              <button
                onClick={() => window.location.reload()}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#172C46] text-white text-sm font-semibold hover:bg-[#1f3b5c] transition-colors whitespace-nowrap"
              >
                <RefreshCw className="w-4 h-4" />
                إعادة تحميل المنصة
              </button>
              <a
                href="https://wa.me/970594344675"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl border border-[#C6A66B] text-[#172C46] dark:text-[#C6A66B] text-sm font-semibold hover:bg-[#C6A66B]/10 transition-colors whitespace-nowrap"
              >
                <MessageCircle className="w-4 h-4" />
                الدعم الرسمي: 0594344675
              </a>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
