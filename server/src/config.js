import { z } from 'zod';

// A real model id like 'gemini-3.5-flash-lite', not a description such as 'Flash-Lite model'.
const modelId = z
  .string()
  .trim()
  .regex(/^$|^[a-z0-9][a-z0-9._/-]*$/, {
    error: 'must be a Gemini model id, e.g. gemini-3.5-flash-lite (see .env.example)',
  })
  .optional()
  .default('');

const bool = z.enum(['true', 'false', '1', '0']).transform((v) => v === 'true' || v === '1');

// DECISION: Gemini and Pi API keys are required in production but optional in development/test,
// so M1 (no AI, no payments) can run locally. Features that need them fail with a clear error.
const schema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(8080),
    APP_BASE_URL: z.string().min(1),
    JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
    JWT_TTL_MINUTES: z.coerce.number().int().positive().default(43200), // 30 days, renewed while the app is used

    SUPABASE_URL: z.string().url(),
    SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),
    SUPABASE_STORAGE_BUCKET: z.string().default('intent-photos'),

    GEMINI_API_KEY: z.string().optional().default(''),
    GEMINI_MODEL_CHAT: modelId,
    GEMINI_MODEL_ARTICLE: modelId,
    GEMINI_MODEL_MODERATION: modelId,
    GEMINI_EMBEDDING_MODEL: modelId,
    GEMINI_TIMEOUT_MS: z.coerce.number().int().positive().default(20000),
    GEMINI_DAILY_GLOBAL_CALL_CAP: z.coerce.number().int().positive().default(5000),
    // Models the content studio may pick from (comma-separated). Empty = the article and chat models.
    GEMINI_STUDIO_MODELS: z
      .string()
      .optional()
      .default('')
      .transform((s) =>
        s
          .split(',')
          .map((x) => x.trim())
          .filter(Boolean),
      ),

    // Claude (Anthropic) for writing articles. Without a key, articles use GEMINI_MODEL_ARTICLE.
    ANTHROPIC_API_KEY: z.string().optional().default(''),
    CLAUDE_MODEL_ARTICLE: modelId.default('claude-haiku-5-5'),
    // Extra Claude models the content studio may pick (comma-separated), e.g. Sonnet for harder topics.
    CLAUDE_STUDIO_MODELS: z
      .string()
      .optional()
      .default('claude-haiku-5-5,claude-sonnet-5-5')
      .transform((s) =>
        s
          .split(',')
          .map((x) => x.trim())
          .filter(Boolean),
      ),

    // Free stock photo APIs for feed card photos (optional; without keys cards have no photos).
    PEXELS_API_KEY: z.string().optional().default(''),
    UNSPLASH_ACCESS_KEY: z.string().optional().default(''),
    UNSPLASH_APP_NAME: z
      .string()
      .regex(/^[a-z0-9_-]{1,40}$/)
      .optional()
      .default('lifelamp'),

    // RunPod image models for the admin Photo studio (optional; without a key the studio cannot make photos).
    RUNPOD_API_KEY: z.string().optional().default(''),
    RUNPOD_API_BASE: z.string().url().default('https://api.runpod.ai/v2'),
    // Endpoint ids the studio may pick (comma-separated); the first is the default.
    RUNPOD_IMAGE_ENDPOINTS: z
      .string()
      .optional()
      .default('black-forest-labs-flux-1-schnell,p-image-t2i,z-image-turbo,black-forest-labs-flux-1-dev')
      .transform((s) =>
        s
          .split(',')
          .map((x) => x.trim())
          .filter((x) => /^[a-z0-9][a-z0-9-]{2,80}$/.test(x)),
      ),
    // Rented GPU mode (runpodPodClient.js): a key with the scopes pods:read, pods:write and catalog:read.
    // Empty = the mode is not offered.
    RUNPOD_POD_API_KEY: z.string().optional().default(''),
    RUNPOD_REST_BASE: z.string().url().default('https://api.runpod.io/v2'),
    // 48 GB+ GPUs the pod may use (Flux Schnell in bf16 needs ~34 GB); tried cheapest first.
    RUNPOD_POD_GPUS: z
      .string()
      .optional()
      .default('NVIDIA RTX A6000,NVIDIA A40,NVIDIA L40S,NVIDIA A100 80GB PCIe')
      .transform((s) =>
        s
          .split(',')
          .map((x) => x.trim())
          .filter((x) => /^[A-Za-z0-9 ._-]{3,60}$/.test(x)),
      ),
    RUNPOD_POD_MAX_HOURS: z.coerce.number().min(0.5).max(12).default(4),
    RUNPOD_POD_IDLE_MINUTES: z.coerce.number().int().min(3).max(60).default(10),
    HF_TOKEN: z.string().optional().default(''), // only if the model needs a Hugging Face login

    PI_API_KEY: z.string().optional().default(''),
    PI_API_BASE: z.string().url().default('https://api.minepi.com'),
    PI_SANDBOX: bool.default('true'),
    // DECISION: the Pi network is separate from the sandbox flag. Sandbox = desktop testing outside the
    // Pi Browser (dev only); the network says which Pi blockchain this deployment accepts payments from.
    // Production must name it explicitly, so going to Mainnet is always a deliberate switch.
    PI_NETWORK: z.enum(['testnet', 'mainnet']).optional(),
    // Both networks on one API (0038): each Pi app has its own key. PI_API_KEY stays the key of PI_NETWORK.
    PI_API_KEY_MAINNET: z.string().optional().default(''),
    PI_API_KEY_TESTNET: z.string().optional().default(''),

    // My Stars trait QR: AES-256 key, base64 of 32 random bytes (server only). Empty = derived from JWT_SECRET.
    TRAIT_QR_KEY: z
      .string()
      .optional()
      .default('')
      .refine((s) => !s || Buffer.from(s, 'base64').length === 32, 'must be base64 of 32 bytes'),

    ADMIN_PI_UIDS: z
      .string()
      .optional()
      .default('')
      .transform((s) =>
        s
          .split(',')
          .map((x) => x.trim())
          .filter(Boolean),
      ),
  })
  .superRefine((c, ctx) => {
    if (c.NODE_ENV !== 'production') return;
    for (const key of ['GEMINI_API_KEY', 'GEMINI_MODEL_CHAT', 'GEMINI_MODEL_ARTICLE']) {
      if (!c[key]) ctx.addIssue({ code: 'custom', path: [key], message: 'required in production' });
    }
    if (!c.PI_API_KEY && !c.PI_API_KEY_MAINNET && !c.PI_API_KEY_TESTNET)
      ctx.addIssue({ code: 'custom', path: ['PI_API_KEY'], message: 'required in production' });
    if (c.PI_SANDBOX)
      ctx.addIssue({ code: 'custom', path: ['PI_SANDBOX'], message: 'must be false in production' });
    if (!c.PI_NETWORK)
      ctx.addIssue({
        code: 'custom',
        path: ['PI_NETWORK'],
        message: 'required in production (testnet or mainnet)',
      });
  });

