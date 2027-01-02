import React from 'react';

export interface NabdLogoProps {
  variant?: 'horizontal' | 'circular' | 'icon';
  size?: 'sm' | 'md' | 'lg' | 'xl';
  inverted?: boolean;
  className?: string;
}

export const NABD_OFFICIAL_LOGO_URL =
  '/assets/aistudio/57057648-4e48-483b-a9a9-7118a9d07e13_031836c8.png';

export const NABD_VIRTUAL_CARD_ART_URL =
  '/assets/aistudio/c22f5d63-fe5d-4ecd-a3a7-ba09f5f58498_985f8f6e.webp';

export const NABD_MOBILE_MOCKUP_URL = '/assets/aistudio/images_7e8de813.jpg';

const SIZE_MAP = {
  sm: { box: 'w-8 h-8', text: 'text-sm', sub: 'text-[10px]' },
  md: { box: 'w-10 h-10', text: 'text-lg', sub: 'text-[11px]' },
  lg: { box: 'w-14 h-14', text: 'text-2xl', sub: 'text-xs' },
  xl: { box: 'w-20 h-20', text: 'text-3xl', sub: 'text-sm' },
};

export const NabdLogo: React.FC<NabdLogoProps> = ({
  variant = 'horizontal',
  size = 'md',
  inverted = false,
  className = '',
}) => {
  const sz = SIZE_MAP[size];

  const emblem = (
    <span
      className={`${sz.box} shrink-0 inline-flex items-center justify-center overflow-hidden ${
        variant === 'circular' ? 'rounded-full' : 'rounded-2xl'
      } bg-white p-0.5 shadow-sm ring-1 ${
        inverted ? 'ring-white/40' : 'ring-[#7C3AED]/20'
      }`}
    >
      <img
        src={NABD_OFFICIAL_LOGO_URL}
        alt="NABD CASH – نبض كاش"
        className="w-full h-full object-contain"
      />
    </span>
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
            inverted ? 'text-white' : 'text-[#2E1065] dark:text-white'
          }`}
        >
          NABD <span className={inverted ? 'text-[#7DD3FC]' : 'text-[#0EA5E9]'}>CASH</span>
        </span>
        {size !== 'sm' && (
          <span
            className={`${sz.sub} font-bold ${
              inverted ? 'text-purple-100/90' : 'text-[#6D28D9] dark:text-sky-300'
            }`}
          >
            نبض كاش
          </span>
        )}
      </span>
    </span>
  );
};
