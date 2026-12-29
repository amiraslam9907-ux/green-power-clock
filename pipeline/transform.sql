-- Rebuilt on every run from the raw readings.
DROP TABLE IF EXISTS hourly;
DROP TABLE IF EXISTS daily;

-- 1. Renewable share per hour: measured, and as the app would have forecast it.
--    Water and biomass have no forecast. Measured data arrives about two days late,
--    so the forecast uses their values from three days earlier.
CREATE TABLE hourly AS
WITH wide AS (
  SELECT r.ts,
    MAX(CASE s.name WHEN 'load'            THEN value END) AS load,
    MAX(CASE s.name WHEN 'solar'           THEN value END) AS solar,
    MAX(CASE s.name WHEN 'wind_onshore'    THEN value END) + MAX(CASE s.name WHEN 'wind_offshore' THEN value END) AS wind,
    MAX(CASE s.name WHEN 'hydro'           THEN value END) + MAX(CASE s.name WHEN 'biomass' THEN value END)
      + COALESCE(MAX(CASE s.name WHEN 'other_renewable' THEN value END), 0) AS steady,
    MAX(CASE s.name WHEN 'fc_load'         THEN value END) AS fc_load,
    MAX(CASE s.name WHEN 'fc_wind_solar'   THEN value END) AS fc_wind_solar,
    MAX(CASE s.name WHEN 'price'           THEN value END) AS price
  FROM reading r JOIN series s ON s.id = r.series_id
  GROUP BY r.ts
)
SELECT h.ts, h.day, h.hour,
  100.0 * (w.solar + w.wind + w.steady) / w.load       AS actual,
  100.0 * (w.fc_wind_solar + p.steady) / w.fc_load     AS forecast,
  100.0 * w.solar / w.load AS solar, 100.0 * w.wind / w.load AS wind,
  w.price / 10.0 AS price_ct
FROM hour h JOIN wide w ON w.ts = h.ts LEFT JOIN wide p ON p.ts = h.ts - 3 * 86400;
CREATE UNIQUE INDEX hourly_ts ON hourly(ts);

-- 2. For each complete day: which 3 hours between 6:00 and 23:00 did the forecast pick, and which were really best?
CREATE TABLE daily AS
WITH complete AS (
  SELECT day, AVG(actual) AS share, AVG(solar) AS solar, AVG(wind) AS wind
  FROM hour LEFT JOIN hourly USING (ts, day, hour)
  GROUP BY day HAVING COUNT(*) >= 23 AND COUNT(*) = COUNT(actual) AND COUNT(*) = COUNT(forecast)
), slot AS (
  SELECT day, ts, hour,
    AVG(forecast) OVER next3 AS forecast, AVG(actual) OVER next3 AS actual, AVG(price_ct) OVER next3 AS price
  FROM hourly JOIN complete USING (day)
  WINDOW next3 AS (PARTITION BY day ORDER BY ts ROWS BETWEEN CURRENT ROW AND 2 FOLLOWING)
), ranked AS (
  SELECT *,
    ROW_NUMBER() OVER (PARTITION BY day ORDER BY forecast DESC, ts) AS by_forecast,
    ROW_NUMBER() OVER (PARTITION BY day ORDER BY actual DESC, ts)   AS by_actual,
    AVG(MIN(100, actual)) OVER (PARTITION BY day) AS typical, AVG(price) OVER (PARTITION BY day) AS typical_price
  FROM slot WHERE hour BETWEEN 6 AND 20
)
SELECT c.day, c.share, c.solar, c.wind,
  p.hour AS pick_hour, MIN(100, p.actual) AS pick_share,   -- above 100% there is nothing left to gain
  b.hour AS best_hour, MIN(100, b.actual) AS best_share,
  p.typical, p.price < p.typical_price AS cheaper,
  MIN(100, b.actual) - MIN(100, p.actual) <= 3 AS right_pick,
  MIN(100, b.actual) - MIN(100, n.actual) <= 3 AS noon_right   -- for comparison: always start at 12:00
FROM complete c
JOIN ranked p ON p.day = c.day AND p.by_forecast = 1
JOIN ranked b ON b.day = c.day AND b.by_actual = 1
JOIN ranked n ON n.day = c.day AND n.hour = 12;
