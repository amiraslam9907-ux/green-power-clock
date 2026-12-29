"""Daily job: download SMARD data, check it, store it in SQLite and write data/history.json for the app.

Needs only Python 3.11+. Run it with:  python pipeline/update.py
The database can be deleted at any time: the next run downloads the past year again.
"""
import json
import sqlite3
import sys
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DB, OUT = ROOT / "data" / "power.db", ROOT / "data" / "history.json"
BASE = "https://www.smard.de/app/chart_data"
FIRST_WEEKS, UPDATE_WEEKS = 57, 3   # a new database gets a year; later runs re-read 3 weeks to catch corrections
KEEP_DAYS, MAX_AGE_DAYS = 400, 6

# SMARD number: (name, kind, lowest and highest believable value for Germany in one hour)
SERIES = {
    410: ("load", "measured", 15_000, 110_000),
    4068: ("solar", "measured", 0, 120_000),
    4067: ("wind_onshore", "measured", 0, 110_000),
    1225: ("wind_offshore", "measured", 0, 40_000),
    1226: ("hydro", "measured", 0, 10_000),
    4066: ("biomass", "measured", 0, 15_000),
    1228: ("other_renewable", "measured", 0, 5_000),
    411: ("fc_load", "forecast", 15_000, 110_000),
    5097: ("fc_wind_solar", "forecast", 0, 180_000),
    4169: ("price", "price", -1_000, 5_000),
}


def german_time(ts: int) -> datetime:
    """German clock time by the EU rule, so no time zone files are needed (Windows has none)."""
    utc = datetime.fromtimestamp(ts, timezone.utc)

    def last_sunday(month):  # the change happens at 01:00 UTC
        end = datetime(utc.year, month, 31, 1, tzinfo=timezone.utc)
        return end - timedelta(days=(end.weekday() + 1) % 7)

    return utc + timedelta(hours=2 if last_sunday(3) <= utc < last_sunday(10) else 1)


def fetch(path: str):
    for attempt in range(3):
        try:
            with urllib.request.urlopen(f"{BASE}/{path}", timeout=20) as r:
                return json.load(r)
        except (urllib.error.URLError, TimeoutError, ConnectionError, json.JSONDecodeError):
            if attempt == 2:
                raise
            time.sleep(2 * (attempt + 1))


def download(weeks: int) -> list:
    """-> [(series id, [[milliseconds, value], ...])], one entry per weekly file"""
    with ThreadPoolExecutor(4) as pool:  # few at a time, to be polite to a free service
        index = pool.map(lambda i: (i, fetch(f"{i}/DE/index_hour.json")["timestamps"][-weeks:]), SERIES)
        files = [(i, w) for i, stamps in index for w in stamps]
        return list(pool.map(lambda f: (f[0], fetch(f"{f[0]}/DE/{f[0]}_DE_hour_{f[1]}.json")["series"]), files))


