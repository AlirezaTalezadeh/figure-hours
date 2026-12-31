# Calculation rules, version 2.1

These are the exact rules behind the calculators on [figurehours.com](https://figurehours.com/). `time-engine.ts` follows them, and `cases.json` holds 120 worked cases with the expected results. The plain-English version is on [How we calculate](https://figurehours.com/how-we-calculate/).

## 0. Supported scope (v1)
- **Overtime:** US federal weekly overtime only: hours over a threshold in one fixed workweek, at one hourly rate, times a multiplier. Default threshold 40 hours, multiplier 1.5. Other values are allowed. The page labels them "custom"; that label is page text, not an engine output.
- **Not supported:** daily or state overtime (for example California), double time, more than one rate, bonuses, shift differentials or any other regular-rate adjustment, tips, taxes and deductions. The UI says so next to the result.
- **Time zones (dated mode only):** `America/New_York`, `America/Chicago`, `America/Denver`, `America/Phoenix`, `America/Los_Angeles`, `America/Anchorage`, `Pacific/Honolulu`, `America/Puerto_Rico`. Any other non-empty zone gives `unsupported_time_zone`. In wall-clock mode `zone` is ignored.
- **Workweek:** a fixed, recurring 168-hour period (29 CFR 778.105). v1 supports any start **day** with a start **time of 00:00 only**. A workweek that starts at another hour is unsupported, and the UI says so.

## 1. Units and formats
- Clock times and durations are **integer minutes**. Money is **integer cents**. No binary floating point anywhere.
- Half-up rounding of a non-negative exact fraction p/q to an integer: floor((2p + q) / (2q)). Written `half-up(p/q)` below.
- `hhmm`: `H:MM`, hours not padded and allowed above 24 (`41:00`, `0:05`).
- `decimal`: minutes ÷ 60, rounded half-up to 2 places (or 1 place when `places` is 1), always printed with that many places (`8.00`, `8.3`). With 2 places: v = half-up(minutes × 100 / 60), printed as v ÷ 100, a dot, and v mod 100 as two digits.
- Money: cents c printed as c ÷ 100 (integer division), a dot, and c mod 100 as two digits (`875.00`).
- **JSON types of the output:** `minutes`, `day` and `week` are numbers. `hhmm`, `decimal`, every pay field and `period_gross_pay` are strings. `flags` and `limitations` are arrays, always present (possibly empty) where a shape lists them.
- **Trim** removes leading and trailing tab (U+0009), line feed (U+000A), carriage return (U+000D), space (U+0020) and no-break space (U+00A0), and nothing else.
- **Digits** are ASCII `0`–`9` only. The patterns below say `[0-9]`; an implementation must not use a Unicode digit class (Python's `\d` on `str` also matches other scripts' digits).
- **Size limits** (section 3) keep every value the rules compute with below 2^53, so a JavaScript engine can use ordinary numbers and stay exact. The multiplier and break patterns have no digit limit, but a digit string that long always fails the multiplier's 1.00–3.00 range or the break's comparison with the day's minutes, so ordinary numbers still give the right result.

## 2. Parsing a clock time
1. A missing key or `null` → `missing_punch`; any other value that is not a string → `invalid_time`. Trim, lower-case, delete every `.` (so `a.m.` reads as `am`, and `7.30` as `730`, which is 7:30), in exactly that order, with no second trim (`. 9:00` → `invalid_time`). An empty result → `missing_punch`.
2. If the text ends in `am`, `pm`, `a` or `p` (checked in that order), that sets AM or PM: remove it, then trim again (`9:00  AM` is 9:00 AM).
3. If the rest contains `:`, split it at the first `:`: the hour must be 1–2 digits and the minute exactly 2 digits, else `invalid_time` (`9:5` and `009:00` are invalid). Otherwise, a rest of 1–2 characters is the hour with minute 0, and a rest of 3–4 characters is hour = all but the last two characters, minute = the last two (`930` → 9:30, `1730` → 17:30). Any other length, including 0 → `invalid_time`.
4. Hour and minute must contain only digits, else `invalid_time`. Minute must be 0–59.
5. With AM/PM the hour must be 1–12: 12 AM → 0, 12 PM → 12, other PM hours add 12. Without AM/PM the hour must be 0–23 (`24:00` is invalid). Otherwise `invalid_time`.

Result: minutes after midnight, 0–1439.

## 3. Number inputs
All are strings, trimmed first. A missing key, `null` and a string that is empty after trimming all count as **empty**. A value that is not a string fails its own check below.
- **Rate** (dollars): must match `^([0-9]{1,6}(\.[0-9]{1,2})?|\.[0-9]{1,2})$`, else `invalid_rate`. rate_cents = the value × 100 (exact). 0 is allowed. Empty: no pay on a time card; `invalid_rate` in the overtime calculator, which requires a rate.
- **Multiplier:** empty → 1.5. Otherwise it must match `^[0-9]+(\.[0-9]{1,2})?$` and be from 1.00 to 3.00, else `invalid_multiplier`. mult = the value in hundredths (`1.5` → 150).
- **Hours:** either the `H:MM` form, matching `^[0-9]{1,4}:[0-9]{2}$` with MM ≤ 59 → H × 60 + MM minutes, or the decimal form, matching `^([0-9]{1,4}([.,][0-9]{0,6})?|[.,][0-9]{1,6})$` with `,` read as `.` → half-up(x × 60) minutes. Anything else, including a minus sign → `invalid_hours`. An empty overtime threshold → 40 hours; an empty week value → `invalid_hours`. An overtime threshold and each week of the overtime calculator must also be at most 168 hours (10,080 minutes, compared after conversion), else `invalid_hours`.
- **break_min:** empty = 0. Otherwise it must match `^[0-9]+$`, else `invalid_break`.

## 4. Placing punches on a timeline (time card)
- **Period:** `period_weeks` is 1 or 2. Day d is calendar day d of the period. Day 0 is the workweek start day.
- **Naive timeline:** minutes from day 0 at 00:00 local time, ignoring daylight saving time. Day d starts at d × 1440.
- **Wall-clock mode** (`mode: wall_clock`) uses only the naive timeline.
- **Dated mode** (`mode: dated`): `start_date` must fall on `week_start_day`, else `start_date_not_week_start`. Day d is the local date start_date + d, and naive position p is the local date-time start_date 00:00 + p minutes. With a `zone`, positions are converted to instants (section 5). With an empty or missing `zone` the card stays in dated mode (rows carry `date`, the CSV label is the date, and `start_date_not_week_start` applies), but its minutes are computed exactly as in wall-clock mode, with the limitation `wall_clock_only`.
- **Rounding** (`rounding` 0, 5, 6 or 15; any other value → `invalid_setting`): each punch's clock minutes t become r: q, rem = divmod(t, inc); r = (q + 1) × inc if 2 × rem ≥ inc, else q × inc. Exact halves round up, and 15 gives the 7-minute rule. r can be 1440. Rounding happens before placement. With rounding 0, r = t.
- **Placement within a day.** Pairs are listed in time order. For a rounded clock value r, write c(r) = r mod 1440. For a naive position p and a clock value c (mod always gives 0–1439):
  - at_or_after(p, c) = p + ((c − p) mod 1440), the earliest position at or after p whose clock value is c;
  - after(p, c) = p + ((c − p − 1) mod 1440) + 1, the earliest position strictly after p whose clock value is c.
  - First pair: in = day start + r_in, with r_in not reduced: a first in-time that rounds up to 1440 (23:58 with rounding 15) starts at the next midnight. The shift stays on the row it was typed on and, because it ends after that row's day start + 1440, gets `overnight`. Each later pair: in = at_or_after(previous pair's out, c(r_in)).
  - out = after(in, c(r_out)), except when c(r_in) = c(r_out): then the pair is zero-length (out = in, flag `zero_length`), or, when the day's `allow_24h` is true, out = in + 1440 (1440 minutes, not `zero_length`).
