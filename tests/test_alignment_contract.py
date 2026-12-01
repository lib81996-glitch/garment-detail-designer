from __future__ import annotations

import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SOURCE = (ROOT / "detail_alignment.js").read_text(encoding="utf-8")

RATIOS = {
    "portrait": {
        4: [(0.18, 0.25, "left"), (0.82, 0.25, "right"), (0.18, 0.67, "left"), (0.82, 0.67, "right")],
        6: [(0.18, 0.20, "left"), (0.82, 0.20, "right"), (0.18, 0.47, "left"), (0.82, 0.47, "right"), (0.18, 0.74, "left"), (0.82, 0.74, "right")],
    },
    "square": {
        4: [(0.17, 0.24, "left"), (0.83, 0.24, "right"), (0.17, 0.67, "left"), (0.83, 0.67, "right")],
        6: [(0.17, 0.19, "left"), (0.83, 0.19, "right"), (0.17, 0.48, "left"), (0.83, 0.48, "right"), (0.17, 0.77, "left"), (0.83, 0.77, "right")],
    },
}


def build_slots(layout_key: str, count: int, width: int, height: int) -> list[dict[str, int | str]]:
    if layout_key not in RATIOS:
        raise ValueError("layoutKey")
    if count not in (4, 6):
        raise ValueError("count")
    if width <= 0 or height <= 0:
        raise ValueError("canvas size")
    return [
        {"x": round(width * x), "y": round(height * y), "side": side}
        for x, y, side in RATIOS[layout_key][count]
    ]


class AlignmentContractTests(unittest.TestCase):
    def test_four_and_six_slots_are_symmetric(self) -> None:
        four = build_slots("portrait", 4, 1800, 2400)
        self.assertEqual(len(four), 4)
        self.assertEqual(four[0]["x"] + four[1]["x"], 1800)
        self.assertEqual(four[0]["y"], four[1]["y"])

        six = build_slots("square", 6, 2000, 2000)
        self.assertEqual(len(six), 6)
        self.assertEqual(six[4]["x"] + six[5]["x"], 2000)
        self.assertEqual(six[4]["y"], six[5]["y"])

    def test_invalid_alignment_inputs_are_rejected(self) -> None:
        with self.assertRaisesRegex(ValueError, "count"):
            build_slots("portrait", 5, 1800, 2400)
        with self.assertRaisesRegex(ValueError, "layoutKey"):
            build_slots("wide", 4, 1800, 2400)
        with self.assertRaisesRegex(ValueError, "canvas size"):
            build_slots("square", 4, 0, 2000)

    def test_runtime_module_exports_self_test(self) -> None:
        self.assertIn("function buildSlots(layoutKey, count, width, height)", SOURCE)
        self.assertIn("function selfTest()", SOURCE)
        self.assertIn("buildSlots: buildSlots", SOURCE)
        self.assertIn("selfTest: selfTest", SOURCE)
        self.assertIn("count must be 4 or 6", SOURCE)


if __name__ == "__main__":
    unittest.main()
