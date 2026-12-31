/**
 * All time and money math for the calculators, written to RULES.md version 2.1.
 * Section numbers in the comments (§) refer to that file.
 * Clock times and durations are integer minutes and money is integer cents (§1).
 * Nothing here logs, stores or sends an input.
 */

export type ErrorCode =
  | 'missing_punch'
  | 'invalid_time'
  | 'invalid_break'
  | 'invalid_rate'
  | 'invalid_multiplier'
  | 'invalid_hours'
  | 'day_out_of_range'
  | 'day_over_24h'
  | 'break_longer_than_shift'
  | 'overlapping_punches'
  | 'break_position_needed'
  | 'unsupported_time_zone'
  | 'start_date_not_week_start'
  | 'nonexistent_local_time'
  | 'ambiguous_local_time'
  | 'invalid_setting';

export interface EngineError {
  error: ErrorCode;
  setting?: string;
  day?: unknown;
  shift?: number;
  week?: number;
}

export type Flag = 'overnight' | 'zero_length' | 'dst_shift' | 'crosses_workweek_boundary';
export type Limitation = 'wall_clock_only' | 'rounding_applied' | 'outside_period';

export interface Duration {
  minutes: number;
  hhmm: string;
  decimal: string;
}

export interface DayResult extends Duration {
  day: number;
  date?: string;
  flags: Flag[];
}

export interface WeekResult extends Duration {
  week: number;
  regular_hhmm?: string;
  overtime_hhmm?: string;
  regular_pay?: string;
  overtime_pay?: string;
  gross_pay?: string;
}

export interface TimeCardResult {
  days: DayResult[];
  weeks: WeekResult[];
  period: Duration & { gross_pay?: string };
  outside_period?: Duration;
  limitations: Limitation[];
}

export interface HoursResult {
  shifts: (Duration & { flags: Flag[] })[];
  total: Duration;
  limitations: Limitation[];
}

export interface OvertimeResult {
  weeks: {
    week: number;
    regular_hhmm: string;
    overtime_hhmm: string;
    regular_pay: string;
    overtime_pay: string;
    gross_pay: string;
  }[];
  period_gross_pay: string;
}

export type DecimalResult = { decimal: string } | { hhmm: string; notice?: 'comma_decimal' };

export const TIME_ZONES = [
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Phoenix',
  'America/Los_Angeles',
  'America/Anchorage',
  'Pacific/Honolulu',
  'America/Puerto_Rico',
] as const;

export const WEEK_DAYS = [
  'sunday',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
] as const;

const DAY = 1440;
const WEEK = 7 * DAY;
const MAX_WEEK_HOURS_MIN = 168 * 60;
const DEFAULT_THRESHOLD_MIN = 40 * 60;
const DEFAULT_MULTIPLIER = 150; // hundredths

/** Carries an error result out of the nested checks. It never escapes the exported functions. */
class Fail {
  readonly result: EngineError;
  constructor(result: EngineError) {
    this.result = result;
  }
}

function fail(error: ErrorCode, extra: Omit<EngineError, 'error'> = {}): never {
  throw new Fail({ error, ...extra });
}

function guard<T>(run: () => T): T | EngineError {
  try {
    return run();
  } catch (e) {
    if (e instanceof Fail) return e.result;
    throw e;
  }
}

/** Runs a check and adds a locator (day, shift) to any error it raises. */
function at<T>(locator: Omit<EngineError, 'error'>, run: () => T): T {
  try {
    return run();
  } catch (e) {
    if (e instanceof Fail) throw new Fail({ ...e.result, ...locator });
    throw e;
  }
}

type Obj = Record<string, unknown>;

const isObject = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Missing and null mean the same thing (§10). */
const isAbsent = (v: unknown): v is undefined | null => v === undefined || v === null;

const mod = (a: number, n: number): number => ((a % n) + n) % n;

/** floor(n / d) for non-negative integers, without a rounded floating-point quotient. */
const intDiv = (n: number, d: number): number => (n - (n % d)) / d;

/** Half-up rounding of the non-negative fraction p / q (§1). */
const halfUp = (p: number, q: number): number => intDiv(2 * p + q, 2 * q);

// ---------------------------------------------------------------------------
// Formats (§1)

const pad = (n: number, width = 2): string => String(n).padStart(width, '0');

export function formatHhmm(minutes: number): string {
  return `${intDiv(minutes, 60)}:${pad(minutes % 60)}`;
}

export function formatDecimal(minutes: number, places: 1 | 2 = 2): string {
  const scale = places === 1 ? 10 : 100;
  const v = halfUp(minutes * scale, 60);
  return `${intDiv(v, scale)}.${pad(v % scale, places)}`;
}

export function formatMoney(cents: number): string {
  return `${intDiv(cents, 100)}.${pad(cents % 100)}`;
}

const duration = (minutes: number): Duration => ({
  minutes,
  hhmm: formatHhmm(minutes),
  decimal: formatDecimal(minutes),
});

