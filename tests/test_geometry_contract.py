from __future__ import annotations

import math
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SOURCE = (ROOT / "geometry.js").read_text(encoding="utf-8")


def circle_boundary_point(cx: float, cy: float, radius: float, target_x: float, target_y: float) -> tuple[float, float]:
    if radius <= 0:
        raise ValueError("radius must be > 0")
    dx = target_x - cx
    dy = target_y - cy
    length = math.hypot(dx, dy)
    if length == 0:
        return cx + radius, cy
    return cx + dx / length * radius, cy + dy / length * radius


def point_in_rounded_rect(
    x: float, y: float, cx: float, cy: float, width: float, height: float, radius: float
) -> bool:
    if width <= 0 or height <= 0:
        raise ValueError("width and height must be > 0")
    half_width = width / 2
    half_height = height / 2
    radius = min(max(radius, 0), half_width, half_height)
    dx = abs(x - cx)
    dy = abs(y - cy)
    if dx > half_width or dy > half_height:
        return False
    if radius == 0 or dx <= half_width - radius or dy <= half_height - radius:
        return True
    corner_x = dx - (half_width - radius)
    corner_y = dy - (half_height - radius)
    return corner_x * corner_x + corner_y * corner_y <= radius * radius


def rounded_rect_boundary_point(
    cx: float, cy: float, width: float, height: float, radius: float, target_x: float, target_y: float
) -> tuple[float, float]:
    if width <= 0 or height <= 0:
        raise ValueError("width and height must be > 0")
    dx = target_x - cx
    dy = target_y - cy
    length = math.hypot(dx, dy)
    if length == 0:
        return cx + width / 2, cy
    ux, uy = dx / length, dy / length
    low, high = 0.0, math.hypot(width, height)
    for _ in range(42):
        middle = (low + high) / 2
        if point_in_rounded_rect(cx + ux * middle, cy + uy * middle, cx, cy, width, height, radius):
            low = middle
        else:
            high = middle
    return cx + ux * low, cy + uy * low


def point_to_relative(point_x: float, point_y: float, rect: tuple[float, float, float, float]) -> tuple[float, float]:
    x, y, width, height = rect
    if width <= 0 or height <= 0:
        raise ValueError("rect width and height must be > 0")
    return (point_x - x) / width, (point_y - y) / height


def relative_to_point(relative_x: float, relative_y: float, rect: tuple[float, float, float, float]) -> tuple[float, float]:
    x, y, width, height = rect
    if width <= 0 or height <= 0:
        raise ValueError("rect width and height must be > 0")
    return x + relative_x * width, y + relative_y * height


class GeometryContractTests(unittest.TestCase):
    def test_source_exports_runtime_self_test(self) -> None:
        self.assertIn("function selfTest()", SOURCE)
        self.assertIn("selfTest: selfTest", SOURCE)
        self.assertIn("roundedRectBoundaryPoint: roundedRectBoundaryPoint", SOURCE)
        self.assertIn("pointInRoundedRect: pointInRoundedRect", SOURCE)
        self.assertIn("x: (pointX - rect.x) / rect.width", SOURCE)
        self.assertIn("x: rect.x + relativeX * rect.width", SOURCE)

    def test_reference_geometry_positive(self) -> None:
        self.assertEqual(circle_boundary_point(0, 0, 10, 20, 0), (10, 0))
        edge = rounded_rect_boundary_point(0, 0, 200, 100, 20, 500, 0)
        self.assertAlmostEqual(edge[0], 100, places=5)
        self.assertAlmostEqual(edge[1], 0, places=5)
        diagonal = rounded_rect_boundary_point(0, 0, 200, 100, 20, 500, 500)
        self.assertTrue(point_in_rounded_rect(*diagonal, 0, 0, 200, 100, 20))
        rect = (100, 200, 400, 800)
        relative = point_to_relative(300, 600, rect)
        self.assertEqual(relative, (0.5, 0.5))
        self.assertEqual(relative_to_point(*relative, rect), (300, 600))

    def test_reference_geometry_rejects_invalid_values(self) -> None:
        with self.assertRaisesRegex(ValueError, "radius"):
            circle_boundary_point(0, 0, 0, 1, 1)
        with self.assertRaisesRegex(ValueError, "width"):
            rounded_rect_boundary_point(0, 0, 0, 10, 0, 1, 1)
        with self.assertRaisesRegex(ValueError, "rect"):
            point_to_relative(0, 0, (0, 0, 0, 10))


if __name__ == "__main__":
    unittest.main()
