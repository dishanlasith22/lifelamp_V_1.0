// Objective 3 constants (mirror server/src/services/schemas/matching.js).
export const ITEM_CATEGORIES = [
  'books',
  'clothing',
  'furniture',
  'electronics',
  'school_supplies',
  'kitchen',
  'toys',
  'tools',
  'sports',
  'other',
];
export const HELP_CATEGORIES = [
  'help_repair',
  'help_tutoring',
  'help_moving',
  'help_computer',
  'help_language',
];
export const MATCH_REPORT_REASONS = [
  'scam',
  'harassment',
  'prohibited_item',
  'sexual_content',
  'possible_minor',
  'violence',
  'spam',
  'other',
];
export const FEEDBACK_TAGS = {
  1: ['on_time', 'as_described', 'friendly'],
  [-1]: ['no_show', 'rude', 'unsafe'],
};

/**
 * Shrink a photo in the browser before upload (max 1600 px, JPEG). Re-encoding through a canvas also
 * drops EXIF; the server strips metadata again with sharp anyway. Returns base64 without the data: prefix.
 */
export async function shrinkImage(file, max = 1600) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = reject;
      i.src = url;
    });
    const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.85).split(',')[1];
  } finally {
    URL.revokeObjectURL(url);
  }
}