// ---------------------------------------------------------------------------
// Parsing (§1–§3)

const TRIMMED = '\t\n\r \u00a0';

/**
 * Trim removes tab, line feed, carriage return, space and no-break space, and nothing else (§1).
 * A loop, not a regex: a lookbehind would stop the module loading in Safari before 16.4.
 */
function trim(s: string): string {
  let start = 0;
  let end = s.length;
  while (start < end && TRIMMED.includes(s.charAt(start))) start++;
  while (end > start && TRIMMED.includes(s.charAt(end - 1))) end--;
  return s.slice(start, end);
}

/** A clock time as minutes after midnight, 0–1439 (§2). */
function parseClock(value: unknown): number {
  if (isAbsent(value)) fail('missing_punch');
  if (typeof value !== 'string') fail('invalid_time');
  let text = trim(value).toLowerCase().replaceAll('.', '');
  if (text === '') fail('missing_punch');

  let half: 'am' | 'pm' | null = null;
  for (const suffix of ['am', 'pm', 'a', 'p']) {
    if (text.endsWith(suffix)) {
      half = suffix.startsWith('a') ? 'am' : 'pm';
      text = trim(text.slice(0, -suffix.length));
      break;
    }
  }

  let hourText: string;
  let minuteText: string;
  const colon = text.indexOf(':');
  if (colon >= 0) {
    hourText = text.slice(0, colon);
    minuteText = text.slice(colon + 1);
    if (hourText.length < 1 || hourText.length > 2 || minuteText.length !== 2) fail('invalid_time');
  } else if (text.length === 1 || text.length === 2) {
    hourText = text;
    minuteText = '00';
  } else if (text.length === 3 || text.length === 4) {
    hourText = text.slice(0, -2);
    minuteText = text.slice(-2);
  } else {
    fail('invalid_time');
  }
  if (!/^[0-9]+$/.test(hourText) || !/^[0-9]+$/.test(minuteText)) fail('invalid_time');

  let hour = Number(hourText);
  const minute = Number(minuteText);
  if (minute > 59) fail('invalid_time');
  if (half === null) {
    if (hour > 23) fail('invalid_time');
  } else {
    if (hour < 1 || hour > 12) fail('invalid_time');
    hour = (hour % 12) + (half === 'pm' ? 12 : 0);
  }
  return hour * 60 + minute;
}

/** The trimmed text of a number input, '' when empty, or an error when it is not a string (§3). */
function numberText(value: unknown, error: ErrorCode): string {
  if (isAbsent(value)) return '';
  if (typeof value !== 'string') fail(error);
  return trim(value);
}

/** "12.3" → 1230. The caller has already checked the pattern (at most 2 decimals). */
function hundredths(text: string): number {
  const [whole = '', fraction = ''] = text.split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}

/** Rate in cents, or null when the field is empty. */
function parseRate(value: unknown): number | null {
  const text = numberText(value, 'invalid_rate');
  if (text === '') return null;
  if (!/^([0-9]{1,6}(\.[0-9]{1,2})?|\.[0-9]{1,2})$/.test(text)) fail('invalid_rate');
  return hundredths(text);
}

/** Overtime multiplier in hundredths. */
function parseMultiplier(value: unknown): number {
  const text = numberText(value, 'invalid_multiplier');
  if (text === '') return DEFAULT_MULTIPLIER;
  if (!/^[0-9]+(\.[0-9]{1,2})?$/.test(text)) fail('invalid_multiplier');
  const mult = hundredths(text);
  if (mult < 100 || mult > 300) fail('invalid_multiplier');
  return mult;
}

const HHMM_FORM = /^[0-9]{1,4}:[0-9]{2}$/;
const DECIMAL_FORM = /^([0-9]{1,4}([.,][0-9]{0,6})?|[.,][0-9]{1,6})$/;

/** Minutes of an `H:MM` value. */
function hhmmMinutes(text: string): number {
  if (!HHMM_FORM.test(text)) fail('invalid_hours');
  const [hours = '', minutes = ''] = text.split(':');
  if (Number(minutes) > 59) fail('invalid_hours');
  return Number(hours) * 60 + Number(minutes);
}

/** Minutes of a decimal-hours value: half-up(x × 60), computed on integers. */
function decimalMinutes(text: string): number {
  if (!DECIMAL_FORM.test(text)) fail('invalid_hours');
  const [whole = '', fraction = ''] = text.replace(',', '.').split('.');
  return halfUp(Number(whole + fraction) * 60, 10 ** fraction.length);
}

/** An hours value that is already trimmed text, in either form, capped at 168 hours. */
function cappedHours(text: string): number {
  const minutes = text.includes(':') ? hhmmMinutes(text) : decimalMinutes(text);
  if (minutes > MAX_WEEK_HOURS_MIN) fail('invalid_hours');
  return minutes;
}

