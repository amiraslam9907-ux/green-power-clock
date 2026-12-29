-- Raw data exactly as SMARD publishes it: one row per series and hour. Units: MWh per hour, price in EUR/MWh.
CREATE TABLE IF NOT EXISTS series (
  id   INTEGER PRIMARY KEY,           -- SMARD's own number
  name TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('measured', 'forecast', 'price'))
);
CREATE TABLE IF NOT EXISTS reading (
  series_id INTEGER NOT NULL REFERENCES series(id),
  ts        INTEGER NOT NULL,         -- start of the hour, Unix seconds
  value     REAL NOT NULL,
  PRIMARY KEY (series_id, ts)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS hour (     -- German calendar, so days with a clock change have 23 or 25 hours
  ts   INTEGER PRIMARY KEY,
  day  TEXT NOT NULL,
  hour INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS hour_day ON hour(day);
CREATE TABLE IF NOT EXISTS rejected ( -- values that failed a check; they are kept here, not used
  series_id INTEGER NOT NULL, ts INTEGER NOT NULL, value REAL, reason TEXT NOT NULL,
  PRIMARY KEY (series_id, ts)
);
CREATE TABLE IF NOT EXISTS run (
  finished_at TEXT PRIMARY KEY, files INTEGER, added INTEGER, changed INTEGER, rejected INTEGER
);
