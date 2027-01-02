import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Eye,
  EyeOff,
  Filter,
  Loader2,
  Printer,
  RefreshCw,
  Search,
  Share2,
  ShieldCheck,
  X,
  XCircle,
} from 'lucide-react';

// ============================================================================
// 1. PremiumButton
// ============================================================================
export type PremiumButtonVariant = 'primary' | 'gold' | 'secondary' | 'outline' | 'ghost' | 'danger' | 'success';
export type PremiumButtonSize = 'sm' | 'md' | 'lg';

export interface PremiumButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: PremiumButtonVariant;
  size?: PremiumButtonSize;
  loading?: boolean;
  icon?: React.ReactNode;
  fullWidth?: boolean;
}

export const PremiumButton: React.FC<PremiumButtonProps> = ({
  variant = 'primary',
  size = 'md',
  loading = false,
  icon,
  fullWidth = false,
  className = '',
  children,
  disabled,
  type = 'button',
  ...rest
}) => {
  const variantClasses: Record<PremiumButtonVariant, string> = {
    primary:
      'bg-[#172C46] hover:bg-[#0F1E32] text-[#F8F7F3] dark:bg-[#C6A66B] dark:hover:bg-[#D8BD82] dark:text-[#091321] shadow-sm border border-transparent',
    gold:
      'bg-gradient-to-l from-[#C6A66B] to-[#D8BD82] hover:from-[#B89558] hover:to-[#CFAF6F] text-[#091321] font-bold shadow-sm border border-[#C6A66B]/30',
    secondary:
      'bg-[#EEF1F5] hover:bg-[#E2E6ED] text-[#172C46] dark:bg-[#172C46] dark:hover:bg-[#1E3758] dark:text-[#F8F7F3] border border-[#E2DFD5] dark:border-[#C6A66B]/20',
    outline:
      'bg-transparent hover:bg-[#172C46]/5 dark:hover:bg-[#C6A66B]/10 text-[#172C46] dark:text-[#F8F7F3] border border-[#172C46]/25 dark:border-[#C6A66B]/35',
    ghost:
      'bg-transparent hover:bg-[#172C46]/5 dark:hover:bg-white/5 text-[#172C46] dark:text-[#F8F7F3] border border-transparent',
    danger:
      'bg-[#D64C55] hover:bg-[#BE3A43] text-white border border-transparent shadow-sm',
    success:
      'bg-[#16865D] hover:bg-[#126F4C] text-white border border-transparent shadow-sm',
  };

  const sizeClasses: Record<PremiumButtonSize, string> = {
    sm: 'min-h-[36px] px-3 py-1.5 text-xs rounded-lg gap-1.5',
    md: 'min-h-[44px] px-4 py-2.5 text-sm rounded-xl gap-2',
    lg: 'min-h-[48px] px-5 py-3 text-sm rounded-xl gap-2.5',
  };

  return (
    <button
      type={type}
      disabled={disabled || loading}
      className={`inline-flex items-center justify-center font-semibold whitespace-nowrap shrink-0 transition-all duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#C6A66B] disabled:opacity-50 disabled:cursor-not-allowed active:scale-[0.99] ${variantClasses[variant]} ${sizeClasses[size]} ${fullWidth ? 'w-full' : ''} ${className}`}
      {...rest}
    >
      {loading ? <Loader2 className="w-4 h-4 animate-spin shrink-0" /> : icon ? <span className="shrink-0">{icon}</span> : null}
      <span>{children}</span>
    </button>
  );
};

// ============================================================================
// 2. PremiumCard
// ============================================================================
export interface PremiumCardProps {
  children: React.ReactNode;
  className?: string;
  tone?: 'default' | 'navy' | 'elevated' | 'subtle';
  padding?: 'none' | 'sm' | 'md' | 'lg';
}

export const PremiumCard: React.FC<PremiumCardProps> = ({
  children,
  className = '',
  tone = 'default',
  padding = 'md',
}) => {
  const tones: Record<NonNullable<PremiumCardProps['tone']>, string> = {
    default:
      'bg-white dark:bg-[#0F1E32] border border-[#E2DFD5] dark:border-[#C6A66B]/20 text-[#172C46] dark:text-[#F8F7F3] shadow-[0_6px_24px_-12px_rgba(15,30,50,0.12)]',
    navy:
      'bg-gradient-to-br from-[#172C46] via-[#0F1E32] to-[#091321] border border-[#C6A66B]/30 text-[#F8F7F3] shadow-[0_14px_34px_-12px_rgba(9,19,33,0.55)]',
    elevated:
      'bg-white dark:bg-[#13253D] border border-[#C6A66B]/25 text-[#172C46] dark:text-[#F8F7F3] shadow-[0_12px_32px_-10px_rgba(15,30,50,0.16)]',
    subtle:
      'bg-[#F8F7F3] dark:bg-[#091321]/70 border border-[#E2DFD5] dark:border-[#C6A66B]/15 text-[#172C46] dark:text-[#F8F7F3]',
  };
  const paddings: Record<NonNullable<PremiumCardProps['padding']>, string> = {
    none: 'p-0',
    sm: 'p-3.5 sm:p-4',
    md: 'p-4 sm:p-6',
    lg: 'p-5 sm:p-7',
  };
  return <div className={`rounded-2xl ${tones[tone]} ${paddings[padding]} ${className}`}>{children}</div>;
};