function parseThreshold(value: unknown): number {
  const text = numberText(value, 'invalid_hours');
  return text === '' ? DEFAULT_THRESHOLD_MIN : cappedHours(text);
}

function parseBreak(value: unknown): number {
  const text = numberText(value, 'invalid_break');
  if (text === '') return 0;
  if (!/^[0-9]+$/.test(text)) fail('invalid_break');
  return Number(text);
}

function parseAllow24h(value: unknown): boolean {
  if (isAbsent(value)) return false;
  if (typeof value !== 'boolean') fail('invalid_setting', { setting: 'allow_24h' });
  return value;
}

// ---------------------------------------------------------------------------
// Placement (§4)

/** The earliest position strictly after p whose clock value is c. */
const after = (p: number, c: number): number => p + mod(c - p - 1, DAY) + 1;

interface Placed {
  in: number;
  out: number;
  zeroLength: boolean;
}

/** Places the out punch of a pair that starts at naive position `start`. */
function closePair(start: number, rawIn: number, rawOut: number, allow24h: boolean): Placed {
  if (rawIn % DAY !== rawOut % DAY) {
    return { in: start, out: after(start, rawOut % DAY), zeroLength: false };
  }
  return allow24h
    ? { in: start, out: start + DAY, zeroLength: false }
    : { in: start, out: start, zeroLength: true };
}

// ---------------------------------------------------------------------------
// Dates and daylight saving time (§5)

const MS_PER_MINUTE = 60_000;

/** Minutes since 1970-01-01 of a UTC wall time. Works for years below 100 too. */
function utcMinutes(year: number, month: number, day: number, hour = 0, minute = 0): number {
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(hour, minute, 0, 0);
  return date.getTime() / MS_PER_MINUTE;
}

/** Midnight of a real `YYYY-MM-DD` date as epoch minutes, or null. */
function parseDate(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  const match = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/.exec(value);
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const minutes = utcMinutes(year, month, day);
  const date = new Date(minutes * MS_PER_MINUTE);
  const real = year >= 1 && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
  return real ? minutes : null;
}

const formatDate = (epochMinutes: number): string =>
  new Date(epochMinutes * MS_PER_MINUTE).toISOString().slice(0, 10);

/** Midnight of a real `YYYY-MM-DD` date as epoch minutes, or null (for pasted dates). */
export const readDate = parseDate;

/** `YYYY-MM-DD` for midnight at `epochMinutes`. */
export const dateText = formatDate;

/** 0 = Sunday, as the index in WEEK_DAYS, of the date at `epochMinutes`. */
export const weekdayOf = (epochMinutes: number): number =>
  new Date(epochMinutes * MS_PER_MINUTE).getUTCDay();

const formatters = new Map<string, Intl.DateTimeFormat>();

/** Zone offset (local − UTC, in minutes) at a UTC instant, from the runtime's IANA rules. */
function readOffset(zone: string, instant: number): number {
  let formatter = formatters.get(zone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hourCycle: 'h23',
      era: 'short',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
    formatters.set(zone, formatter);
  }
  const parts: Record<string, string> = {};
  for (const part of formatter.formatToParts(instant * MS_PER_MINUTE))
    parts[part.type] = part.value;
  const year = Number(parts['year']);
  const local =
    utcMinutes(
      parts['era'] === 'BC' ? 1 - year : year,
      Number(parts['month']),
      Number(parts['day']),
      Number(parts['hour']),
      Number(parts['minute']),
    ) +
    Number(parts['second']) / 60;
  // Offsets before standard time (1883) have seconds; whole minutes keep the math in integers.
  return Math.round(local - instant);
}

/** The offsets read so far, by zone and instant: reading one is slow. */
const offsets = new Map<string, Map<number, number>>();

function knownOffset(zone: string, instant: number): number {
  let known = offsets.get(zone);
  if (!known) offsets.set(zone, (known = new Map()));
  let offset = known.get(instant);
  if (offset === undefined) known.set(instant, (offset = readOffset(zone, instant)));
  return offset;
}

/**
 * The same as `readOffset`, with few readings. The supported zones never change their clocks twice
 * within two days, so a UTC day that starts and ends with one offset has it throughout.
 */
function offsetAt(zone: string, instant: number): number {
  const midnight = Math.floor(instant / DAY) * DAY;
  const offset = knownOffset(zone, midnight);
  return offset === knownOffset(zone, midnight + DAY) ? offset : knownOffset(zone, instant);
}

/**
 * The instants (ascending) that show the local time `local` (epoch minutes of the wall time):
 * none in a spring-forward gap, two in a fall-back repeat. The supported zones never change
 * their clocks twice within two days.
 */
function instantsOf(zone: string, local: number): number[] {
  const offsets = new Set([offsetAt(zone, local - DAY), offsetAt(zone, local + DAY)]);
  return [...offsets]
    .map((offset) => ({ instant: local - offset, offset }))
    .filter(({ instant, offset }) => offsetAt(zone, instant) === offset)
    .map(({ instant }) => instant)
    .sort((a, b) => a - b);
}

