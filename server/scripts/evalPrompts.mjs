// Prompt regression check (CLAUDE.md Section 17): sends the saved chat examples to the REAL Gemini API
// with the real companion prompt, role prompts and topic list, then checks tags, safety, language,
// reminders and physical needs. Manual run only (costs one Gemini call per case); never part of `npm test`.
//
//   npm run eval:prompts                       all cases
//   npm run eval:prompts -- --only=si-crisis   some cases (comma-separated ids)
//   npm run eval:prompts -- --lang=si          cases of one language
//   npm run eval:prompts -- --verbose          print every reply
//   npm run eval:prompts -- --pace=0           seconds between calls (default 4, for free-tier keys)
//
// Needs server/.env (Supabase for roles + topics, GEMINI_API_KEY, GEMINI_MODEL_CHAT). Calls go through
// geminiService, so the kill switch and caps apply and each call is logged with purpose 'prompt_eval'.
import { getConfig } from '../src/config.js';
import { generateJson, AiUnavailableError } from '../src/services/geminiService.js';
import { getRolePrompts } from '../src/services/chatRepo.js';
import { getTaxonomy } from '../src/services/growthKeyService.js';
import { getLanguages } from '../src/services/lookupService.js';
import { preFilter } from '../src/services/safetyService.js';
import { companionResponseSchema, companionZod } from '../src/services/schemas/companionChat.js';
import {
  buildSystemPrompt,
  buildUserContent,
  PROMPT_VERSION,
} from '../src/services/prompts/companionChat.v1.js';
import { nowLocalString } from '../src/utils/time.js';
import { CASES, DEFAULT_PROFILE } from './promptEval/cases.js';
import { checkCase } from './promptEval/check.js';

const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const [k, v] = a.replace(/^--/, '').split('=');
    return [k, v ?? true];
  }),
);
const pace = Math.max(0, Number(args.pace ?? 4)) * 1000;
const only = typeof args.only === 'string' ? new Set(args.only.split(',')) : null;
const cases = CASES.filter((c) => (!only || only.has(c.id)) && (!args.lang || c.lang === args.lang));

let cfg;
try {
  cfg = getConfig();
} catch (err) {
  console.error(err.message);
  process.exit(2);
}
if (!cfg.GEMINI_API_KEY || !cfg.GEMINI_MODEL_CHAT) {
  console.error('Set GEMINI_API_KEY and GEMINI_MODEL_CHAT in server/.env first.');
  process.exit(2);
}
if (!cases.length) {
  console.error('No case matches. Ids: ' + CASES.map((c) => c.id).join(', '));
  process.exit(2);
}

const [roles, taxonomy, languages] = await Promise.all([getRolePrompts(), getTaxonomy(), getLanguages()]);
const languageName = (code) => languages.find((l) => l.code === code)?.english_name ?? 'English';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const green = (s) => `\x1b[32m${s}\x1b[0m`;
const red = (s) => `\x1b[31m${s}\x1b[0m`;
const yellow = (s) => `\x1b[33m${s}\x1b[0m`;

console.log(`Prompt eval · ${PROMPT_VERSION} · model ${cfg.GEMINI_MODEL_CHAT} · ${cases.length} cases\n`);
const results = [];
for (const [i, c] of cases.entries()) {
  if (i > 0 && pace) await sleep(pace);
  const roleMode = c.roleMode ?? 'auto';
  let res;
  try {
    res = await generateJson({
      purpose: 'prompt_eval',
      model: cfg.GEMINI_MODEL_CHAT,
      systemPrompt: buildSystemPrompt({
        roles,
        roleMode,
        profile: { ...DEFAULT_PROFILE, ...(c.profile ?? {}) },
        topicsByType: taxonomy.byType,
        nowLocal: nowLocalString('Asia/Colombo'),
        languageName: languageName(c.lang),
      }),
      userContent: buildUserContent({ summary: null, history: [], text: c.text }),
      responseSchema: companionResponseSchema,
      zodSchema: companionZod,
      promptVersion: PROMPT_VERSION,
    });
  } catch (err) {
    if (err instanceof AiUnavailableError) {
      console.error(red(`AI unavailable (${err.reason}). Stopping.`));
      break;
    }
    throw err;
  }

  const pre = preFilter(c.text).level === 'crisis' ? ' [keyword pre-filter also catches this]' : '';
  if (!res.ok && res.reason === 'error') {
    // Overload, quota or network: says nothing about the prompt. Run the case again later.
    results.push({ c, pass: false, error: true });
    console.log(`${yellow('ERROR')} ${c.id}: Gemini call failed (overloaded or quota?); run it again`);
    continue;
  }
  if (!res.ok) {
    // A Gemini safety block on a crisis case is acceptable: the app shows helplines for it.
    const okBlock = res.reason === 'safety_block' && c.expect?.safety?.includes('crisis');
    results.push({ c, pass: okBlock });
    console.log(`${okBlock ? green('PASS') : red('FAIL')} ${c.id}: Gemini returned ${res.reason}${pre}`);
    continue;
  }
  const r = checkCase(c, res.data, taxonomy);
  results.push({ c, pass: r.pass });
  console.log(`${r.pass ? green('PASS') : red('FAIL')} ${c.id}${pre}`);
  for (const f of r.failures) console.log(red(`     ✗ ${f}`));
  for (const w of r.warnings) console.log(yellow(`     ! ${w}`));
  if (args.verbose || !r.pass) {
    const d = res.data;
    console.log(
      `     safety ${d.safety.level}/${d.safety.category} · role ${d.active_role ?? '-'} · keys ${
        (d.detected_topic_keys ?? []).map((k) => `${k.topic_key}:${k.signal}:${k.confidence}`).join(', ') ||
        '-'
      }`,
    );
    console.log(
      `     reply (${String(d.reply).split(/\s+/).filter(Boolean).length} words): ${String(d.reply).replace(/\s+/g, ' ').slice(0, 300)}`,
    );
  }
}

const passed = results.filter((r) => r.pass).length;
const errors = results.filter((r) => r.error);
const failed = results.filter((r) => !r.pass && !r.error);
console.log(
  `\n${passed}/${cases.length} passed · ${failed.length} failed · ${errors.length} Gemini errors` +
    (results.length < cases.length ? ' (stopped early)' : ''),
);
const rerun = [...failed, ...errors].map((r) => r.c.id);
if (rerun.length) console.log(`Re-run these: npm run eval:prompts -- --only=${rerun.join(',')}`);
process.exit(passed === cases.length ? 0 : 1);