// ============================================================================
// 3. StatusBadge & TransactionStatus (Sharp Rectangular Financial Tags — zero pills)
// ============================================================================
export type StatusTone = 'success' | 'warning' | 'danger' | 'info' | 'neutral' | 'gold';

export interface StatusBadgeProps {
  label: string;
  tone?: StatusTone;
  icon?: React.ReactNode;
  className?: string;
}

export const StatusBadge: React.FC<StatusBadgeProps> = ({
  label,
  tone = 'neutral',
  icon,
  className = '',
}) => {
  const toneStyles: Record<StatusTone, string> = {
    success: 'bg-[#16865D]/12 text-[#116948] dark:bg-[#16865D]/20 dark:text-[#4ED29F] border-[#16865D]/25',
    warning: 'bg-[#D69A35]/14 text-[#8F6012] dark:bg-[#D69A35]/20 dark:text-[#F2C36B] border-[#D69A35]/30',
    danger: 'bg-[#D64C55]/12 text-[#A62B34] dark:bg-[#D64C55]/20 dark:text-[#F58B92] border-[#D64C55]/25',
    info: 'bg-[#172C46]/10 text-[#172C46] dark:bg-[#38BDF8]/15 dark:text-[#7DD3FC] border-[#172C46]/20 dark:border-[#38BDF8]/30',
    gold: 'bg-[#C6A66B]/18 text-[#7C5F29] dark:bg-[#C6A66B]/20 dark:text-[#D8BD82] border-[#C6A66B]/35',
    neutral: 'bg-[#718096]/12 text-[#4A5568] dark:bg-[#718096]/20 dark:text-[#CBD5E1] border-[#718096]/25',
  };
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border text-[11px] font-bold whitespace-nowrap shrink-0 ${toneStyles[tone]} ${className}`}
    >
      {icon}
      <span>{label}</span>
    </span>
  );
};

export interface TransactionStatusProps {
  status: string;
  lang?: 'ar' | 'en';
}

export const TransactionStatus: React.FC<TransactionStatusProps> = ({ status, lang = 'ar' }) => {
  const norm = String(status || '').toUpperCase();
  if (['POSTED', 'SETTLED', 'COMPLETED', 'CASH_PAID', 'APPROVED'].includes(norm)) {
    return (
      <StatusBadge
        tone="success"
        icon={<CheckCircle2 className="w-3 h-3" />}
        label={lang === 'ar' ? 'مكتملة' : 'Settled'}
      />
    );
  }
  if (['PENDING', 'PROCESSING', 'CREATED', 'IN_REVIEW', 'UNKNOWN'].includes(norm)) {
    return (
      <StatusBadge
        tone="warning"
        icon={<Clock className="w-3 h-3" />}
        label={norm === 'PROCESSING' ? (lang === 'ar' ? 'قيد التنفيذ' : 'Processing') : lang === 'ar' ? 'معلقة' : 'Pending'}
      />
    );
  }
  if (['FAILED', 'REJECTED', 'CANCELLED', 'REVERSED'].includes(norm)) {
    return (
      <StatusBadge
        tone="danger"
        icon={<XCircle className="w-3 h-3" />}
        label={norm === 'REVERSED' ? (lang === 'ar' ? 'مرتجعة' : 'Reversed') : lang === 'ar' ? 'فاشلة' : 'Failed'}
      />
    );
  }
  return <StatusBadge tone="neutral" label={norm || (lang === 'ar' ? 'غير محدد' : 'Unknown')} />;
};

// ============================================================================
// 4. BalanceCard & CurrencyCard
// ============================================================================
export interface BalanceCardProps {
  title: string;
  accountNumber?: string;
  formattedTotal: string;
  formattedAvailable: string;
  formattedPending?: string;
  formattedReserved?: string;
  currency: string;
  hideBalances: boolean;
  onToggleHide: () => void;
  actions?: React.ReactNode;
  lang?: 'ar' | 'en';
  className?: string;
}

export const BalanceCard: React.FC<BalanceCardProps> = ({
  title,
  accountNumber,
  formattedTotal,
  formattedAvailable,
  formattedPending,
  formattedReserved,
  currency,
  hideBalances,
  onToggleHide,
  actions,
  lang = 'ar',
  className = '',
}) => {
  const mask = '••••••';
  return (
    <PremiumCard tone="navy" padding="lg" className={`relative overflow-hidden ${className}`}>
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-24 -left-24 w-64 h-64 rounded-full bg-[#C6A66B]/12 blur-3xl"
      />
      <div className="relative z-10 flex flex-col gap-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-medium text-[#D8BD82] tracking-wide">{title}</p>
            {accountNumber && (
              <p className="mt-1 text-xs font-mono-tabular text-[#F8F7F3]/75" dir="ltr">
                {accountNumber}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onToggleHide}
            aria-label={hideBalances ? (lang === 'ar' ? 'إظهار الرصيد' : 'Show balance') : lang === 'ar' ? 'إخفاء الرصيد' : 'Hide balance'}
            className="min-w-[40px] min-h-[40px] inline-flex items-center justify-center rounded-xl bg-white/10 hover:bg-white/15 border border-white/10 text-[#F8F7F3] transition-colors"
          >
            {hideBalances ? <EyeOff className="w-4 h-4 text-[#D8BD82]" /> : <Eye className="w-4 h-4 text-[#D8BD82]" />}
          </button>
        </div>

        <div>
          <div className="flex items-baseline gap-2.5 flex-wrap">
            <span className="text-3xl sm:text-4xl font-extrabold font-mono-tabular tracking-tight text-white">
              {hideBalances ? mask : formattedTotal}
            </span>
            <span className="text-sm font-bold text-[#D8BD82] uppercase">{currency}</span>
          </div>
          <div className="mt-4 grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-4 border-t border-white/10">
            <div className="rounded-xl bg-white/5 px-3 py-2 border border-white/8">
              <p className="text-[11px] text-[#F8F7F3]/65">{lang === 'ar' ? 'الرصيد المتاح' : 'Available'}</p>
              <p className="mt-0.5 text-sm font-bold font-mono-tabular text-[#4ED29F]">
                {hideBalances ? mask : formattedAvailable}
              </p>
            </div>
            {formattedPending !== undefined && (
              <div className="rounded-xl bg-white/5 px-3 py-2 border border-white/8">
                <p className="text-[11px] text-[#F8F7F3]/65">{lang === 'ar' ? 'رصيد معلق' : 'Pending'}</p>
                <p className="mt-0.5 text-sm font-bold font-mono-tabular text-[#F2C36B]">
                  {hideBalances ? mask : formattedPending}
                </p>
              </div>
            )}
            {formattedReserved !== undefined && (
              <div className="rounded-xl bg-white/5 px-3 py-2 border border-white/8">
                <p className="text-[11px] text-[#F8F7F3]/65">{lang === 'ar' ? 'رصيد محجوز' : 'Reserved'}</p>
                <p className="mt-0.5 text-sm font-bold font-mono-tabular text-[#F8F7F3]/85">
                  {hideBalances ? mask : formattedReserved}
                </p>
              </div>
            )}
          </div>
        </div>

        {actions && <div className="flex flex-wrap items-center gap-2.5 pt-1">{actions}</div>}
      </div>
    </PremiumCard>
  );
};

export interface CurrencyCardProps {
  currency: 'ILS' | 'USD' | 'JOD' | 'EGP';
  label: string;
  symbol: string;
  formattedAvailable: string;
  formattedPending?: string;
  active?: boolean;
  hideBalances?: boolean;
  onSelect?: () => void;
  lang?: 'ar' | 'en';
}

export const CurrencyCard: React.FC<CurrencyCardProps> = ({
  currency,
  label,
  symbol,
  formattedAvailable,
  formattedPending,
  active = false,
  hideBalances = false,
  onSelect,
  lang = 'ar',
}) => {
  return (
    <button
      type="button"
      onClick={onSelect}
      className={`w-full text-start rounded-2xl p-4 border transition-all duration-150 ${
        active
          ? 'bg-[#172C46] text-white border-[#C6A66B] shadow-md dark:bg-[#13253D]'
          : 'bg-white dark:bg-[#0F1E32] text-[#172C46] dark:text-[#F8F7F3] border-[#E2DFD5] dark:border-[#C6A66B]/20 hover:border-[#C6A66B]'
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <div>
          <p className={`text-xs font-semibold ${active ? 'text-[#D8BD82]' : 'text-[#718096] dark:text-[#A0AEC0]'}`}>
            {label}
          </p>
          <p className="mt-0.5 text-sm font-extrabold font-mono-tabular">{currency}</p>
        </div>
        <span
          className={`w-9 h-9 rounded-xl flex items-center justify-center font-bold text-sm font-mono-tabular ${
            active ? 'bg-[#C6A66B] text-[#091321]' : 'bg-[#F5F3ED] dark:bg-[#172C46] text-[#C6A66B]'
          }`}
        >
          {symbol}
        </span>
      </div>
      <p className="mt-3 text-xl font-extrabold font-mono-tabular">
        {hideBalances ? '•••••' : formattedAvailable}
      </p>
      {formattedPending && (
        <p className={`mt-1 text-[11px] font-mono-tabular ${active ? 'text-white/70' : 'text-[#718096] dark:text-[#94A3B8]'}`}>
          {lang === 'ar' ? 'معلق:' : 'Pending:'} {hideBalances ? '•••' : formattedPending}
        </p>
      )}
    </button>
  );
};

