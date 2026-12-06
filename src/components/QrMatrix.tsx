import React from 'react';
import { Copy, ShieldCheck } from 'lucide-react';
import { KycStatus } from '../lib/ledgerEngine';

interface QrMatrixSvgProps {
  value: string;
  size?: number;
  className?: string;
}

/**
 * Deterministic crisp vector QR-like matrix for account/invoice identifiers.
 * Uses 21x21 modules with standard 7x7 finder patterns in 3 corners + FNV-1a seeded data matrix.
 */
export const QrMatrixSvg: React.FC<QrMatrixSvgProps> = ({ value, size = 148, className = '' }) => {
  const gridSize = 21;

  const isFinderCell = (r: number, c: number, originR: number, originC: number) => {
    const dr = r - originR;
    const dc = c - originC;
    if (dr < 0 || dr >= 7 || dc < 0 || dc >= 7) return null;
    const onBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6;
    const inCenter = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
    return onBorder || inCenter;
  };

  // Deterministic 32-bit FNV-1a hash seeded per cell
  const baseHash = (() => {
    let h = 2166136261;
    for (let i = 0; i < value.length; i++) {
      h ^= value.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  })();

  const cells: Array<{ r: number; c: number }> = [];
  for (let r = 0; r < gridSize; r++) {
    for (let c = 0; c < gridSize; c++) {
      const fTopLeft = isFinderCell(r, c, 0, 0);
      const fTopRight = isFinderCell(r, c, 0, gridSize - 7);
      const fBottomLeft = isFinderCell(r, c, gridSize - 7, 0);

      if (fTopLeft !== null) {
        if (fTopLeft) cells.push({ r, c });
        continue;
      }
      if (fTopRight !== null) {
        if (fTopRight) cells.push({ r, c });
        continue;
      }
      if (fBottomLeft !== null) {
        if (fBottomLeft) cells.push({ r, c });
        continue;
      }

      // Quiet separator zones around finders
      if (
        (r === 7 && c <= 7) ||
        (c === 7 && r <= 7) ||
        (r === 7 && c >= gridSize - 8) ||
        (c === gridSize - 8 && r <= 7) ||
        (r === gridSize - 8 && c <= 7) ||
        (c === 7 && r >= gridSize - 8)
      ) {
        continue;
      }

      // Timing strips
      if (r === 6 || c === 6) {
        if ((r + c) % 2 === 0) cells.push({ r, c });
        continue;
      }

      let cellHash = baseHash ^ ((r + 1) * 73856093) ^ ((c + 1) * 19349663);
      cellHash = Math.imul(cellHash ^ (cellHash >>> 13), 1274126177) >>> 0;
      if (cellHash % 10 < 5) {
        cells.push({ r, c });
      }
    }
  }

  return (
    <div
      className={`inline-flex items-center justify-center bg-white p-2.5 rounded-xl border border-[#172C46]/15 shadow-xs ${className}`}
    >
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${gridSize} ${gridSize}`}
        role="img"
        aria-label={`QR ${value}`}
        shapeRendering="crispEdges"
      >
        <rect width={gridSize} height={gridSize} fill="#FFFFFF" />
        {cells.map((cell) => (
          <rect
            key={`${cell.r}-${cell.c}`}
            x={cell.c}
            y={cell.r}
            width={1}
            height={1}
            fill="#172C46"
          />
        ))}
      </svg>
    </div>
  );
};

interface RuknDigitalCardProps {
  displayName: string;
  accountNumber: string;
  walletNumber: string;
  kycStatus: KycStatus;
  onCopy?: (val: string, label: string) => void;
}

export const RuknDigitalCard: React.FC<RuknDigitalCardProps> = ({
  displayName,
  accountNumber,
  walletNumber,
  kycStatus,
  onCopy,
}) => {
  return (
    <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-[#0F1E32] via-[#172C46] to-[#1D395C] text-white p-6 border border-[#C6A66B]/35 shadow-lg">
      <div className="relative z-10 flex flex-col sm:flex-row items-center sm:items-stretch justify-between gap-6">
        <div className="flex-1 flex flex-col justify-between space-y-5 w-full">
          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="text-[11px] uppercase tracking-[0.2em] text-[#C6A66B] font-bold">
                RUKN SOVEREIGN DIGITAL CARD
              </div>
              <div className="text-lg font-bold mt-1">{displayName}</div>
            </div>
            <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-300">
              <ShieldCheck className="w-4 h-4 text-[#C6A66B]" />
              <span>{kycStatus}</span>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs pt-2 border-t border-white/10">
            <div className="bg-white/5 rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-2">
              <div>
                <div className="text-[10px] text-white/60">رقم الحساب</div>
                <div className="font-mono-tabular font-bold text-sm mt-0.5">{accountNumber}</div>
              </div>
              {onCopy && (
                <button
                  onClick={() => onCopy(accountNumber, 'رقم الحساب')}
                  className="p-1.5 rounded-lg hover:bg-white/10 text-[#C6A66B]"
                  title="نسخ رقم الحساب"
                >
                  <Copy className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
            <div className="bg-white/5 rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-2">
              <div>
                <div className="text-[10px] text-white/60">رقم المحفظة</div>
                <div className="font-mono-tabular font-bold text-sm mt-0.5">{walletNumber}</div>
              </div>
              {onCopy && (
                <button
                  onClick={() => onCopy(walletNumber, 'رقم المحفظة')}
                  className="p-1.5 rounded-lg hover:bg-white/10 text-[#C6A66B]"
                  title="نسخ رقم المحفظة"
                >
                  <Copy className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-col items-center gap-2 shrink-0">
          <QrMatrixSvg value={`RUKN:${accountNumber}:${walletNumber}`} size={118} />
          <span className="text-[10px] text-[#C6A66B] font-mono-tabular">
            امسح للاستلام الفوري
          </span>
        </div>
      </div>
    </div>
  );
};
