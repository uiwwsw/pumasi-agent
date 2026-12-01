import os, sys, unittest
sys.path.insert(0, os.getcwd())
from durations import parse_duration, format_duration


class Check(unittest.TestCase):
    def test_parse(self):
        self.assertEqual(parse_duration("1h30m"), 5400)
        self.assertEqual(parse_duration("45s"), 45)
        self.assertEqual(parse_duration("1h2m3s"), 3723)
        self.assertEqual(parse_duration("2h"), 7200)
        self.assertEqual(parse_duration("10m5s"), 605)
        self.assertEqual(parse_duration("0s"), 0)

    def test_round_trip(self):
        for n in (1, 59, 60, 3599, 3600, 86399):
            self.assertEqual(parse_duration(format_duration(n)), n)

    def test_invalid(self):
        for bad in ("", "10", "abc", "5m1h", "1h1h", "1x", "h", "-5s", "1h 30m"):
            with self.assertRaises(ValueError, msg=bad):
                parse_duration(bad)


if __name__ == "__main__":
    unittest.main()
