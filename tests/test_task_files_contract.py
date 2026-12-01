from __future__ import annotations

import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SOURCE = (ROOT / "task_files.js").read_text(encoding="utf-8")


def sanitize_folder_name(value: str) -> str:
    name = value.strip()
    name = re.sub(r'[\\/:*?"<>|]+', '-', name)
    name = re.sub(r'[. ]+$', '', name)
    name = re.sub(r'\s+', ' ', name)
    if not name:
        raise ValueError("任务名称不能为空")
    if re.fullmatch(r'(?i:con|prn|aux|nul|com[1-9]|lpt[1-9])', name):
        name = '_' + name
    return name[:60]


def detail_file_name(title: str, index: int, suffix: str) -> str:
    cleaned = re.sub(r'[\\/:*?"<>|]+', '-', title.strip())
    cleaned = re.sub(r'\s+', '_', cleaned)
    cleaned = re.sub(r'_+', '_', cleaned).strip('_') or 'detail'
    return f"{index + 1:02d}_{cleaned[:48]}.{suffix}"


class TaskFilesContractTests(unittest.TestCase):
    def test_reference_names_are_deterministic(self) -> None:
        self.assertEqual(sanitize_folder_name("  秋季/上新  "), "秋季-上新")
        self.assertEqual(sanitize_folder_name("CON"), "_CON")
        self.assertEqual(detail_file_name("领口/按扣", 0, "jpg"), "01_领口-按扣.jpg")
        self.assertEqual(detail_file_name("前中 拉链", 1, "png"), "02_前中_拉链.png")

    def test_reference_rejects_empty_folder_name(self) -> None:
        with self.assertRaisesRegex(ValueError, "不能为空"):
            sanitize_folder_name("   ")

    def test_source_creates_task_folders_and_writes_direct_images(self) -> None:
        self.assertIn("getDirectoryHandle(DETAIL_DIR, { create: true })", SOURCE)
        self.assertIn("getDirectoryHandle(PERSON_DIR, { create: true })", SOURCE)
        self.assertIn("getDirectoryHandle(EXPORT_DIR, { create: true })", SOURCE)
        self.assertIn("await writeBlob(detailFolder, filename, blob)", SOURCE)
        self.assertNotIn("application/zip", SOURCE)
        self.assertNotIn("removeEntry", SOURCE)

    def test_source_has_task_index_and_permission_checks(self) -> None:
        self.assertIn("_garment_tasks.json", SOURCE)
        self.assertIn("queryPermission", SOURCE)
        self.assertIn("requestPermission", SOURCE)
        self.assertIn("showDirectoryPicker", SOURCE)
        self.assertIn("function selfTest()", SOURCE)


if __name__ == "__main__":
    unittest.main()
