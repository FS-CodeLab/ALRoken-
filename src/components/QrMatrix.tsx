import React, { useMemo } from 'react';
import QRCode from 'qrcode';
import { Copy, ShieldCheck } from 'lucide-react';
import { KycStatus } from '../lib/ledgerEngine';

interface QrMatrixSvgProps {
  value: string;
  size?: number;
  className?: string;
}

/**
 * Real ISO/IEC 18004 QR Code vector matrix powered by `qrcode`.
 * Every generated QR scans cleanly via camera scanner (jsqr) or smartphone cameras.
 */
export const QrMatrixSvg: React.FC<QrMatrixSvgProps> = ({ value, size = 148, className = '' }) => {
  const { modulesSize, rects } = useMemo(() => {
    const safeVal = String(value || 'RUKN-WALLET').slice(0, 300);
    const qr = QRCode.create(safeVal, { errorCorrectionLevel: 'M' });
    const count = qr.modules.size;
    const data = qr.modules.data;
    const cells: Array<{ r: number; c: number }> = [];
    for (let r = 0; r < count; r++) {
      for (let c = 0; c < count; c++) {
        if (data[r * count + c]) {
          cells.push({ r, c });
        }
      }
    }
    return { modulesSize: count, rects: cells };
  }, [value]);

  const quietZone = 2;
  const vbSize = modulesSize + quietZone * 2;

  return (
    <div
      className={`inline-flex items-center justify-center bg-white p-2.5 rounded-xl border border-[#172C46]/15 shadow-xs ${className}`}
    >
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${vbSize} ${vbSize}`}
        role="img"
        aria-label={`QR ${value}`}
        shapeRendering="crispEdges"
      >
        <rect width={vbSize} height={vbSize} fill="#FFFFFF" />
        {rects.map((cell) => (
          <rect
            key={`${cell.r}-${cell.c}`}
            x={cell.c + quietZone}
            y={cell.r + quietZone}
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