/** Parse env vars; throws with a readable list of problems. */
export function loadConfig(env = process.env) {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid server configuration (check server/.env):\n${lines}`);
  }
  const c = parsed.data;
  return {
    ...c,
    isProd: c.NODE_ENV === 'production',
    piNetwork: c.PI_NETWORK ?? 'testnet',
    piKeys: {
      mainnet: c.PI_API_KEY_MAINNET || (c.PI_NETWORK === 'mainnet' ? c.PI_API_KEY : ''),
      testnet: c.PI_API_KEY_TESTNET || (c.PI_NETWORK === 'mainnet' ? '' : c.PI_API_KEY),
    },
    // The model that writes new articles: Claude when a key is set, else the Gemini article model.
    articleModel:
      c.ANTHROPIC_API_KEY && c.CLAUDE_MODEL_ARTICLE ? c.CLAUDE_MODEL_ARTICLE : c.GEMINI_MODEL_ARTICLE,
    claudeStudioModels: c.ANTHROPIC_API_KEY
      ? [...new Set([c.CLAUDE_MODEL_ARTICLE, ...c.CLAUDE_STUDIO_MODELS].filter(Boolean))]
      : [],
    // The mock Pi login exists only in development + sandbox (CLAUDE.md M1).
    devLoginEnabled: c.NODE_ENV === 'development' && c.PI_SANDBOX === true,
    corsOrigins: c.APP_BASE_URL.split(',').map((s) => s.trim()),
  };
}

let cached;
export function getConfig() {
  if (!cached) cached = loadConfig();
  return cached;
}
/** Test hook. */
export function setConfig(c) {
  cached = c;
}
