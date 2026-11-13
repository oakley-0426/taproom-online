"""Synthetic geometric tests: no OCR tools, fonts, business data or network."""
import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location("material_ocr", Path(__file__).resolve().parents[1] / "scripts/material-ocr.py")
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class TableRuleTests(unittest.TestCase):
    def setUp(self):
        self.width, self.height = 1000, 600
        self.data = bytearray([255]) * (self.width * self.height)

    def rectangle(self, left, top, right, bottom):
        for y in range(top, bottom):
            self.data[y * self.width + left:y * self.width + right] = bytes(right - left)

    def covered(self, boxes, x, y):
        return any(left <= x <= right and top <= y <= bottom for left, top, right, bottom in boxes)

    def test_grid_removed_and_independent_text_preserved(self):
        for y in (120, 300, 500):
            self.rectangle(40, y, 960, y + 3)
        for x in (40, 500, 958):
            self.rectangle(x, 120, x + 3, 503)
        # Stand-ins for separate text strokes never reach the long-rule threshold.
        self.rectangle(150, 200, 170, 250)
        self.rectangle(250, 200, 270, 250)
        boxes = module.table_rule_boxes(bytes(self.data), self.width, self.height)
        self.assertTrue(self.covered(boxes, 200, 121))
        self.assertTrue(self.covered(boxes, 501, 220))
        self.assertFalse(self.covered(boxes, 160, 230))
        self.assertFalse(self.covered(boxes, 260, 230))

    def test_thick_fills_and_short_text_strokes_preserved(self):
        self.rectangle(0, 20, 1000, 70)
        self.rectangle(150, 220, 175, 270)
        boxes = module.table_rule_boxes(bytes(self.data), self.width, self.height)
        self.assertEqual(boxes, [])

    def test_isolated_long_strokes_are_not_a_grid(self):
        self.rectangle(40, 120, 960, 123)
        self.rectangle(500, 120, 503, 503)
        self.assertEqual(module.table_rule_boxes(bytes(self.data), self.width, self.height), [])

    def test_blank_and_invalid_masks(self):
        self.assertEqual(module.table_rule_boxes(bytes(self.data), self.width, self.height), [])
        self.assertEqual(module.table_rule_boxes(b"", self.width, self.height), [])


if __name__ == "__main__":
    unittest.main()
