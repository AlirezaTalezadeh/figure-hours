# Figure Hours

[![Figure Hours: time card and work hours calculators](figure-hours.jpg)](https://figurehours.com/)

**[figurehours.com](https://figurehours.com/)** has free calculators for hourly workers and small employers in the United States. They add up work hours, take off unpaid breaks, and show overtime and gross pay under the federal weekly rule. No account is needed.

## The calculators

| Calculator | What it answers |
|---|---|
| [Time card](https://figurehours.com/time-card-calculator/) | How many hours did I work in one or two weeks, and what is the gross pay? Paste rows from a spreadsheet, print the card or download a CSV. |
| [Work hours](https://figurehours.com/hours-calculator/) | How long is a shift from a start time to an end time, minus the break? Night shifts included. |
| [Overtime](https://figurehours.com/overtime-calculator/) | What is my pay at time and a half for the hours over 40 in a week? |
| [Decimal hours](https://figurehours.com/decimal-hours-calculator/) | What is 7:45 in decimal hours for payroll? It works the other way too. |

### A week on the time card

[![The time card calculator with five shifts filled in. It shows 42:00 total hours, 2:00 of overtime and $967.50 gross pay at $22.50 an hour.](images/time-card.png)](https://figurehours.com/time-card-calculator/)

### The other three, on a phone

![Three phone screens. Work hours: 9:00 AM to 5:30 PM with a 30-minute break is 8:00. Overtime: 45 hours at $20 an hour is $950.00 gross pay. Decimal hours: 7:45 is 7.75.](images/phone-calculators.png)

## How it works

- **Your numbers stay with you.** The math runs in your browser. The times and pay rates you type are not sent to a server.
- **One program does all the math.** The four calculators share one engine, so the same entries give the same answer everywhere.
- **Every rule is written down.** [How we calculate](https://figurehours.com/how-we-calculate/) explains rounding, breaks, workweeks and clock changes, with links to the official sources.
- **The engine is tested against 120 worked cases.** They are in this repository, so you can check them yourself.

## Check the math yourself

This repository holds the calculation part of the site:

| File | What it is |
|---|---|
| [`time-engine.ts`](time-engine.ts) | The program that does all the time and money math |
| [`RULES.md`](RULES.md) | The exact rules it follows, step by step |
| [`cases.json`](cases.json) | 120 cases, each with its entries and the expected result |
| [`check.ts`](check.ts) | Runs every case and compares the results |

With [Node.js](https://nodejs.org/) 22.18 or newer there is nothing to install:

```sh
node check.ts
```

It should print `120 of 120 cases passed`.

## What it does not do

The calculators cover federal weekly overtime only. They leave out daily and state overtime, double time, tips, bonuses, taxes and deductions. The results are general information, not legal or payroll advice.

AI tools helped write the code and the text. No lawyer or payroll professional has reviewed the site.

## Found a mistake?

Please tell us which calculator you used, what you typed and what you expected. The address is on the [contact page](https://figurehours.com/contact/).

---

Built with [Astro](https://astro.build/) and TypeScript as a static site. The code of the pages themselves is not in this repository.

The code is here to read and check. It has no open-source license, so please ask before you reuse it.
