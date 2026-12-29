# Green Power Clock

Shows the best time today to run the washing machine, the dishwasher or a car charger in Germany, based on how much of the electricity is renewable.

## How it works
- The app reads forecasts for electricity use, wind and sun directly from [SMARD](https://www.smard.de), the data platform of the Bundesnetzagentur.
- Water and biomass have no forecast, so it uses the latest measured value at the same time of day.
- Renewable share = (wind + sun + water + biomass + other renewables) / electricity use.
- It checks every possible start time and shows the one with the highest average share.

Plain HTML, CSS and JavaScript: no build step, no account, no tracking. It can be installed on a phone and shows the last loaded forecast offline.

## Does it pick the right hours?
Every day, the forecast's pick is compared with what was measured: the greenest 3 hours between 6:00 and 23:00. A pick is "right" if it was the best slot or within 3 points of it. From 4 December 2025 to 26 December 2026:

| | Whole period (388 days) | Nov-Feb (143) | Mar-Oct (245) |
|---|---|---|---|
| This app | 378 | 135 | 243 |
| Always start at 12:00 | 301 | 72 | 229 |

In the sunny months, "just use noon" is nearly as good. The forecast earns its place in winter, when wind decides.

## Daily data job
`.github/workflows/daily.yml` runs `pipeline/update.py` every morning. It uses only Python's standard library and SQLite.

1. **Download** the newest weekly files from SMARD (a full year on the first run).
2. **Check** every value: impossible values are set aside in a `rejected` table, and days with missing hours are left out.
3. **Store** the raw values in SQLite (`pipeline/schema.sql`). Running it twice changes nothing, and later corrections by SMARD replace the old values.
4. **Transform** with SQL window functions (`pipeline/transform.sql`): hourly shares, the best 3-hour slots and daily results.
5. **Publish** `data/history.json`, but only if the data is recent and complete. Otherwise the app keeps the last good file.

Run it: `python pipeline/update.py`. Test it: `python -m unittest discover tests`.

## My refund
Enter your meter readings, price and monthly payment to see whether you'll get money back at the end of the billing year. The yearly use is estimated with the standard German household pattern (BDEW H0), so winter readings don't exaggerate it. These numbers stay on the device.

## Limits
- "Now" is a forecast, not a measurement.
- Tomorrow's wind and sun forecast usually isn't available until the evening.
- The numbers are for Germany as a whole.
- Waiting only lowers your bill if your tariff changes by the hour.

## Files
- `power.js`: data and calculations
- `bill.js`: the My refund page
- `history.js`: the History page
- `pipeline/`, `tests/`: the daily job and its tests
- `app.js`, `index.html`, `styles.css`: the page
- `sw.js`: offline use and updates. Change `VERSION` here **and** in `app.js` for every release.
- `preview.bat`: opens the app on a Windows PC

Data: Bundesnetzagentur | SMARD.de, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Percentages are calculated by this app. Built with AI assistance.