// ============================================================================
// 5. TransactionItem
// ============================================================================
export interface TransactionItemProps {
  title: string;
  subtitle?: string;
  reference: string;
  formattedAmount: string;
  currency: string;
  direction: 'IN' | 'OUT' | 'NEUTRAL';
  status: string;
  timestampLabel: string;
  onClick?: () => void;
  lang?: 'ar' | 'en';
}

export const TransactionItem: React.FC<TransactionItemProps> = ({
  title,
  subtitle,
  reference,
  formattedAmount,
  currency,
  direction,
  status,
  timestampLabel,
  onClick,
  lang = 'ar',
}) => {
  const isIncoming = direction === 'IN';
  const isOutgoing = direction === 'OUT';

  return (
    <div
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      onClick={onClick}
      onKeyDown={(e) => {
        if (onClick && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          onClick();
        }
      }}
      className={`flex items-center justify-between gap-3 p-3.5 rounded-xl border border-[#E2DFD5] dark:border-[#C6A66B]/15 bg-white dark:bg-[#0F1E32] ${
        onClick ? 'cursor-pointer hover:border-[#C6A66B] transition-colors' : ''
      }`}
    >
      <div className="flex items-center gap-3 min-w-0">
        <div
          className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
            isIncoming
              ? 'bg-[#16865D]/12 text-[#16865D]'
              : isOutgoing
                ? 'bg-[#D64C55]/12 text-[#D64C55]'
                : 'bg-[#172C46]/10 text-[#172C46] dark:bg-[#C6A66B]/15 dark:text-[#D8BD82]'
          }`}
        >
          {isIncoming ? (
            <ArrowDownLeft className="w-5 h-5" />
          ) : isOutgoing ? (
            <ArrowUpRight className="w-5 h-5" />
          ) : (
            <RefreshCw className="w-4 h-4" />
          )}
        </div>
        <div className="min-w-0">
          <p className="text-sm font-bold text-[#172C46] dark:text-[#F8F7F3] truncate">{title}</p>
          {subtitle && <p className="text-xs text-[#718096] dark:text-[#94A3B8] truncate">{subtitle}</p>}
          <div className="mt-1 flex items-center gap-2 text-[11px] text-[#718096] dark:text-[#94A3B8] flex-wrap">
            <span className="font-mono-tabular">{reference}</span>
            <span>•</span>
            <span>{timestampLabel}</span>
          </div>
        </div>
      </div>

      <div className="flex flex-col items-end gap-1.5 shrink-0">
        <span
          className={`text-sm sm:text-base font-extrabold font-mono-tabular ${
            isIncoming
              ? 'text-[#16865D] dark:text-[#4ED29F]'
              : isOutgoing
                ? 'text-[#D64C55] dark:text-[#F58B92]'
                : 'text-[#172C46] dark:text-[#F8F7F3]'
          }`}
          dir="ltr"
        >
          {isIncoming ? '+' : isOutgoing ? '-' : ''}
          {formattedAmount} {currency}
        </span>
        <TransactionStatus status={status} lang={lang} />
      </div>
    </div>
  );
};

// ============================================================================
// 6. WalletHeader, WalletSidebar & MobileBottomNav
// ============================================================================
export interface NavRouteItem {
  id: string;
  label: string;
  icon: React.ReactNode;
  badgeCount?: number;
}

export interface WalletHeaderProps {
  title: string;
  subtitle?: string;
  avatarText?: string;
  rightSlot?: React.ReactNode;
  className?: string;
}

export const WalletHeader: React.FC<WalletHeaderProps> = ({
  title,
  subtitle,
  avatarText,
  rightSlot,
  className = '',
}) => (
  <div
    className={`flex flex-wrap items-center justify-between gap-3 px-4 sm:px-6 py-4 rounded-2xl bg-white dark:bg-[#0F1E32] border border-[#E2DFD5] dark:border-[#C6A66B]/20 ${className}`}
  >
    <div className="flex items-center gap-3 min-w-0">
      {avatarText && (
        <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-[#172C46] to-[#0F1E32] border border-[#C6A66B]/40 text-[#D8BD82] flex items-center justify-center font-extrabold text-sm shrink-0">
          {avatarText}
        </div>
      )}
      <div className="min-w-0">
        <h1 className="text-base sm:text-lg font-extrabold text-[#172C46] dark:text-[#F8F7F3] truncate">{title}</h1>
        {subtitle && <p className="text-xs text-[#718096] dark:text-[#94A3B8] truncate">{subtitle}</p>}
      </div>
    </div>
    {rightSlot && <div className="flex items-center gap-2 shrink-0 flex-wrap">{rightSlot}</div>}
  </div>
);

export interface WalletSidebarProps {
  items: NavRouteItem[];
  activeId: string;
  onSelect: (id: string) => void;
  footerSlot?: React.ReactNode;
  className?: string;
}

export const WalletSidebar: React.FC<WalletSidebarProps> = ({
  items,
  activeId,
  onSelect,
  footerSlot,
  className = '',
}) => (
  <aside
    className={`hidden lg:flex flex-col w-64 shrink-0 rounded-2xl bg-white dark:bg-[#0F1E32] border border-[#E2DFD5] dark:border-[#C6A66B]/20 p-3 h-fit sticky top-20 ${className}`}
  >
    <nav className="flex flex-col gap-1" aria-label="Wallet Sidebar Navigation">
      {items.map((item) => {
        const isActive = item.id === activeId;
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => onSelect(item.id)}
            className={`w-full min-h-[44px] px-3.5 py-2.5 rounded-xl flex items-center justify-between gap-2 text-sm font-bold whitespace-nowrap transition-colors ${
              isActive
                ? 'bg-[#172C46] text-[#F8F7F3] dark:bg-[#C6A66B] dark:text-[#091321] shadow-sm'
                : 'text-[#172C46] dark:text-[#E2E8F0] hover:bg-[#F5F3ED] dark:hover:bg-[#172C46]/70'
            }`}
          >
            <span className="flex items-center gap-2.5 min-w-0">
              <span className="shrink-0">{item.icon}</span>
              <span className="truncate">{item.label}</span>
            </span>
            {typeof item.badgeCount === 'number' && item.badgeCount > 0 && (
              <span className="px-1.5 py-0.5 rounded-md bg-[#D64C55] text-white text-[10px] font-mono-tabular shrink-0">
                {item.badgeCount > 99 ? '99+' : item.badgeCount}
              </span>
            )}
          </button>
        );
      })}
    </nav>
    {footerSlot && <div className="mt-4 pt-3 border-t border-[#E2DFD5] dark:border-[#C6A66B]/15">{footerSlot}</div>}
  </aside>
);

