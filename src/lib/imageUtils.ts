export interface CompressedImageResult {
  dataUrl: string;
  meta: string;
  width: number;
  height: number;
  approxKb: number;
}

const MAX_DATA_URL_CHARS = 240_000;
const ALLOWED_MIME = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);
const SAFE_DATA_IMAGE_REGEX = /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/;

/**
 * Validates that a data URL is strictly a safe raster image payload (blocks SVG/JS/arbitrary URIs).
 */
export function isSafeDataImageUrl(url?: string | null): url is string {
  if (!url || typeof url !== 'string') return false;
  if (url.length > 260_000) return false;
  return SAFE_DATA_IMAGE_REGEX.test(url);
}

/**
 * Compresses an uploaded identity image (ID Front, ID Back, Selfie) in-browser
 * using HTML5 Canvas to ensure crisp KYC readability under Firestore document caps.
 */
export async function compressIdentityImage(file: File): Promise<CompressedImageResult> {
  if (!ALLOWED_MIME.has(file.type.toLowerCase())) {
    throw new Error('يرجى رفع صورة بصيغة JPEG أو PNG أو WebP فقط');
  }
  if (file.size > 15 * 1024 * 1024) {
    throw new Error('حجم الصورة يتجاوز الحد الأقصى المسموح (15 MB)');
  }

  const bitmapUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('تعذر قراءة ملف الصورة، يرجى اختيار صورة أخرى'));
      el.src = bitmapUrl;
    });

    const maxDim = 1080;
    let width = img.naturalWidth || img.width;
    let height = img.naturalHeight || img.height;

    if (width <= 0 || height <= 0) {
      throw new Error('أبعاد الصورة غير صالحة');
    }

    if (width > maxDim || height > maxDim) {
      const ratio = Math.min(maxDim / width, maxDim / height);
      width = Math.max(1, Math.round(width * ratio));
      height = Math.max(1, Math.round(height * ratio));
    }

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('تعذر معالجة الصورة في المتصفح');
    }

    let currentWidth = width;
    let currentHeight = height;
    let quality = 0.8;
    let dataUrl = '';

    for (let attempt = 0; attempt < 6; attempt++) {
      canvas.width = currentWidth;
      canvas.height = currentHeight;
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, currentWidth, currentHeight);
      ctx.drawImage(img, 0, 0, currentWidth, currentHeight);

      dataUrl = canvas.toDataURL('image/jpeg', quality);
      if (dataUrl.length <= MAX_DATA_URL_CHARS && isSafeDataImageUrl(dataUrl)) {
        break;
      }

      if (quality > 0.54) {
        quality -= 0.12;
      } else {
        currentWidth = Math.max(480, Math.round(currentWidth * 0.8));
        currentHeight = Math.max(360, Math.round(currentHeight * 0.8));
      }
    }

    if (!isSafeDataImageUrl(dataUrl) || dataUrl.length > MAX_DATA_URL_CHARS) {
      throw new Error('تعذر ضغط الصورة بالحجم المطلوب، يرجى التقاط صورة أوضح أو بحجم أصغر');
    }

    const approxKb = Math.max(1, Math.round((dataUrl.length * 3) / 4 / 1024));
    const meta = `${currentWidth}x${currentHeight} · ${approxKb}KB`;

    return {
      dataUrl,
      meta,
      width: currentWidth,
      height: currentHeight,
      approxKb,
    };
  } finally {
    URL.revokeObjectURL(bitmapUrl);
  }
}