- **Wall minutes** of a pair = out − in on the naive timeline.
- **Row span:** from the row's first in to its last out on the naive timeline may be at most 1440 minutes, else `day_over_24h`. Because each later pair is read as following the one before, pairs typed out of order (`9:00–13:00` then `12:30–17:00`) produce this error instead of a silent next-day shift. A break across midnight is fine: `22:00–23:45` then `0:15–6:00` spans 8 hours. Placement itself never fails; the span is checked after DST conversion (section 6).
- **Zero-length pairs** count for the row span and for `overnight`. They never count for overlap, allocation, the break position or `crosses_workweek_boundary`.

## 5. Daylight saving time (dated mode with a zone)
- Each naive position is converted to an instant using the IANA rules of `zone`:
  - A local time that does not exist (spring-forward gap) → `nonexistent_local_time`.
  - A local time that occurs twice (fall-back repeat) → `ambiguous_local_time`, unless the punch carries `fold_in` / `fold_out`: the number 0 (first occurrence, daylight time) or 1 (second occurrence, standard time). A fold on a time that is not ambiguous is ignored.
  - A pair whose in and out are both ambiguous → `ambiguous_local_time`, even with folds. This is unsupported in v1. A zero-length pair at a repeated time is such a pair.
  - Pairs are converted in list order: a pair's in, then its out, then the both-ambiguous rule, before the next pair.