def store(db: sqlite3.Connection, files: list) -> dict:
    """Check and save. Running it twice with the same data changes nothing."""
    db.executemany("INSERT OR REPLACE INTO series VALUES (?, ?, ?)", [(i, s[0], s[1]) for i, s in SERIES.items()])
    count = {"files": len(files), "added": 0, "changed": 0, "rejected": 0}
    for sid, points in files:
        _, _, low, high = SERIES[sid]
        known = {}
        if points:
            known = dict(db.execute("SELECT ts, value FROM reading WHERE series_id = ? AND ts BETWEEN ? AND ?",
                                    (sid, points[0][0] // 1000, points[-1][0] // 1000)))
        good, bad = [], []
        for ms, value in points:
            if value is None:
                continue  # not published yet
            ts = ms // 1000
            if ms % 3_600_000 or not low <= value <= high:
                bad.append((sid, ts, value, "not a full hour" if ms % 3_600_000 else "outside the believable range"))
            else:
                good.append((sid, ts, value))
                count["added"] += ts not in known
                count["changed"] += ts in known and known[ts] != value
        db.executemany("INSERT OR REPLACE INTO reading VALUES (?, ?, ?)", good)
        db.executemany("DELETE FROM rejected WHERE series_id = ? AND ts = ?", [g[:2] for g in good])
        db.executemany("INSERT OR REPLACE INTO rejected VALUES (?, ?, ?, ?)", bad)
        db.executemany("DELETE FROM reading WHERE series_id = ? AND ts = ?", [b[:2] for b in bad])
        count["rejected"] += len(bad)
    return count


def transform(db: sqlite3.Connection):
    newest = db.execute("SELECT MAX(ts) FROM reading").fetchone()[0]
    db.execute("DELETE FROM reading WHERE ts < ?", (newest - KEEP_DAYS * 86400,))
    db.execute("DELETE FROM rejected WHERE ts < ?", (newest - KEEP_DAYS * 86400,))
    db.execute("DELETE FROM hour")
    first = db.execute("SELECT MIN(ts) FROM reading").fetchone()[0]
    stamps = range(first, newest + 1, 3600)  # every hour, so gaps in the data become visible
    db.executemany("INSERT INTO hour VALUES (?, ?, ?)",
                   ((t, (g := german_time(t)).strftime("%Y-%m-%d"), g.hour) for t in stamps))
    db.executescript((ROOT / "pipeline" / "transform.sql").read_text("utf-8"))


def summary(db: sqlite3.Connection, now: datetime) -> dict:
    db.row_factory = sqlite3.Row
    rows = lambda sql: [dict(r) for r in db.execute(sql)]
    days = rows("""SELECT day, ROUND(share) AS share, ROUND(wind) AS wind, ROUND(solar) AS solar,
                     pick_hour, ROUND(pick_share) AS pick_share, best_hour, ROUND(best_share) AS best_share, right_pick
                   FROM (SELECT * FROM daily ORDER BY day DESC LIMIT 30) ORDER BY day""")
    months = rows("""SELECT substr(day, 1, 7) AS month, COUNT(*) AS days, ROUND(AVG(share)) AS share,
                       SUM(right_pick) AS right_picks, ROUND(AVG(pick_share - typical), 1) AS gain
                     FROM daily GROUP BY month ORDER BY month DESC LIMIT 12""")
    total = rows("""SELECT COUNT(*) AS days, SUM(right_pick) AS right_picks, ROUND(AVG(pick_share - typical), 1) AS gain,
                      SUM(cheaper) AS cheaper, SUM(noon_right) AS noon_right, MIN(day) AS first, MAX(day) AS last FROM daily""")[0]
    total["skipped"] = db.execute("""SELECT COUNT(DISTINCT day) FROM hour WHERE day BETWEEN ? AND ?
                                       AND day NOT IN (SELECT day FROM daily)""", (total["first"], total["last"])).fetchone()[0]
    return {"updated": now.isoformat(timespec="seconds"), "total": total, "days": days, "months": months}


def check(result: dict, now: datetime):
    """Stop before publishing something wrong; the app then keeps the last good file."""
    total = result["total"]
    if not total["days"]:
        raise SystemExit("No complete day in the data.")
    age = (now.date() - datetime.strptime(total["last"], "%Y-%m-%d").date()).days
    if age > MAX_AGE_DAYS:
        raise SystemExit(f"The newest complete day is {age} days old: SMARD may have a problem.")
    if total["skipped"] > 0.1 * total["days"]:
        raise SystemExit(f"{total['skipped']} days are incomplete: the data needs a look.")


def main():
    now = datetime.now(timezone.utc)
    DB.parent.mkdir(exist_ok=True)
    db = sqlite3.connect(DB)
    try:
        db.executescript((ROOT / "pipeline" / "schema.sql").read_text("utf-8"))
        weeks = UPDATE_WEEKS if db.execute("SELECT COUNT(*) FROM run").fetchone()[0] else FIRST_WEEKS
        last = db.execute("SELECT MAX(finished_at) FROM run").fetchone()[0]
        if last:  # catch up if the job didn't run for a while
            weeks = min(FIRST_WEEKS, weeks + (now - datetime.fromisoformat(last)).days // 7)
        with db:
            count = store(db, download(weeks))
        transform(db)
        result = summary(db, now)
        check(result, now)
        with db:
            db.execute("INSERT INTO run VALUES (?, ?, ?, ?, ?)", (now.isoformat(timespec="seconds"), *count.values()))
        temp = OUT.with_suffix(".tmp")
        temp.write_text(json.dumps(result, separators=(",", ":")), "utf-8")
        temp.replace(OUT)
    finally:
        db.close()
    print(count, result["total"], sep="\n")


if __name__ == "__main__":
    sys.exit(main())
