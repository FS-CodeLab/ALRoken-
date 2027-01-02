import React, { useState } from 'react';

export interface NabdLogoProps {
  variant?: 'horizontal' | 'circular' | 'icon';
  size?: 'sm' | 'md' | 'lg';
  inverted?: boolean;
  className?: string;
}

const EMBLEM_SRC = '/src/assets/images/nabd_cash_emblem_1798895307811.jpg';

const SIZE_MAP = {
  sm: { box: 'w-8 h-8', text: 'text-sm', sub: 'text-[10px]' },
  md: { box: 'w-10 h-10', text: 'text-lg', sub: 'text-[11px]' },
  lg: { box: 'w-16 h-16', text: 'text-2xl', sub: 'text-xs' },
};

export const NabdLogo: React.FC<NabdLogoProps> = ({
  variant = 'horizontal',
  size = 'md',
  inverted = false,
  className = '',
}) => {
  const [imgFailed, setImgFailed] = useState(false);
  const sz = SIZE_MAP[size];

  const emblem = imgFailed ? (
    <div
      className={`${sz.box} shrink-0 ${
        variant === 'circular' ? 'rounded-full' : 'rounded-xl'
      } bg-gradient-to-br from-[#0EA5E9] via-[#1D4ED8] to-[#0F2942] flex items-center justify-center shadow-sm`}
    >
      <svg viewBox="0 0 36 36" className="w-2/3 h-2/3 text-white" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round">
        <path d="M4 18h6l3-8 5 16 4-10 2.5 2H32" />
      </svg>
    </div>
  ) : (
    <img
      src={EMBLEM_SRC}
      alt="NABD CASH – نبض كاش"
      onError={() => setImgFailed(true)}
      className={`${sz.box} shrink-0 object-cover ${
        variant === 'circular' ? 'rounded-full' : 'rounded-xl'
      } ring-1 ${inverted ? 'ring-white/25' : 'ring-[#0EA5E9]/25'} shadow-sm`}
    />
  );

  if (variant === 'icon' || variant === 'circular') {
    return <span className={`inline-flex items-center justify-center ${className}`}>{emblem}</span>;
  }

  return (
    <span className={`inline-flex items-center gap-2.5 whitespace-nowrap shrink-0 ${className}`}>
      {emblem}
      <span className="flex flex-col leading-tight text-start">
        <span
          className={`${sz.text} font-extrabold tracking-tight ${
            inverted ? 'text-white' : 'text-[#0F2942] dark:text-white'
          }`}
        >
          NABD <span className={inverted ? 'text-[#7DD3FC]' : 'text-[#0EA5E9]'}>CASH</span>
        </span>
        {size !== 'sm' && (
          <span
            className={`${sz.sub} font-semibold ${
              inverted ? 'text-white/75' : 'text-[#64748B] dark:text-slate-300'
            }`}
          >
            نبض كاش
          </span>
        )}
      </span>
    </span>
  );
};
