import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import audio_analyze as aa


class TestGridFit(unittest.TestCase):
    def test_duplicate_and_nonfinite_beats_never_crash(self):
        for bad in (
            [1.0] * 8,
            [1.0, 1.0, 1.5, 1.5, 2.0, 2.0, 2.5, 2.5],
            [0.5, float("nan"), 1.0, 1.5, 2.0, 2.5, 3.0, 3.5],
            [0.5, float("inf"), 1.0, 1.5, 2.0, 2.5, 3.0, 3.5],
            [1.0, 2.0, 3.0],
        ):
            frac, rms, per, off = aa._grid_fit(bad, 5.0)
            self.assertEqual((frac, per, off), (0.0, None, None))
            self.assertGreater(rms, 1e8)

    def test_steady_and_unsorted_beats_fit_period(self):
        beats = [3.5, 0.5, 2.0, 1.0, 4.0, 2.5, 1.5, 3.0]
        frac, rms, per, off = aa._grid_fit(beats, 5.0)
        self.assertEqual(frac, 1.0)
        self.assertLess(rms, 1e-6)
        self.assertAlmostEqual(per, 0.5, places=6)
        self.assertAlmostEqual(off, 0.5, places=6)


if __name__ == "__main__":
    unittest.main()
