const BASE = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '');
const TOKEN_KEY = 'll_token';

export class ApiError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const tokenStore = {
  get: () => {
    try {
      return localStorage.getItem(TOKEN_KEY);
    } catch {
      return null;
    }
  },
  set: (t) => {
    try {
      if (t) localStorage.setItem(TOKEN_KEY, t);
      else localStorage.removeItem(TOKEN_KEY);
    } catch {
      /* storage unavailable */
    }
  },
};

/**
 * JSON fetch wrapper for the LifeLamp API. Never talks to Gemini, Pi Platform or Supabase directly.
 * @returns {Promise<any>}
 */
export async function api(path, { method = 'GET', body, raw, signal } = {}) {
  const token = tokenStore.get();
  let res;
  try {
    res = await fetch(`${BASE}/api${path}`, {
      method,
      signal,
      headers: {
        ...(raw
          ? { 'Content-Type': raw.type }
          : body !== undefined
            ? { 'Content-Type': 'application/json' }
            : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      // `raw` = a file sent as the request body as-is (ad videos).
      body: raw ? raw.blob : body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    throw new ApiError(0, 'NETWORK', 'Network error');
  }
  if (res.status === 204) return null;
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const e = data?.error ?? {};
    // Only when the refused token is still the current one: a late answer must not drop a renewed sign-in.
    if (res.status === 401 && token && tokenStore.get() === token) {
      tokenStore.set(null);
      window.dispatchEvent(new Event('ll:unauthorized'));
    }
    const { code, message, ...details } = e;
    throw new ApiError(res.status, code ?? 'HTTP_ERROR', message ?? res.statusText, details);
  }
  return data;
}
