import unittest
from calc import average, percent


class CalcTest(unittest.TestCase):
    def test_average(self):
        self.assertEqual(average([1, 2, 3]), 2)
        self.assertEqual(average([]), 0)

    def test_percent(self):
        self.assertEqual(percent(1, 4), 25.0)


if __name__ == "__main__":
    unittest.main()