function toInstant(
  zone: string,
  local: number,
  fold: number | null,
): { instant: number; ambiguous: boolean } {
  const found = instantsOf(zone, local);
  const [first, second] = found;
  if (first === undefined) fail('nonexistent_local_time');
  if (second === undefined) return { instant: first, ambiguous: false };
  if (fold === null) fail('ambiguous_local_time');
  return { instant: fold === 0 ? first : second, ambiguous: true };
}

// ---------------------------------------------------------------------------
// Time card (§4–§9)

interface Pay {
  rate: number;
  /** Null without an overtime rule. */
  overtime: { threshold: number; multiplier: number } | null;
}

interface Settings {
  dated: boolean;
  periodWeeks: number;
  rounding: number;
  /** Midnight of start_date in epoch minutes (dated mode only). */
  start: number | null;
  zone: string | null;
  rate: number | null;
  overtime: Pay['overtime'];
  days: unknown[];
}

interface Interval {
  /** Position on the allocation timeline. */
  start: number;
  end: number;
}

interface CardDay {
  day: number;
  date: string | null;
  /** Entered clock times, before rounding (for the export). */
  punches: [number, number][];
  breakMin: number;
  minutes: number;
  flags: Flag[];
  intervals: Interval[];
}

function readSettings(input: unknown): Settings {
  if (!isObject(input)) fail('invalid_setting', { setting: 'days' });
  const setting = (key: string): never => fail('invalid_setting', { setting: key });

  const mode = input['mode'] ?? 'wall_clock';
  if (mode !== 'wall_clock' && mode !== 'dated') setting('mode');
  const dated = mode === 'dated';

  const periodWeeks = input['period_weeks'] ?? 1;
  if (periodWeeks !== 1 && periodWeeks !== 2) setting('period_weeks');

  const weekStart = input['week_start_day'] ?? 'sunday';
  const weekday = (WEEK_DAYS as readonly unknown[]).indexOf(weekStart);
  if (weekday < 0) setting('week_start_day');

  const rounding = input['rounding'] ?? 0;
  if (rounding !== 0 && rounding !== 5 && rounding !== 6 && rounding !== 15) setting('rounding');

  let start: number | null = null;
  let zone: string | null = null;
  if (dated) {
    const rawZone = input['zone'];
    if (!isAbsent(rawZone) && rawZone !== '') {
      if (!(TIME_ZONES as readonly unknown[]).includes(rawZone)) fail('unsupported_time_zone');
      zone = rawZone as string;
    }
    start = parseDate(input['start_date']);
    if (start === null) setting('start_date');
    else if (new Date(start * MS_PER_MINUTE).getUTCDay() !== weekday) {
      fail('start_date_not_week_start');
    }
  }

  const rate = parseRate(input['rate']);

  let overtime: Settings['overtime'] = null;
  const rule = input['overtime'];
  if (!isAbsent(rule)) {
    if (!isObject(rule)) setting('overtime');
    else {
      const multiplier = parseMultiplier(rule['multiplier']);
      overtime = { multiplier, threshold: parseThreshold(rule['threshold_hours']) };
    }
  }

  const days = input['days'] ?? [];
  if (!Array.isArray(days)) setting('days');

  return {
    dated,
    periodWeeks: periodWeeks as number,
    rounding: rounding as number,
    start,
    zone,
    rate,
    overtime,
    days: days as unknown[],
  };
}

interface Clock {
  in: number;
  out: number;
  foldIn: number | null;
  foldOut: number | null;
}

interface Punch {
  in: unknown;
  out: unknown;
  foldIn: number | null;
  foldOut: number | null;
}

function readFold(value: unknown, setting: 'fold_in' | 'fold_out'): number | null {
  if (isAbsent(value)) return null;
  if (value !== 0 && value !== 1) fail('invalid_setting', { setting });
  return value;
}

/** Row shape checks: `pairs`, `allow_24h`, then each pair's folds (§6 step 2). */
function readShape(row: Obj): { punches: Punch[]; allow24h: boolean } {
  const pairs = row['pairs'];
  if (!Array.isArray(pairs) || !pairs.every(isObject)) {
    fail('invalid_setting', { setting: 'pairs' });
  }
  const allow24h = parseAllow24h(row['allow_24h']);
  const punches = (pairs as Obj[]).map((pair) => ({
    in: pair['in'],
    out: pair['out'],
    foldIn: readFold(pair['fold_in'], 'fold_in'),
    foldOut: readFold(pair['fold_out'], 'fold_out'),
  }));
  return { punches, allow24h };
}

function roundPunch(minutes: number, increment: number): number {
  if (increment === 0) return minutes;
  const rem = minutes % increment;
  const down = minutes - rem;
  return 2 * rem >= increment ? down + increment : down;
}

