import React, { useCallback, useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import {
  Camera,
  CheckCircle2,
  FlipHorizontal,
  ImageUp,
  Keyboard,
  QrCode,
  X,
} from 'lucide-react';
import { ParsedQrPayload, parseScannedQrPayload } from '../lib/qrPayload';

interface QrCameraScannerModalProps {
  open: boolean;
  title?: string;
  subtitle?: string;
  onClose: () => void;
  onDetected: (parsed: ParsedQrPayload) => void;
}

export const QrCameraScannerModal: React.FC<QrCameraScannerModalProps> = ({
  open,
  title = 'ماسح رمز QR بالكاميرا',
  subtitle = 'وجّه الكاميرا نحو رمز محفظة المستفيد أو التاجر أو طلب الدفع',
  onClose,
  onDetected,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);

  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [cameraState, setCameraState] = useState<'INITIALIZING' | 'ACTIVE' | 'DENIED' | 'UNSUPPORTED'>('INITIALIZING');
  const [cameraError, setCameraError] = useState('');
  const [manualInput, setManualInput] = useState('');
  const [detectedText, setDetectedText] = useState('');

  const stopCamera = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const handleDecodedValue = useCallback(
    (rawVal: string) => {
      try {
        const parsed = parseScannedQrPayload(rawVal);
        setDetectedText(rawVal);
        stopCamera();
        setTimeout(() => {
          onDetected(parsed);
          onClose();
        }, 280);
      } catch (err) {
        setCameraError(err instanceof Error ? err.message : 'رمز QR غير صالح');
      }
    },
    [onClose, onDetected, stopCamera]
  );

  useEffect(() => {
    if (!open) {
      stopCamera();
      return;
    }

    setDetectedText('');
    setCameraError('');
    setManualInput('');

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setCameraState('UNSUPPORTED');
      setCameraError('المتصفح الحالي لا يدعم الوصول المباشر للكاميرا — يمكنك رفع صورة رمز QR أو إدخال الرمز يدوياً.');
      return;
    }

    let cancelled = false;
    setCameraState('INITIALIZING');

    navigator.mediaDevices
      .getUserMedia({
        video: { facingMode: { ideal: facingMode }, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      })
      .then((stream) => {
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        setCameraState('ACTIVE');
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play().catch(() => undefined);
        }

        const scanFrame = () => {
          if (cancelled) return;
          const video = videoRef.current;
          const canvas = canvasRef.current;
          if (video && canvas && video.readyState >= HTMLMediaElement.HAVE_ENOUGH_DATA) {
            const w = video.videoWidth || 640;
            const h = video.videoHeight || 480;
            if (canvas.width !== w || canvas.height !== h) {
              canvas.width = w;
              canvas.height = h;
            }
            const ctx = canvas.getContext('2d', { willReadFrequently: true });
            if (ctx) {
              ctx.drawImage(video, 0, 0, w, h);
              const imgData = ctx.getImageData(0, 0, w, h);
              const code = jsQR(imgData.data, imgData.width, imgData.height, {
                inversionAttempts: 'attemptBoth',
              });
              if (code && code.data) {
                handleDecodedValue(code.data);
                return;
              }
            }
          }
          rafRef.current = requestAnimationFrame(scanFrame);
        };

        rafRef.current = requestAnimationFrame(scanFrame);
      })
      .catch((err) => {
        if (cancelled) return;
        setCameraState('DENIED');
        const msg = err instanceof Error ? err.message : '';
        setCameraError(
          msg.toLowerCase().includes('denied') || msg.toLowerCase().includes('permission')
            ? 'تم رفض إذن الكاميرا. فعّل صلاحية الكاميرا من إعدادات المتصفح أو ارفع صورة رمز QR من جهازك.'
            : 'تعذر تشغيل الكاميرا حالياً — يمكنك رفع صورة رمز QR من المعرض أو لصق الرمز يدوياً.'
        );
      });

    return () => {
      cancelled = true;
      stopCamera();
    };
  }, [open, facingMode, handleDecodedValue, stopCamera]);

  const handleImageFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setCameraError('');
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.drawImage(img, 0, 0);
        const imageData = ctx.getImageData(0, 0, img.width, img.height);
        const decoded = jsQR(imageData.data, imageData.width, imageData.height, {
          inversionAttempts: 'attemptBoth',
        });
        if (!decoded?.data) {
          setCameraError('لم يتم العثور على رمز QR واضح داخل الصورة المرفوعة — يرجى تجربة صورة أوضح.');
          return;
        }
        handleDecodedValue(decoded.data);
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  };

  if (!open) return null;

  return (
    <div
      dir="rtl"
      role="dialog"
      aria-modal="true"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#07111E]/80 backdrop-blur-sm"
    >
      <div className="w-full max-w-lg rounded-2xl bg-white dark:bg-[#0F1E32] border border-[#C6A66B]/40 shadow-2xl overflow-hidden text-[#172C46] dark:text-slate-100">
        {/* Header */}
        <div className="bg-gradient-to-r from-[#0F1E32] to-[#172C46] text-white px-5 py-4 flex items-center justify-between gap-3 border-b border-[#C6A66B]/30">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#C6A66B]/20 border border-[#C6A66B]/50 flex items-center justify-center text-[#C6A66B]">
              <QrCode className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-extrabold">{title}</h3>
              <p className="text-[11px] text-white/75">{subtitle}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center"
            aria-label="إغلاق الماسح"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {/* Camera Viewfinder */}
          <div className="relative rounded-2xl overflow-hidden bg-[#091321] aspect-[4/3] flex items-center justify-center border border-[#172C46]/25">
            <video
              ref={videoRef}
              playsInline
              muted
              className={`w-full h-full object-cover ${cameraState === 'ACTIVE' ? 'opacity-100' : 'opacity-20'}`}
            />
            <canvas ref={canvasRef} className="hidden" />

            {/* Reticle overlay */}
            {cameraState === 'ACTIVE' && !detectedText && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <div className="w-52 h-52 rounded-2xl border-2 border-[#C6A66B] shadow-[0_0_0_9999px_rgba(9,19,33,0.45)] relative">
                  <div className="absolute -top-0.5 -right-0.5 w-6 h-6 border-t-4 border-r-4 border-[#34D399] rounded-tr-lg" />
                  <div className="absolute -top-0.5 -left-0.5 w-6 h-6 border-t-4 border-l-4 border-[#34D399] rounded-tl-lg" />
                  <div className="absolute -bottom-0.5 -right-0.5 w-6 h-6 border-b-4 border-r-4 border-[#34D399] rounded-br-lg" />
                  <div className="absolute -bottom-0.5 -left-0.5 w-6 h-6 border-b-4 border-l-4 border-[#34D399] rounded-bl-lg" />
                </div>
              </div>
            )}

            {cameraState === 'INITIALIZING' && (
              <div className="absolute inset-0 flex flex-col items-center justify-center text-white/85 text-xs gap-2">
                <Camera className="w-8 h-8 text-[#C6A66B]" />
                <span>جاري تهيئة الكاميرا المباشرة...</span>
              </div>
            )}

            {(cameraState === 'DENIED' || cameraState === 'UNSUPPORTED') && (
              <div className="absolute inset-0 p-6 flex flex-col items-center justify-center text-center text-white/85 gap-2">
                <Camera className="w-9 h-9 text-[#C6A66B]" />
                <div className="text-xs font-bold">الكاميرا غير متاحة أو مرفوضة الصلاحية</div>
                <p className="text-[11px] text-white/70 max-w-xs">{cameraError}</p>
              </div>
            )}

            {detectedText && (
              <div className="absolute inset-0 bg-emerald-900/80 flex flex-col items-center justify-center text-white gap-2 p-4 text-center">
                <CheckCircle2 className="w-10 h-10 text-emerald-300" />
                <div className="text-sm font-extrabold">تم التقاط رمز QR بنجاح</div>
                <div className="text-xs font-mono-tabular bg-black/30 px-3 py-1.5 rounded-lg max-w-full truncate" dir="ltr">
                  {detectedText}
                </div>
              </div>
            )}

            {cameraState === 'ACTIVE' && (
              <button
                type="button"
                onClick={() => setFacingMode((m) => (m === 'environment' ? 'user' : 'environment'))}
                className="absolute bottom-3 left-3 px-3 py-1.5 rounded-lg bg-black/65 text-white text-[11px] font-bold flex items-center gap-1.5 hover:bg-black/80"
              >
                <FlipHorizontal className="w-3.5 h-3.5 text-[#C6A66B]" />
                <span>تبديل الكاميرا</span>
              </button>
            )}
          </div>

          {cameraError && cameraState === 'ACTIVE' && (
            <div className="p-2.5 rounded-xl bg-red-500/10 border border-red-500/30 text-red-700 dark:text-red-300 text-xs">
              {cameraError}
            </div>
          )}

          {/* Upload QR Image + Manual Fallback */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <label className="cursor-pointer py-2.5 px-3 rounded-xl border border-[#C6A66B]/45 bg-[#C6A66B]/10 hover:bg-[#C6A66B]/20 text-xs font-bold flex items-center justify-center gap-2 transition-colors">
              <ImageUp className="w-4 h-4 text-[#A6864B] dark:text-[#C6A66B]" />
              <span>رفع صورة رمز QR من الجهاز</span>
              <input type="file" accept="image/*" onChange={handleImageFileUpload} className="hidden" />
            </label>

            <div className="flex gap-1.5">
              <div className="relative flex-1">
                <Keyboard className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-3" />
                <input
                  value={manualInput}
                  onChange={(e) => setManualInput(e.target.value)}
                  placeholder="أو الصق RKN: / MRC-..."
                  className="w-full h-full pr-8 pl-2 py-2 rounded-xl border border-[#172C46]/20 dark:border-white/15 bg-transparent text-xs font-mono-tabular"
                  dir="ltr"
                />
              </div>
              <button
                type="button"
                disabled={!manualInput.trim()}
                onClick={() => handleDecodedValue(manualInput)}
                className="px-3 rounded-xl bg-[#172C46] dark:bg-[#C6A66B] text-white dark:text-[#0F1E32] text-xs font-bold disabled:opacity-40"
              >
                تطبيق
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
