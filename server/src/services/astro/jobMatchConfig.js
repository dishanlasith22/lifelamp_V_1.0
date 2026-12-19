// My Stars, job matching (admin decision, Dec 2026): the numbers an admin may want to change.
// A job's match = three separate parts, shown as three bars, plus a weighted total:
//   traits  – the chart traits (horoscope_traits ratings) against the traits the job needs (job_profiles.traits),
//   methods – the 10 career-guess methods (horoscope_career): does each method's graha signify the job's kinds of work,
//   life    – real-life traits and work likes the companion chat noticed (user_life_traits).
// A part with no data is left out and the others share its weight.

/** Bump when anything below (or the rules in jobMatch.js) changes. */
export const JOB_MATCH_VERSION = 1;

/** Kinds of work a person may like or dislike (said in chat) and a job may involve. */
export const WORK_STYLES = [
  'hands_on',
  'people',
  'numbers',
  'computers',
  'creative',
  'caring',
  'outdoors',
  'travel',
  'research',
  'leading',
];

export const JOB_MATCH = {
  weights: { traits: 0.5, methods: 0.3, life: 0.2 },
  // A trait rated this or lower (2 = weak) is a gap for a job that needs it.
  gapRating: 2,
  // Method match: its main graha signifies one of the job's kinds of work = 1, only a secondary graha = 0.5.
  methodMain: 1,
  methodSecondary: 0.5,
  // Real-life traits: weight of a liked / disliked work style the job involves.
  styleWeight: 2,
  // A real-life trait at least this strong (1..2) cancels a chart gap for lessons (what the person shows wins).
  lifeCancelsGap: 1,
  // How many best jobs feed gap lessons automatically.
  autoTopJobs: 3,
  // How many jobs the page lists as "best for you".
  topList: 10,
};