/** Rounds each punch and places it on the naive timeline, each pair after the one before (§4). */
function placeDay(clocks: Clock[], dayStart: number, rounding: number, allow24h: boolean) {
  let previousOut: number | null = null;
  return clocks.map((clock) => {
    const roundedIn = roundPunch(clock.in, rounding);
    const roundedOut = roundPunch(clock.out, rounding);
    // First pair: not reduced, so a time rounded up to 24:00 starts at the next midnight.
    const start: number =
      previousOut === null
        ? dayStart + roundedIn
        : previousOut + mod((roundedIn % DAY) - previousOut, DAY);
    const pair = closePair(start, roundedIn, roundedOut, allow24h);
    previousOut = pair.out;
    return { ...pair, foldIn: clock.foldIn, foldOut: clock.foldOut };
  });
}

const readClocks = (punches: Punch[]): Clock[] =>
  punches.map((p) => ({
    in: parseClock(p.in),
    out: parseClock(p.out),
    foldIn: p.foldIn,
    foldOut: p.foldOut,
  }));

function computeDay(row: Obj, day: number, settings: Settings): CardDay {
  const { punches, allow24h } = readShape(row);
  const clocks = readClocks(punches);
  const breakMin = parseBreak(row['break_min']);

  const dayStart = day * DAY;
  const placed = placeDay(clocks, dayStart, settings.rounding, allow24h);

  const { zone, start: startDate } = settings;
  // Instants are counted from the instant of start_date 00:00 local.
  const origin = zone !== null && startDate !== null ? toInstant(zone, startDate, null).instant : 0;
  let dstShift = false;
  const intervals: Interval[] = [];
  let worked = 0;
  for (const pair of placed) {
    let interval: Interval = { start: pair.in, end: pair.out };
    if (zone !== null && startDate !== null) {
      const from = toInstant(zone, startDate + pair.in, pair.foldIn);
      const to = toInstant(zone, startDate + pair.out, pair.foldOut);
      if (from.ambiguous && to.ambiguous) fail('ambiguous_local_time');
      interval = { start: from.instant - origin, end: to.instant - origin };
    }
    const elapsed = interval.end - interval.start;
    if (elapsed !== pair.out - pair.in) dstShift = true;
    worked += elapsed;
    if (elapsed > 0) intervals.push(interval);
  }

  const first = placed[0];
  const last = placed.at(-1);
  if (first && last && last.out - first.in > DAY) fail('day_over_24h');
  if (breakMin > worked) fail('break_longer_than_shift');

  const flags: Flag[] = [];
  if (placed.some((p) => p.out > dayStart + DAY)) flags.push('overnight');
  if (placed.some((p) => p.zeroLength)) flags.push('zero_length');
  if (dstShift) flags.push('dst_shift');

  return {
    day,
    date: startDate === null ? null : formatDate(startDate + dayStart),
    punches: clocks.map((c) => [c.in, c.out]),
    breakMin,
    minutes: worked - breakMin,
    flags,
    intervals,
  };
}

function readDays(settings: Settings): CardDay[] {
  const lastDay = 7 * settings.periodWeeks - 1;
  let previous = -1;
  return settings.days.map((row) => {
    if (!isObject(row)) fail('invalid_setting', { setting: 'days' });
    const day = row['day'] ?? null;
    return at({ day }, () => {
      if (typeof day !== 'number' || !Number.isInteger(day) || day <= previous || day > lastDay) {
        fail('day_out_of_range');
      }
      previous = day;
      return computeDay(row, day, settings);
    });
  });
}

/** Workweek boundaries B_0 … B_n on the allocation timeline (§7). */
function boundaries(settings: Settings): number[] {
  const { zone, start, periodWeeks } = settings;
  const marks = Array.from({ length: periodWeeks + 1 }, (_, k) => k * WEEK);
  if (zone === null || start === null) return marks;
  const instants = marks.map((mark) => toInstant(zone, start + mark, null).instant);
  return instants.map((instant) => instant - (instants[0] ?? 0));
}

function checkOverlaps(days: CardDay[]): void {
  const seen: Interval[] = [];
  for (const day of days) {
    for (const interval of day.intervals) {
      if (seen.some((other) => interval.start < other.end && other.start < interval.end)) {
        fail('overlapping_punches', { day: day.day });
      }
      seen.push(interval);
    }
  }
}

/**
 * Minutes per workweek, with the time after the period end as one more bucket (the last).
 * Each day's break comes out of the one bucket that holds all of its work.
 */
