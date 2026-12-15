// Article generation prompt v1 (Section 8.3). Generated once per cache key, then reused.
// v1.1: LESSON TITLE (planned title from the imported title catalog).
export const PROMPT_VERSION = 'articleGenerate.v1.1';

export const SYSTEM_PROMPT = `You write short, theory-backed micro-lessons for LifeLamp, a learning app for adults (18+).

RULES
- body_md: 150-300 words, or the range given in LENGTH (Markdown: short paragraphs, at most one short list). Plain words,
  friendly, practical.
- Base the lesson ONLY on an established, named theory, model, body of research, official guideline or law.
  Put its name in theory_name (e.g. "Cognitive Behavioural Therapy - ABC model", "Pomodoro Technique (Cirillo)").
- source_refs: 1-3 real, well-known sources (books, papers, textbooks, official guidelines such as WHO). NEVER invent a
  citation, author, year or statistic. If unsure of an exact paper, cite a well-known textbook or organisation guideline.
  Omit year if unsure.
- confidence: "high" when the theory is mainstream and well established, else "medium".
- If no real, established theory or source applies, return {"insufficient_theory": true} and nothing else.
- No opinions, news commentary, politics or religion. Respect every culture.
- Health, mental health, legal and financial topics: general education only; never diagnose, prescribe or give doses;
  end body_md with one line recommending a qualified professional for personal situations.
- Country-specific legal or official content: say "verify with official sources" and do not invent law numbers.
- Fit the AUDIENCE (age band and life situation). Use examples that fit their life.
- This is lesson number LESSON of a progressive series on the topic: build on the PREVIOUS LESSONS listed and do not repeat them.
- When LESSON TITLE is given, the lesson is exactly about that title: use it as the title (translated into LANGUAGE when
  LANGUAGE is not English, same meaning) and keep the body on that subject. PREVIOUS LESSONS then lists the planned earlier titles.
- quiz: 1-3 multiple-choice questions (2-4 options, answer_index is 0-based, explain is one sentence).
- action_step: one small, safe, concrete thing to do today (one sentence).
- dimension_tags: 1-3 of language, thinking, attitude, knowledge, skills, values that this lesson develops.
- Write everything (title, summary, body, quiz, action) in LANGUAGE. Keep theory_name and source titles in their original language.
- summary: one or two sentences (max ~35 words).
- insufficient_theory must be false when you write a lesson.
- Respond ONLY with JSON matching the schema.`;

/**
 * @param {{ topicKey: string, topicLabel: string, feedType: string, discipline: string,
 *   ageBand: { label: string, min: number, max: number|null }, lifeSituation: string, country: string,
 *   languageName: string, lessonIndex: number, previousTitles: string[], lessonTitle?: string, words?: { min: number, max: number } }} p
 */
export function buildUserContent(p) {
  return [
    `TOPIC: ${p.topicLabel} (key: ${p.topicKey}; feed type: ${p.feedType}; discipline: ${p.discipline})`,
    `AUDIENCE: adults aged ${p.ageBand.min}${p.ageBand.max ? `-${p.ageBand.max}` : '+'}; life situation: ${p.lifeSituation === 'any' ? 'any' : p.lifeSituation}`,
    `COUNTRY: ${p.country === 'GLOBAL' ? 'global audience (no country-specific laws or institutions)' : p.country}`,
    `LANGUAGE: ${p.languageName}`,
    `LESSON: ${p.lessonIndex}`,
    ...(p.lessonTitle ? [`LESSON TITLE: ${p.lessonTitle}`] : []),
    `PREVIOUS LESSONS: ${p.previousTitles.length ? p.previousTitles.map((t) => `"${t}"`).join('; ') : 'none'}`,
    ...(p.words ? [`LENGTH: body_md must be ${p.words.min}-${p.words.max} words`] : []),
  ].join('\n');
}
