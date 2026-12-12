// Masks contact details before chat text is stored or sent to Gemini (risk 12: PII creeping in).
const PATTERNS = [
  /[\w.+-]+@[\w-]+\.[\w.-]+/g, // email
  /(?:\+94|0094|\b0)\s?7\d(?:[\s-]?\d){7}\b/g, // Sri Lankan mobile: 07X XXX XXXX, +94 7X...
  /\+?\d[\d\s-]{8,}\d/g, // other long phone-like numbers
];
export function maskPii(text) {
  return PATTERNS.reduce((s, re) => s.replace(re, '•••'), String(text));
}