function allocate(days: CardDay[], marks: number[]): number[] {
  const ends = [...marks.slice(1), Infinity];
  const totals = ends.map(() => 0);
  for (const day of days) {
    let breakBucket: number | null = null;
    ends.forEach((end, k) => {
      const start = marks[k] ?? 0;
      let inside = 0;
      for (const interval of day.intervals) {
        inside += Math.max(0, Math.min(interval.end, end) - Math.max(interval.start, start));
      }
      totals[k] = (totals[k] ?? 0) + inside;
      if (day.intervals.every((i) => start <= i.start && i.end <= end)) breakBucket ??= k;
    });
    if (day.breakMin > 0) {
      if (breakBucket === null) fail('break_position_needed', { day: day.day });
      totals[breakBucket] = (totals[breakBucket] ?? 0) - day.breakMin;
    }
    const crosses = marks
      .slice(1)
      .some((mark) => day.intervals.some((i) => i.start < mark && mark < i.end));
    if (crosses) day.flags.push('crosses_workweek_boundary');
  }
  return totals;
}

function payWeek(minutes: number, pay: Pay) {
  const { rate, overtime } = pay;
  if (!overtime) {
    const gross = halfUp(minutes * rate, 60);
    return { gross, fields: { gross_pay: formatMoney(gross) } };
  }
  const regularMin = Math.min(minutes, overtime.threshold);
  const regular = halfUp(regularMin * rate, 60);
  const extra = halfUp((minutes - regularMin) * rate * overtime.multiplier, 6000);
  return {
    gross: regular + extra,
    fields: {
      regular_pay: formatMoney(regular),
      overtime_pay: formatMoney(extra),
      gross_pay: formatMoney(regular + extra),
    },
  };
}

function splitHours(minutes: number, threshold: number) {
  const regular = Math.min(minutes, threshold);
  return { regular_hhmm: formatHhmm(regular), overtime_hhmm: formatHhmm(minutes - regular) };
}

function computeCard(input: unknown): { days: CardDay[]; result: TimeCardResult } {
  const settings = readSettings(input);
  const days = readDays(settings);
  checkOverlaps(days);
  const totals = allocate(days, boundaries(settings));
  const outside = totals.pop() ?? 0;

  const { rate, overtime, rounding, zone } = settings;
  let periodGross = 0;
  const weeks = totals.map((minutes, index) => {
    const week: WeekResult = { week: index + 1, ...duration(minutes) };
    if (overtime) Object.assign(week, splitHours(minutes, overtime.threshold));
    if (rate !== null) {
      const paid = payWeek(minutes, { rate, overtime });
      periodGross += paid.gross;
      Object.assign(week, paid.fields);
    }
    return week;
  });
  const periodMinutes = totals.reduce((sum, m) => sum + m, 0);

  const limitations: Limitation[] = [];
  if (zone === null) limitations.push('wall_clock_only');
  if (rounding > 0) limitations.push('rounding_applied');
  if (outside > 0) limitations.push('outside_period');

  const result: TimeCardResult = {
    days: days.map((d) => ({
      day: d.day,
      ...(d.date === null ? {} : { date: d.date }),
      ...duration(d.minutes),
      flags: d.flags,
    })),
    weeks,
    period: {
      ...duration(periodMinutes),
      ...(rate === null ? {} : { gross_pay: formatMoney(periodGross) }),
    },
    ...(outside > 0 ? { outside_period: duration(outside) } : {}),
    limitations,
  };
  return { days, result };
}

export function calculateTimeCard(input: unknown): TimeCardResult | EngineError {
  return guard(() => computeCard(input).result);
}

// ---------------------------------------------------------------------------
// Hours calculator (§10)

export function calculateHours(input: unknown): HoursResult | EngineError {
  return guard(() => {
    const shifts = isObject(input) ? input['shifts'] : undefined;
    if (!Array.isArray(shifts)) fail('invalid_setting', { setting: 'shifts' });
    let total = 0;
    const results = (shifts as unknown[]).map((shift, index) =>
      at({ shift: index }, () => {
        if (!isObject(shift)) fail('invalid_setting', { setting: 'shifts' });
        const allow24h = parseAllow24h(shift['allow_24h']);
        const clockIn = parseClock(shift['in']);
        const clockOut = parseClock(shift['out']);
        const breakMin = parseBreak(shift['break_min']);
        const placed = closePair(clockIn, clockIn, clockOut, allow24h);
        const span = placed.out - placed.in;
        if (breakMin > span) fail('break_longer_than_shift');
        const flags: Flag[] = [];
        if (placed.out > DAY) flags.push('overnight');
        if (placed.zeroLength) flags.push('zero_length');
        total += span - breakMin;
        return { ...duration(span - breakMin), flags };
      }),
    );
    return { shifts: results, total: duration(total), limitations: ['wall_clock_only'] };
  });
}

// ---------------------------------------------------------------------------
// Overtime calculator (§10)

