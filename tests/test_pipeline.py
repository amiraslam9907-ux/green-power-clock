"""Tests for the daily job. They use made-up data and no internet:  python -m unittest discover tests"""
import sqlite3
import sys
import unittest
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "pipeline"))
import update as job

START = int(datetime(2026, 5, 31, 22, tzinfo=timezone.utc).timestamp())  # 1 June 2026, 00:00 in Germany
IDS = {s[0]: i for i, s in job.SERIES.items()}


def files(days=6, change=None):
    """Flat days with a sunny peak from 12:00 to 15:00. `change(name, hour_index, value)` can alter any value."""
    out = []
    for name, sid in IDS.items():
        points = []
        for i in range(days * 24):
            peak = 12 <= i % 24 < 15
            value = {"load": 50_000, "fc_load": 50_000, "solar": 20_000 if peak else 0, "wind_onshore": 8_000, "wind_offshore": 2_000,
                     "hydro": 2_000, "biomass": 4_000, "other_renewable": 500,
                     "fc_wind_solar": 30_000 if peak else 10_000, "price": 20 if peak else 80}[name]
            points.append([(START + i * 3600) * 1000, change(name, i, value) if change else value])
        out.append((sid, points))
    return out


class PipelineTest(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.executescript((job.ROOT / "pipeline" / "schema.sql").read_text("utf-8"))

    def run_job(self, data):
        count = job.store(self.db, data)
        job.transform(self.db)
        return count

    def test_picks_the_sunny_hours(self):
        self.run_job(files())
        rows = self.db.execute("SELECT day, pick_hour, best_hour, right_pick, cheaper, ROUND(pick_share, 1) FROM daily").fetchall()
        self.assertEqual(rows, [(f"2026-06-0{d}", 12, 12, 1, 1, 73.0) for d in (4, 5, 6)])  # the first 3 days have no earlier values

    def test_wrong_forecast_counts_as_a_miss(self):
        morning = lambda name, i, v: (30_000 if 7 <= i % 24 < 10 else 10_000) if name == "fc_wind_solar" and i >= 120 else v
        self.run_job(files(change=morning))
        self.assertEqual(self.db.execute("SELECT pick_hour, best_hour, right_pick FROM daily WHERE day = '2026-06-06'").fetchone(), (7, 12, 0))

    def test_running_twice_changes_nothing(self):
        first, second = self.run_job(files()), self.run_job(files())
        self.assertEqual((first["added"], second["added"], second["changed"]), (6 * 24 * len(IDS), 0, 0))

    def test_corrections_replace_old_values(self):
        self.run_job(files())
        count = self.run_job(files(change=lambda name, i, v: 60_000 if name == "load" and i == 100 else v))
        self.assertEqual((count["added"], count["changed"]), (0, 1))

    def test_missing_hour_excludes_the_day(self):
        self.run_job(files(change=lambda name, i, v: None if name == "solar" and i == 100 else v))
        self.assertEqual([r[0] for r in self.db.execute("SELECT day FROM daily")], ["2026-06-04", "2026-06-06"])

    def test_impossible_values_are_set_aside(self):
        count = self.run_job(files(change=lambda name, i, v: -5 if name == "solar" and i == 100 else v))
        self.assertEqual(count["rejected"], 1)
        self.assertEqual(self.db.execute("SELECT value, reason FROM rejected").fetchall(), [(-5, "outside the believable range")])
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM daily WHERE day = '2026-06-05'").fetchone()[0], 0)

    def test_german_clock_changes(self):
        hour = lambda *a: job.german_time(int(datetime(*a, tzinfo=timezone.utc).timestamp())).strftime("%d %H")
        self.assertEqual([hour(2026, 3, 29, 0), hour(2026, 3, 29, 1)], ["29 01", "29 03"])
        self.assertEqual([hour(2026, 10, 25, 0), hour(2026, 10, 25, 1)], ["25 02", "25 02"])

    def test_old_data_is_not_published(self):
        self.run_job(files())
        fresh, late = datetime(2026, 6, 8, tzinfo=timezone.utc), datetime(2026, 6, 20, tzinfo=timezone.utc)
        job.check(job.summary(self.db, fresh), fresh)
        with self.assertRaises(SystemExit):
            job.check(job.summary(self.db, late), late)


if __name__ == "__main__":
    unittest.main()
