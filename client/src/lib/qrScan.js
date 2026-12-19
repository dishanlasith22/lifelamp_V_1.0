// Read the text of a QR code from an image or a video frame, in the browser only (nothing is uploaded).
// The browser's own BarcodeDetector is used when it has one (Chromium on Android, incl. the Pi Browser);
// otherwise jsQR (loaded only when needed).
let detector;
async function nativeDetector() {
  if (detector !== undefined) return detector;
  detector = null;
  try {
    if ('BarcodeDetector' in window) {
      const formats = await window.BarcodeDetector.getSupportedFormats?.();
      if (!formats || formats.includes('qr_code'))
        detector = new window.BarcodeDetector({ formats: ['qr_code'] });
    }
  } catch {
    detector = null;
  }
  return detector;
}

let jsqr;
const loadJsQr = async () => (jsqr ??= (await import('jsqr')).default);

/**
 * @param {CanvasImageSource} source an <img>, <video> or ImageBitmap
 * @returns {Promise<string|null>} the QR text, or null when none is found
 */
export async function readQr(source) {
  const native = await nativeDetector();
  if (native) {
    try {
      const found = await native.detect(source);
      if (found?.[0]?.rawValue) return found[0].rawValue;
    } catch {
      /* fall through to jsQR */
    }
  }
  const w = source.videoWidth || source.naturalWidth || source.width;
  const h = source.videoHeight || source.naturalHeight || source.height;
  if (!w || !h) return null;
  const scale = Math.min(1, 1000 / Math.max(w, h));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const decode = await loadJsQr();
  return decode(img.data, img.width, img.height, { inversionAttempts: 'attemptBoth' })?.data ?? null;
}

/** Read a QR from a picked photo (File). */
export async function readQrFromFile(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return await readQr(img);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export const canUseCamera = () => Boolean(navigator.mediaDevices?.getUserMedia);