export function calculateOvertime(input: unknown): OvertimeResult | EngineError {
  return guard(() => {
    if (!isObject(input)) fail('invalid_setting', { setting: 'weeks' });
    const rate = parseRate(input['rate']);
    if (rate === null) fail('invalid_rate');
    const multiplier = parseMultiplier(input['multiplier']);
    const threshold = parseThreshold(input['threshold_hours']);
    const values = input['weeks'];
    if (!Array.isArray(values)) fail('invalid_setting', { setting: 'weeks' });

    let periodGross = 0;
    const weeks = (values as unknown[]).map((value, index) =>
      at({ week: index }, () => {
        const text = numberText(value, 'invalid_hours');
        if (text === '') fail('invalid_hours');
        const minutes = cappedHours(text);
        const paid = payWeek(minutes, { rate, overtime: { threshold, multiplier } });
        periodGross += paid.gross;
        return {
          week: index + 1,
          ...splitHours(minutes, threshold),
          ...(paid.fields as { regular_pay: string; overtime_pay: string; gross_pay: string }),
        };
      }),
    );
    return { weeks, period_gross_pay: formatMoney(periodGross) };
  });
}

export interface OvertimeTerms {
  rate: string;
  multiplier: string;
  /** Rate × multiplier, exact (up to 4 places): pay is rounded per week only (§8). */
  overtime_rate: string;
  threshold_hhmm: string;
}

/** The overtime calculator's settings as the calculation reads them, for showing its formula. */
export function readOvertimeTerms(input: unknown): OvertimeTerms | EngineError {
  return guard(() => {
    if (!isObject(input)) fail('invalid_setting', { setting: 'weeks' });
    const rate = parseRate(input['rate']);
    if (rate === null) fail('invalid_rate');
    const multiplier = parseMultiplier(input['multiplier']);
    const threshold = parseThreshold(input['threshold_hours']);
    // Cents × hundredths = ten-thousandths of a dollar.
    const exact = rate * multiplier;
    const places = pad(exact % 10_000, 4).replace(/0{1,2}$/, '');
    return {
      rate: formatMoney(rate),
      multiplier: formatMoney(multiplier).replace(/\.?0+$/, ''),
      overtime_rate: `${intDiv(exact, 10_000)}.${places}`,
      threshold_hhmm: formatHhmm(threshold),
    };
  });
}

// ---------------------------------------------------------------------------
// Decimal hours converter (§10)

export function convertDecimal(input: unknown): DecimalResult | EngineError {
  return guard((): DecimalResult => {
    if (!isObject(input)) fail('invalid_hours');
    const places = input['places'] ?? 2;
    if (places !== 1 && places !== 2) fail('invalid_setting', { setting: 'places' });
    const hhmm = input['hhmm'];
    const decimal = input['decimal'];
    if (isAbsent(hhmm) === isAbsent(decimal)) fail('invalid_hours');
    if (!isAbsent(hhmm)) {
      const minutes = hhmmMinutes(numberText(hhmm, 'invalid_hours'));
      return { decimal: formatDecimal(minutes, places as 1 | 2) };
    }
    const text = numberText(decimal, 'invalid_hours');
    const result = { hhmm: formatHhmm(decimalMinutes(text)) };
    return text.includes(',') ? { ...result, notice: 'comma_decimal' } : result;
  });
}

/**
 * The total of a list of hours values, each in either §3 form, with no 168-hour cap. Every value is
 * read to the minute first (§1), so the sum is exact: three times 8:20 is 25.00, not 24.99.
 */
export function totalHours(input: unknown): Duration | EngineError {
  return guard((): Duration => {
    if (!isObject(input)) fail('invalid_hours');
    const places = input['places'] ?? 2;
    if (places !== 1 && places !== 2) fail('invalid_setting', { setting: 'places' });
    const values = input['values'];
    if (!Array.isArray(values) || values.length === 0) fail('invalid_hours');
    let minutes = 0;
    for (const value of values) {
      const text = numberText(value, 'invalid_hours');
      minutes += text.includes(':') ? hhmmMinutes(text) : decimalMinutes(text);
    }
    return { ...duration(minutes), decimal: formatDecimal(minutes, places as 1 | 2) };
  });
}

/** The chart of 1 to 60 minutes as decimal hours, to 2 places and to 1 (§1). */
export function minutesChart(): { minute: number; hundredths: string; tenths: string }[] {
  return Array.from({ length: 60 }, (_, index) => ({
    minute: index + 1,
    hundredths: formatDecimal(index + 1),
    tenths: formatDecimal(index + 1, 1),
  }));
}

// ---------------------------------------------------------------------------
// CSV export (§11)

const CSV_HEADER = [
  'type',
  'label',
  'punches',
  'break_min',
  'minutes',
  'hhmm',
  'decimal',
  'regular_hhmm',
  'overtime_hhmm',
  'regular_pay',
  'overtime_pay',
  'gross_pay',
  'flags',
] as const;

type CsvRow = Partial<Record<(typeof CSV_HEADER)[number], string | number>>;

/** A leading quote stops spreadsheet programs from running a cell as a formula. */
export const csvCell = (value: string): string => (/^[=+\-@]/.test(value) ? `'${value}` : value);

const clockText = (minutes: number): string => `${pad(intDiv(minutes, 60))}:${pad(minutes % 60)}`;