export interface MobileBottomNavProps {
  items: NavRouteItem[];
  activeId: string;
  onSelect: (id: string) => void;
}

export const MobileBottomNav: React.FC<MobileBottomNavProps> = ({ items, activeId, onSelect }) => {
  const visible = items.slice(0, 5);
  return (
    <nav
      aria-label="Mobile Navigation"
      className="lg:hidden fixed bottom-0 inset-x-0 z-40 bg-white/95 dark:bg-[#091321]/95 backdrop-blur-md border-t border-[#E2DFD5] dark:border-[#C6A66B]/25 pb-safe"
    >
      <div className="grid grid-flow-col auto-cols-fr max-w-xl mx-auto px-1 pt-1">
        {visible.map((item) => {
          const isActive = item.id === activeId;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelect(item.id)}
              className={`relative min-h-[48px] px-1 py-1.5 flex flex-col items-center justify-center gap-1 rounded-xl transition-colors ${
                isActive ? 'text-[#172C46] dark:text-[#D8BD82] font-extrabold' : 'text-[#718096] dark:text-[#94A3B8] font-medium'
              }`}
            >
              <span className="relative">
                {item.icon}
                {typeof item.badgeCount === 'number' && item.badgeCount > 0 && (
                  <span className="absolute -top-1.5 -right-2 px-1 rounded-sm bg-[#D64C55] text-white text-[9px] font-bold font-mono-tabular">
                    {item.badgeCount}
                  </span>
                )}
              </span>
              <span className="text-[10px] leading-tight whitespace-nowrap truncate max-w-full">{item.label}</span>
              {isActive && <span className="w-6 h-0.5 rounded-full bg-[#C6A66B]" />}
            </button>
          );
        })}
      </div>
    </nav>
  );
};