- **Elapsed minutes** of a pair = out instant − in instant. Compute them from UTC instants. (Trap: in Python, subtracting two aware datetimes that share one tzinfo ignores the offsets.)
- In dated mode with a zone, **elapsed minutes are the hours worked**: totals, workweek allocation, overtime and pay use them. This follows the US Department of Labor position that hours actually worked are counted when clocks change.
- If elapsed ≠ wall minutes for any pair of a day, that day gets flag `dst_shift`.
- **Allocation timeline:** used for workweek allocation, overlap checks and the `crosses_workweek_boundary` flag. In dated mode with a zone it is the instant timeline, counted in minutes after the instant of start_date 00:00 local. Otherwise it is the naive timeline.
- **Wall-clock mode never claims to know DST.** Its results carry the limitation `wall_clock_only`, shown next to the result and in exports.
- Workweek boundaries in dated mode with a zone are local 00:00 on each week start date, converted to instants. 00:00 is never in a gap or repeat in the supported zones. A workweek that contains a clock change therefore lasts 167 or 169 real hours.

## 6. Validation
Checks run in this order, and the first failure is the result:
1. Settings, in this order: `mode`, `period_weeks`, `week_start_day`, `rounding` (each `invalid_setting`); in dated mode only, `zone` (`unsupported_time_zone`) and `start_date` (`invalid_setting` when missing or not a real date written `YYYY-MM-DD`, then `start_date_not_week_start`); the rate (`invalid_rate`); `overtime` (`invalid_setting` unless it is an object, `null` or missing), then its multiplier (`invalid_multiplier`) and threshold (`invalid_hours`); `days` (`invalid_setting` unless it is a list, `null` or missing).
2. Each day, in list order: `invalid_setting` (setting `days`, no `day` key) when the row is not an object; `day_out_of_range` (a missing `day` is reported as `"day": null`); the row's shape (`invalid_setting`: `pairs` when it is missing or not a list of objects, `allow_24h` when it is not `true` or `false`, then pair by pair its `fold_in` and then its `fold_out` when not 0 or 1, in both modes); each pair's in, then its out (`missing_punch`, `invalid_time`); `invalid_break`; placement (section 4, never fails); each pair's DST conversion (section 5: `nonexistent_local_time`, `ambiguous_local_time`); `day_over_24h`; `break_longer_than_shift`.
3. The whole period: `overlapping_punches`, then `break_position_needed`.

| Code | When |
|---|---|
| `missing_punch` | an in or out is missing or empty |
| `invalid_time` | a time fails section 2 |
| `invalid_break` | `break_min` fails section 3 |
| `invalid_rate` | the rate fails section 3 |
| `invalid_multiplier` | the multiplier fails section 3 |
| `invalid_hours` | an hours value fails section 3 |
| `day_out_of_range` | `day` is not a whole number from 0 to 7 × period_weeks − 1, or is not greater than the `day` listed before it |
| `day_over_24h` | the row span (section 4) exceeds 1440 minutes |
| `break_longer_than_shift` | break_min > the sum of the day's pair minutes (section 7) |
| `overlapping_punches` | two intervals of positive length overlap on the allocation timeline: a.start < b.end and b.start < a.end. Touching is allowed. Days are checked in list order, and each interval against the intervals before it (earlier days, then earlier pairs of the same day). The error names the day of the later interval. |
| `break_position_needed` | break_min > 0 and the day's intervals of positive length do not all lie inside one workweek. For this check the time after the period end counts as one more workweek. The user must enter the break as separate punch pairs. The error names the first such day in list order. |
| `unsupported_time_zone`, `start_date_not_week_start`, `nonexistent_local_time`, `ambiguous_local_time` | sections 0, 4 and 5 |
| `invalid_setting` | a setting or the shape of the input is outside section 10. The page never sends one, so this code means a bug in the page. |

An error result is `{"error": code}` plus, only where stated here:
- `"setting": key` on `invalid_setting`, naming the input key: `mode`, `period_weeks`, `week_start_day`, `rounding`, `start_date`, `overtime`, `days`, `pairs`, `allow_24h`, `fold_in`, `fold_out`, `shifts`, `weeks` or `places`.
- `"day": d` on a time-card or export error found while checking a row (step 2, including `invalid_setting` there), and on `overlapping_punches` and `break_position_needed` (the day the table names). d is the row's `day` value as given. There is no pair index.
- `"shift": i` on an hours-calculator error caused by shift i (including `invalid_setting` for its shape), and `"week": i` on an overtime-calculator error caused by week value i (0-based list positions).

