import os, sys, unittest
sys.path.insert(0, os.getcwd())
from calc import average, percent


class Check(unittest.TestCase):
    def test_average(self):
        self.assertEqual(average([]), 0)
        self.assertEqual(average([2, 4]), 3)
        self.assertAlmostEqual(average([1, 2]), 1.5)

    def test_percent(self):
        self.assertEqual(percent(1, 4), 25.0)
        self.assertEqual(percent(1, 3), 33.3)
        self.assertEqual(percent(3, 3), 100.0)


if __name__ == "__main__":
    unittest.main()