// ============================================================================
// 7. PageHeader
// ============================================================================
export interface PageHeaderProps {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
  className?: string;
}

export const PageHeader: React.FC<PageHeaderProps> = ({ title, subtitle, actions, className = '' }) => (
  <div className={`flex flex-wrap items-center justify-between gap-3 ${className}`}>
    <div>
      <h2 className="text-lg sm:text-xl font-extrabold text-[#172C46] dark:text-[#F8F7F3]">{title}</h2>
      {subtitle && <p className="mt-0.5 text-xs sm:text-sm text-[#718096] dark:text-[#94A3B8]">{subtitle}</p>}
    </div>
    {actions && <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>}
  </div>
);

// ============================================================================
// 8. PremiumModal & ConfirmationDialog
// ============================================================================
export interface PremiumModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  size?: 'sm' | 'md' | 'lg' | 'xl';
}

export const PremiumModal: React.FC<PremiumModalProps> = ({
  open,
  onClose,
  title,
  subtitle,
  children,
  footer,
  size = 'md',
}) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const sizeClass: Record<NonNullable<PremiumModalProps['size']>, string> = {
    sm: 'max-w-md',
    md: 'max-w-lg',
    lg: 'max-w-2xl',
    xl: 'max-w-4xl',
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#091321]/70 backdrop-blur-sm animate-rukn-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`w-full ${sizeClass[size]} rounded-2xl bg-white dark:bg-[#0F1E32] border border-[#E2DFD5] dark:border-[#C6A66B]/25 shadow-2xl overflow-hidden animate-rukn-modal max-h-[90vh] flex flex-col`}
      >
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-[#E2DFD5] dark:border-[#C6A66B]/15">
          <div>
            <h3 className="text-base sm:text-lg font-extrabold text-[#172C46] dark:text-[#F8F7F3]">{title}</h3>
            {subtitle && <p className="mt-0.5 text-xs text-[#718096] dark:text-[#94A3B8]">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-lg text-[#718096] hover:text-[#172C46] dark:hover:text-white hover:bg-[#F5F3ED] dark:hover:bg-[#172C46]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-5 overflow-y-auto">{children}</div>
        {footer && (
          <div className="px-5 py-3.5 border-t border-[#E2DFD5] dark:border-[#C6A66B]/15 bg-[#F8F7F3] dark:bg-[#091321]/50 flex flex-wrap items-center justify-end gap-2.5">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
};

export interface ConfirmationDialogProps {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  loading?: boolean;
}

export const ConfirmationDialog: React.FC<ConfirmationDialogProps> = ({
  open,
  onClose,
  onConfirm,
  title,
  message,
  confirmLabel = 'تأكيد',
  cancelLabel = 'إلغاء',
  danger = false,
  loading = false,
}) => (
  <PremiumModal
    open={open}
    onClose={onClose}
    title={title}
    size="sm"
    footer={
      <>
        <PremiumButton variant="outline" size="sm" onClick={onClose} disabled={loading}>
          {cancelLabel}
        </PremiumButton>
        <PremiumButton variant={danger ? 'danger' : 'primary'} size="sm" onClick={onConfirm} loading={loading}>
          {confirmLabel}
        </PremiumButton>
      </>
    }
  >
    <div className="flex items-start gap-3">
      <div
        className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
          danger ? 'bg-[#D64C55]/15 text-[#D64C55]' : 'bg-[#C6A66B]/20 text-[#C6A66B]'
        }`}
      >
        <AlertTriangle className="w-5 h-5" />
      </div>
      <p className="text-sm text-[#172C46] dark:text-[#E2E8F0] leading-relaxed">{message}</p>
    </div>
  </PremiumModal>
);

// ============================================================================
// 9. ToastNotification
// ============================================================================
export type ToastTone = 'success' | 'error' | 'warning' | 'info';

export interface ToastItem {
  id: string;
  title: string;
  message?: string;
  tone: ToastTone;
}

export const ToastNotification: React.FC<{ toast: ToastItem; onDismiss: (id: string) => void }> = ({
  toast,
  onDismiss,
}) => {
  const toneStyles: Record<ToastTone, string> = {
    success: 'border-[#16865D]/40 bg-white dark:bg-[#0F1E32] text-[#172C46] dark:text-[#F8F7F3]',
    error: 'border-[#D64C55]/45 bg-white dark:bg-[#0F1E32] text-[#172C46] dark:text-[#F8F7F3]',
    warning: 'border-[#D69A35]/45 bg-white dark:bg-[#0F1E32] text-[#172C46] dark:text-[#F8F7F3]',
    info: 'border-[#C6A66B]/45 bg-white dark:bg-[#0F1E32] text-[#172C46] dark:text-[#F8F7F3]',
  };
  const icon =
    toast.tone === 'success' ? (
      <CheckCircle2 className="w-5 h-5 text-[#16865D] shrink-0" />
    ) : toast.tone === 'error' ? (
      <XCircle className="w-5 h-5 text-[#D64C55] shrink-0" />
    ) : toast.tone === 'warning' ? (
      <AlertTriangle className="w-5 h-5 text-[#D69A35] shrink-0" />
    ) : (
      <ShieldCheck className="w-5 h-5 text-[#C6A66B] shrink-0" />
    );

  return (
    <div
      role="alert"
      className={`pointer-events-auto flex items-start gap-3 p-3.5 rounded-xl border shadow-xl max-w-sm w-full animate-rukn-enter ${toneStyles[toast.tone]}`}
    >
      {icon}
      <div className="min-w-0 flex-1">
        <p className="text-xs sm:text-sm font-bold">{toast.title}</p>
        {toast.message && <p className="mt-0.5 text-xs text-[#718096] dark:text-[#94A3B8]">{toast.message}</p>}
      </div>
      <button
        type="button"
        onClick={() => onDismiss(toast.id)}
        aria-label="Dismiss notification"
        className="text-[#718096] hover:text-[#172C46] dark:hover:text-white"
      >
        <X className="w-4 h-4" />
      </button>
    </div>
  );
};

// ============================================================================
// 10. EmptyState, LoadingSkeleton, ErrorState
// ============================================================================
export const EmptyState: React.FC<{
  icon?: React.ReactNode;
  title: string;
  description?: string;
  action?: React.ReactNode;
  className?: string;
}> = ({ icon, title, description, action, className = '' }) => (
  <div
    className={`flex flex-col items-center justify-center text-center p-8 rounded-2xl border border-dashed border-[#E2DFD5] dark:border-[#C6A66B]/25 bg-[#F8F7F3]/60 dark:bg-[#091321]/40 ${className}`}
  >
    {icon && (
      <div className="w-12 h-12 rounded-2xl bg-[#172C46]/8 dark:bg-[#C6A66B]/15 text-[#C6A66B] flex items-center justify-center mb-3">
        {icon}
      </div>
    )}
    <h3 className="text-sm sm:text-base font-bold text-[#172C46] dark:text-[#F8F7F3]">{title}</h3>
    {description && <p className="mt-1 text-xs sm:text-sm text-[#718096] dark:text-[#94A3B8] max-w-md">{description}</p>}
    {action && <div className="mt-4">{action}</div>}
  </div>
);

export const LoadingSkeleton: React.FC<{ lines?: number; height?: string; className?: string }> = ({
  lines = 3,
  height = 'h-4',
  className = '',
}) => (
  <div className={`space-y-3 ${className}`} aria-busy="true" aria-label="Loading">
    {Array.from({ length: lines }).map((_, idx) => (
      <div
        key={idx}
        className={`${height} rounded-lg bg-[#E2DFD5]/70 dark:bg-[#172C46]/70 ${idx === lines - 1 ? 'w-2/3' : 'w-full'}`}
      />
    ))}
  </div>
);

export const ErrorState: React.FC<{
  title: string;
  message: string;
  onRetry?: () => void;
  retryLabel?: string;
  className?: string;
}> = ({ title, message, onRetry, retryLabel = 'إعادة المحاولة', className = '' }) => (
  <div
    role="alert"
    className={`flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 rounded-2xl border border-[#D64C55]/35 bg-[#D64C55]/8 dark:bg-[#D64C55]/15 ${className}`}
  >
    <div className="flex items-start gap-3">
      <AlertTriangle className="w-5 h-5 text-[#D64C55] shrink-0 mt-0.5" />
      <div>
        <h4 className="text-sm font-bold text-[#A62B34] dark:text-[#F58B92]">{title}</h4>
        <p className="mt-0.5 text-xs text-[#172C46] dark:text-[#E2E8F0]">{message}</p>
      </div>
    </div>
    {onRetry && (
      <PremiumButton variant="outline" size="sm" onClick={onRetry} icon={<RefreshCw className="w-3.5 h-3.5" />}>
        {retryLabel}
      </PremiumButton>
    )}
  </div>
);

// ============================================================================
// 11. SearchBar, FilterPanel, CurrencySelector
// ============================================================================
export const SearchBar: React.FC<{
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
}> = ({ value, onChange, placeholder = 'بحث...', className = '' }) => (
  <div className={`relative ${className}`}>
    <Search className="w-4 h-4 text-[#718096] absolute top-1/2 -translate-y-1/2 right-3.5 pointer-events-none" />
    <input
      type="search"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      className="w-full min-h-[44px] pr-10 pl-3.5 py-2 rounded-xl border border-[#E2DFD5] dark:border-[#C6A66B]/25 bg-white dark:bg-[#091321] text-sm text-[#172C46] dark:text-[#F8F7F3] placeholder:text-[#718096] focus:outline-none focus:ring-2 focus:ring-[#C6A66B]"
    />
  </div>
);

export const FilterPanel: React.FC<{
  title?: string;
  children: React.ReactNode;
  className?: string;
}> = ({ title, children, className = '' }) => (
  <div
    className={`p-3.5 rounded-2xl border border-[#E2DFD5] dark:border-[#C6A66B]/20 bg-[#F8F7F3] dark:bg-[#091321]/70 ${className}`}
  >
    {title && (
      <div className="flex items-center gap-2 mb-3 text-xs font-bold text-[#718096] dark:text-[#D8BD82]">
        <Filter className="w-3.5 h-3.5" />
        <span>{title}</span>
      </div>
    )}
    <div className="flex flex-wrap items-center gap-2.5">{children}</div>
  </div>
);

export const CurrencySelector: React.FC<{
  value: 'ILS' | 'USD' | 'JOD' | 'EGP';
  onChange: (currency: 'ILS' | 'USD' | 'JOD' | 'EGP') => void;
  currencies?: Array<'ILS' | 'USD' | 'JOD' | 'EGP'>;
  className?: string;
}> = ({ value, onChange, currencies = ['ILS', 'USD', 'JOD', 'EGP'], className = '' }) => {
  const labels: Record<'ILS' | 'USD' | 'JOD' | 'EGP', string> = {
    ILS: 'ILS (₪)',
    USD: 'USD ($)',
    JOD: 'JOD (د.أ)',
    EGP: 'EGP (ج.م)',
  };
  return (
    <div
      role="group"
      aria-label="Currency Selector"
      className={`inline-flex items-center p-1 rounded-xl bg-[#EEF1F5] dark:bg-[#091321] border border-[#E2DFD5] dark:border-[#C6A66B]/20 ${className}`}
    >
      {currencies.map((cur) => {
        const active = value === cur;
        return (
          <button
            key={cur}
            type="button"
            onClick={() => onChange(cur)}
            className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-bold font-mono-tabular whitespace-nowrap transition-colors ${
              active
                ? 'bg-[#172C46] text-white dark:bg-[#C6A66B] dark:text-[#091321] shadow-sm'
                : 'text-[#718096] dark:text-[#CBD5E1] hover:text-[#172C46] dark:hover:text-white'
            }`}
          >
            {labels[cur]}
          </button>
        );
      })}
    </div>
  );
};

// ============================================================================
// 12. SecurePinInput
// ============================================================================
export const SecurePinInput: React.FC<{
  value: string;
  onChange: (pin: string) => void;
  length?: number;
  label?: string;
  disabled?: boolean;
}> = ({ value, onChange, length = 4, label, disabled = false }) => {
  const refs = useRef<Array<HTMLInputElement | null>>([]);
  const digits = Array.from({ length }, (_, idx) => value[idx] || '');

  const handleDigit = (idx: number, raw: string) => {
    const clean = raw.replace(/\D/g, '').slice(-1);
    const arr = [...digits];
    arr[idx] = clean;
    onChange(arr.join(''));
    if (clean && idx < length - 1) {
      refs.current[idx + 1]?.focus();
    }
  };

  return (
    <div>
      {label && <label className="block text-xs font-bold text-[#172C46] dark:text-[#F8F7F3] mb-2">{label}</label>}
      <div className="flex items-center justify-center gap-2.5" dir="ltr">
        {digits.map((digit, idx) => (
          <input
            key={idx}
            ref={(el) => {
              refs.current[idx] = el;
            }}
            type="password"
            inputMode="numeric"
            maxLength={1}
            disabled={disabled}
            value={digit}
            aria-label={`PIN digit ${idx + 1}`}
            onChange={(e) => handleDigit(idx, e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Backspace' && !digit && idx > 0) {
                refs.current[idx - 1]?.focus();
              }
            }}
            className="w-12 h-12 text-center text-lg font-extrabold font-mono-tabular rounded-xl border border-[#E2DFD5] dark:border-[#C6A66B]/30 bg-white dark:bg-[#091321] text-[#172C46] dark:text-[#F8F7F3] focus:outline-none focus:ring-2 focus:ring-[#C6A66B]"
          />
        ))}
      </div>
    </div>
  );
};

// ============================================================================
// 13. ReceiptCard
// ============================================================================
export interface ReceiptCardProps {
  title: string;
  reference: string;
  amount: string;
  currency: string;
  status: string;
  rows: Array<{ label: string; value: string; mono?: boolean }>;
  onCopyReference?: () => void;
  onShare?: () => void;
  onPrint?: () => void;
  lang?: 'ar' | 'en';
}

export const ReceiptCard: React.FC<ReceiptCardProps> = ({
  title,
  reference,
  amount,
  currency,
  status,
  rows,
  onCopyReference,
  onShare,
  onPrint,
  lang = 'ar',
}) => {
  const [copied, setCopied] = useState(false);

  return (
    <PremiumCard tone="elevated" padding="md" className="space-y-4">
      <div className="flex items-start justify-between gap-3 border-b border-[#E2DFD5] dark:border-[#C6A66B]/15 pb-3.5">
        <div>
          <p className="text-xs font-semibold text-[#C6A66B]">{title}</p>
          <p className="mt-1 text-2xl font-extrabold font-mono-tabular text-[#172C46] dark:text-[#F8F7F3]" dir="ltr">
            {amount} {currency}
          </p>
        </div>
        <TransactionStatus status={status} lang={lang} />
      </div>

      <div className="space-y-2 text-xs sm:text-sm">
        <div className="flex items-center justify-between gap-2 py-1.5 border-b border-dashed border-[#E2DFD5] dark:border-[#C6A66B]/15">
          <span className="text-[#718096] dark:text-[#94A3B8]">{lang === 'ar' ? 'مرجع العملية' : 'Reference'}</span>
          <div className="flex items-center gap-1.5">
            <span className="font-mono-tabular font-bold">{reference}</span>
            {onCopyReference && (
              <button
                type="button"
                onClick={() => {
                  onCopyReference();
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1800);
                }}
                className="p-1 rounded-md hover:bg-[#F5F3ED] dark:hover:bg-[#172C46] text-[#C6A66B]"
                aria-label="Copy reference"
              >
                {copied ? <CheckCircle2 className="w-3.5 h-3.5 text-[#16865D]" /> : <Copy className="w-3.5 h-3.5" />}
              </button>
            )}
          </div>
        </div>
        {rows.map((r, i) => (
          <div key={i} className="flex items-center justify-between gap-3 py-1">
            <span className="text-[#718096] dark:text-[#94A3B8]">{r.label}</span>
            <span className={`font-semibold text-end ${r.mono ? 'font-mono-tabular' : ''}`}>{r.value}</span>
          </div>
        ))}
      </div>

      {(onShare || onPrint) && (
        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#E2DFD5] dark:border-[#C6A66B]/15 no-print">
          {onShare && (
            <PremiumButton variant="outline" size="sm" onClick={onShare} icon={<Share2 className="w-3.5 h-3.5" />}>
              {lang === 'ar' ? 'مشاركة الإيصال' : 'Share Receipt'}
            </PremiumButton>
          )}
          {onPrint && (
            <PremiumButton variant="secondary" size="sm" onClick={onPrint} icon={<Printer className="w-3.5 h-3.5" />}>
              {lang === 'ar' ? 'طباعة' : 'Print'}
            </PremiumButton>
          )}
        </div>
      )}
    </PremiumCard>
  );
};

// Re-export directional icons for convenience
export { ChevronLeft, ChevronRight };
