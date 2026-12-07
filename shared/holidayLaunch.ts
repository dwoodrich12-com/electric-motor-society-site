/** Free through June 30, 2027. 2027-07-01T05:00:00Z is midnight at the start of July 1, Central. */
export const HOLIDAY_LAUNCH_TRIAL_END = 1814418000;

/** Feb 28, 2027, 11:59 PM Central (CST, UTC-6). At this instant the paid flow resumes. */
export const HOLIDAY_LAUNCH_DEADLINE_ISO = '2027-03-01T05:59:00Z';

export const HOLIDAY_LAUNCH_PROMO = 'holiday-launch-2026';

export const HOLIDAY_LAUNCH_BANNER =
  'Join by February 28, 2027 and your membership is free through June 30, 2027. No credit card needed.';

export const HOLIDAY_LAUNCH_BLURB =
  "Join the Electric Motor Society by February 28, 2027, 11:59 PM CT and your membership is free through June 30, 2027. No card required. Before July 1 we'll email you a link to add a card and continue at your tier's regular price. If you don't, your membership simply ends and you owe nothing.";

const HOLIDAY_LAUNCH_DEADLINE_MS = Date.parse(HOLIDAY_LAUNCH_DEADLINE_ISO);

export function holidayLaunchActive(now = Date.now()) {
  return now < HOLIDAY_LAUNCH_DEADLINE_MS;
}
