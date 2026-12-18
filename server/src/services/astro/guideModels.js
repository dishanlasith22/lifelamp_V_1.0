// Models the admin may choose for the My Stars guide (no service imports: settingsAdmin uses this too).
import { getConfig } from '../../config.js';

/** Claude models first (only when ANTHROPIC_API_KEY is set), then the Gemini models. */
export function guideModelOptions() {
  const c = getConfig();
  return [
    ...new Set(
      [
        ...(c.claudeStudioModels ?? []),
        c.GEMINI_MODEL_CHAT,
        c.GEMINI_MODEL_ARTICLE,
        ...(c.GEMINI_STUDIO_MODELS ?? []),
      ].filter(Boolean),
    ),
  ];
}

// DECISION (Dec 2026, scripts/evalStarsGuide.mjs on 3 sample charts in Sinhala): Claude Sonnet 5.5 was the most
// accurate (every fact matched the chart) and wrote the most natural Sinhala (~$0.045 a guide). Haiku 5.5 (~$0.003)
// was usable but mixed up two yoga rules and wrote stiffer text; Gemini flash-lite put the Sun in the wrong sign
// and mixed in Devanagari / Kannada letters. Default: Sonnet, else the article model. Admins can change it.
export function defaultGuideModel() {
  const options = guideModelOptions();
  return options.includes('claude-sonnet-5-5') ? 'claude-sonnet-5-5' : getConfig().articleModel;
}