function csvLines(rows: CsvRow[]): string {
  const lines = rows.map((row) =>
    CSV_HEADER.map((column) => csvCell(String(row[column] ?? ''))).join(','),
  );
  return [CSV_HEADER.join(','), ...lines].map((line) => `${line}\n`).join('');
}

export function exportCsv(input: unknown): { csv: string } | EngineError {
  return guard(() => {
    const { days, result } = computeCard(input);
    const dayRows: CsvRow[] = days.map((d) => ({
      type: 'day',
      label: d.date ?? `Day ${d.day + 1}`,
      punches: d.punches.map(([from, to]) => `${clockText(from)}-${clockText(to)}`).join(' '),
      break_min: d.breakMin,
      ...duration(d.minutes),
      flags: d.flags.join(';'),
    }));
    const weekRows: CsvRow[] = result.weeks.map(({ week, ...values }) => ({
      type: 'week',
      label: `Week ${week}`,
      ...values,
    }));
    const rows: CsvRow[] = [
      ...dayRows,
      ...weekRows,
      { type: 'period', label: 'Period', ...result.period },
      ...(result.outside_period
        ? [{ type: 'outside_period', label: 'Outside period', ...result.outside_period }]
        : []),
      ...result.limitations.map((code) => ({ type: 'note', label: code })),
    ];
    return { csv: csvLines(rows) };
  });
}

// ---------------------------------------------------------------------------
// Punches that fall on a clock change (§5)

export interface ClockChangePunch {
  day: number;
  /** Index in the day's `pairs`. */
  pair: number;
  punch: 'in' | 'out';
  /** `skipped`: the local time does not exist. `repeated`: it happens twice. */
  kind: 'skipped' | 'repeated';
}

/**
 * The punches of a dated time card with a zone that fall on a clock change, after rounding and
 * placement, so a page can point at them and ask which of a repeated time is meant. It only
 * reports: a day it cannot read is left out, and `calculateTimeCard` still decides what is valid.
 */
export function clockChangePunches(input: unknown): ClockChangePunch[] {
  const settings = guard(() => readSettings(input));
  if ('error' in settings) return [];
  const { zone, start, rounding } = settings;
  if (zone === null || start === null) return [];
  return settings.days.flatMap((row) => {
    if (!isObject(row)) return [];
    const day = row['day'];
    if (typeof day !== 'number' || !Number.isInteger(day)) return [];
    const placed = guard(() => {
      const { punches, allow24h } = readShape(row);
      return placeDay(readClocks(punches), day * DAY, rounding, allow24h);
    });
    if ('error' in placed) return [];
    return placed.flatMap((pair, index) =>
      (['in', 'out'] as const).flatMap((punch): ClockChangePunch[] => {
        const times = instantsOf(zone, start + pair[punch]).length;
        if (times === 1) return [];
        return [{ day, pair: index, punch, kind: times === 0 ? 'skipped' : 'repeated' }];
      }),
    );
  });
}

/**
 * True when a clock change can fall on or near the shifts of one day, at any rounding, so that the
 * zone matters to that day. Like `clockChangePunches` it only reports. `row` is a day of the input of
 * `calculateTimeCard`. False without a zone or with a date that cannot be read.
 */
export function clockChangeNear(startDate: string, zone: string, row: Obj): boolean {
  const start = parseDate(startDate);
  if (start === null || !(TIME_ZONES as readonly string[]).includes(zone)) return false;
  const day = typeof row['day'] === 'number' ? row['day'] : 0;
  const span = guard(() => {
    const { punches, allow24h } = readShape(row);
    const clocks = readClocks(punches);
    const placed = [0, 5, 6, 15].flatMap((step) => placeDay(clocks, 0, step, allow24h));
    return {
      first: Math.min(...placed.map((pair) => pair.in)),
      last: Math.max(...placed.map((pair) => pair.out)),
    };
  });
  // A day that cannot be read: each pair starts within a day of the one before and lasts at most one.
  const pairs = Array.isArray(row['pairs']) ? row['pairs'].length : 0;
  const { first, last } = 'error' in span ? { first: 0, last: (2 * pairs + 1) * DAY } : span;
  if (first > last) return false;
  // Local times read as UTC: these zones are behind UTC, by less than 12 hours.
  const midnight = start + day * DAY;
  return offsetAt(zone, midnight + first) !== offsetAt(zone, midnight + last + DAY / 2);
}

// ---------------------------------------------------------------------------
// Showing a typed time back to the user

/** A typed clock time as minutes after midnight (§2), or null when it cannot be read. */
export function readClock(value: unknown): number | null {
  const read = guard(() => parseClock(value));
  return typeof read === 'number' ? read : null;
}

/** Minutes after midnight, 0–1439, as a 12-hour time such as "5:30 PM". */
export function formatClock(minutes: number): string {
  const hour = intDiv(minutes, 60) % 12 || 12;
  return `${hour}:${pad(mod(minutes, 60))} ${minutes < DAY / 2 ? 'AM' : 'PM'}`;
}