Errors found in step 1 (settings), and the not-an-object row, carry no locator. A missing punch never counts as 0.

## 7. Day and workweek totals (time card)
- **Pair minutes:** elapsed minutes in dated mode with a zone, wall minutes otherwise.
- **Day minutes** = the sum of the day's pair minutes − break_min. A day's minutes are shown on the row it was typed on (its `day`), even when part or all of the shift falls in the next day, the next workweek or after the period end.
- **Boundaries** on the allocation timeline: B_0 = 0 (the period start) and B_k for k = 1 … period_weeks: k × 10,080 on the naive timeline, or with a zone the instant of local 00:00 on start_date + 7k. B_(period_weeks) is the period end.
- **Allocation:** every interval of positive length is split at the boundaries. The part between B_(k−1) and B_k counts in workweek k. The part after the period end goes to `outside_period`: it is shown but not counted, overtimed or paid.
- An interval lies inside workweek k when B_(k−1) ≤ start and end ≤ B_k. An interval that ends exactly on a boundary lies in the earlier workweek.
- **Break:** subtracted from the one workweek (or from `outside_period`) that holds all of the day's intervals of positive length; otherwise `break_position_needed`. When a break leaves `outside_period` at 0, there is no `outside_period` object, row or limitation.
- **Flags per day** (in this order, only when true): `overnight` (on the naive timeline some interval ends after the row's day start + 1440), `zero_length`, `dst_shift` (section 5), `crosses_workweek_boundary` (on the allocation timeline some interval has start < B_k < end for some k from 1 to period_weeks; the period end counts, so a shift running past it gets this flag).
- **Workweek minutes** = the sum of its parts − the breaks subtracted from it. **Period minutes** = the sum of the workweek minutes. `outside_period` = the sum of the parts after the period end − the breaks subtracted from it.
- **Overtime** (only with an `overtime` rule), per workweek and never averaged across weeks: threshold minutes from section 3; regular = min(week minutes, threshold); overtime = week minutes − regular.

## 8. Money (only when `rate` is given)
- **Rounding points (the only ones):** per workweek, regular pay = half-up(regular × rate_cents / 60) cents; overtime pay = half-up(overtime × rate_cents × mult / 6000) cents. Weekly gross = regular pay + overtime pay. Period gross = the sum of the weekly grosses. Without an overtime rule, weekly gross = half-up(week minutes × rate_cents / 60), and the regular and overtime fields are left out.
- So displayed lines always add up: two weeks with overtime pay of $28.125 each show $28.13 + $28.13 = $56.26, not $56.25.

## 9. Limitations (time-card and hours results, in this order)
Overtime and decimal results have no `limitations` key. An export writes the time card's limitations as `note` rows.
- `wall_clock_only`: a time card without a zone (wall-clock mode, or dated mode with no zone), and every `hours` result.
- `rounding_applied`: rounding > 0. The page explains that rounding is lawful only if it does not underpay over time (29 CFR 785.48).
- `outside_period`: `outside_period` minutes are above 0.

## 10. Inputs and outputs
Inputs are JSON objects built by the page, never typed as JSON. Every value a person types is a string. Settings that are numbers are JSON integers; how an engine reads a number written with a fraction or exponent (`2.0`, `1e0`), or with more than 15 digits, is not specified and not tested. For every key, missing and `null` mean the same thing. Unknown keys are ignored. A setting outside the values below, or of another JSON type, gives `invalid_setting`.

**time-card input**
- `mode`: `wall_clock` (default) or `dated`.
- `period_weeks`: the number 1 (default) or 2.
- `week_start_day`: `sunday` (default), `monday`, `tuesday`, `wednesday`, `thursday`, `friday` or `saturday`. In wall-clock mode it only names day 0.
- `start_date` (`YYYY-MM-DD`, required) and `zone` (an IANA name from section 0, optional): dated mode only; ignored in wall-clock mode. Missing, `null` and `""` mean no zone. Any other value, including spaces or a non-string, gives `unsupported_time_zone`; the zone is not trimmed.
- `rounding`: the number 0 (default), 5, 6 or 15.
- `days`: a list of `{"day": d, "pairs": [{"in": "9:00", "out": "17:30"}], "break_min": "30", "allow_24h": false}`. A pair may add `"fold_in"` and `"fold_out"` (0 or 1, section 5). `pairs` is required (an empty list is a day with no work); `break_min` and `allow_24h` (`true` or `false`) are optional. Days not listed have no work, and `days` itself may be missing.
- `overtime` (optional): `{"threshold_hours": "40", "multiplier": "1.5"}`. Both keys are optional; empty values take these defaults (section 3).
- `rate` (optional): dollars. Empty means no pay is computed.

**time-card output:** `days` (one per input day, in input order: `day`, plus `date` in dated mode, then `minutes`, `hhmm`, `decimal`, `flags`), `weeks` (one per workweek, `week` = 1 … n: `minutes`, `hhmm`, `decimal`; plus `regular_hhmm` and `overtime_hhmm` with an overtime rule; plus `regular_pay`, `overtime_pay` and `gross_pay` with a rate and an overtime rule, or `gross_pay` alone with a rate and no overtime rule), `period` (`minutes`, `hhmm`, `decimal`, plus `gross_pay` with a rate), `outside_period` (`minutes`, `hhmm`, `decimal`) only when above 0, and `limitations`.

**hours input:** `{"shifts": [{"in": "9:00 AM", "out": "5:00 PM", "break_min": "60", "allow_24h": false}]}`. Each shift is one pair, placed like the first pair of a time-card row on day 0: in = its clock minutes, out = after(in, c(out)), with the same zero-length and `allow_24h` rules. There is no rounding and no dated mode in v1. `shifts` is required and must be a list, else `invalid_setting`. Checks per shift, in list order: shape (`invalid_setting` when the shift is not an object, setting `shifts`, or `allow_24h` is not `true` or `false`), in, out, `invalid_break`, `break_longer_than_shift` (break_min > out − in). **Output:** `shifts` (each: `minutes` = out − in − break_min, `hhmm`, `decimal`, `flags`: `overnight` when out > 1440, then `zero_length`), `total` (`minutes`, `hhmm`, `decimal`) and `limitations` (always `["wall_clock_only"]`).

**overtime input:** `rate` (required), `weeks` (a list of hours values, one per workweek), `threshold_hours` (empty → `40`) and `multiplier` (empty → `1.5`). Checks in order: `invalid_rate`, `invalid_multiplier`, `invalid_hours` for the threshold, `invalid_setting` when `weeks` is missing or not a list, then each week (`invalid_hours` with `"week": i`). Each week is split and paid as in sections 7 and 8. **Output:** `weeks` (each: `week` = 1 … n, `regular_hhmm`, `overtime_hhmm`, `regular_pay`, `overtime_pay`, `gross_pay`) and `period_gross_pay`.

**decimal input:** either `{"hhmm": "7:45", "places": 2}` → `{"decimal": "7.75"}`, or `{"decimal": "7.6"}` → `{"hhmm": "7:36"}`. `places` is the number 1 or 2 (default 2), checked first and in both directions (`invalid_setting`). Exactly one of `hhmm` and `decimal` must be given (missing and `null` count as not given); neither or both → `invalid_hours`. `hhmm` must be the `H:MM` form of section 3, and `decimal` the decimal form; either failing → `invalid_hours`. There is no 168-hour cap here. When a `decimal` contains `,`, the output adds `"notice": "comma_decimal"`. An H:MM output can exceed the H:MM input limit (`9999.999999` → `10000:00`); that is allowed.

**export input:** a time-card input. **Output:** `{"csv": "..."}` (section 11), or the time-card error.

## 11. CSV export schema
- Header: `type,label,punches,break_min,minutes,hhmm,decimal,regular_hhmm,overtime_hhmm,regular_pay,overtime_pay,gross_pay,flags`
- No cell can contain a comma, so nothing is quoted.
- One `day` row per input day. `label` is `Day N` (N = d + 1) in wall-clock mode, or the local date `YYYY-MM-DD` in dated mode (with or without a zone). `punches` holds the entered times (parsed, before rounding) as zero-padded 24-hour `HH:MM-HH:MM` (`9:00 PM` → `21:00`), pairs separated by one space. `break_min` is the whole number (0 when empty). Day rows also fill `minutes`, `hhmm`, `decimal` and `flags` (joined with `;`).
- Then one `week` row per workweek (`Week N`) with `minutes`, `hhmm`, `decimal` and whichever overtime and pay fields the week has; one `period` row (`Period`) with `minutes`, `hhmm`, `decimal` and `gross_pay` when there is a rate; an `outside_period` row (`Outside period`: `minutes`, `hhmm`, `decimal`) only when there is one; then one `note` row per limitation (label = the code).
- Cells that do not apply are empty. Lines end with `\n`, including the last one. Any cell that starts with `=`, `+`, `-` or `@` gets a leading `'`, so spreadsheet programs never run it as a formula.
- Exporting the same state twice gives byte-identical files. The file name may carry a date; the content never does.
