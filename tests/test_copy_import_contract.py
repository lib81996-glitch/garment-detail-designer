from __future__ import annotations

import json
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SOURCE = (ROOT / "copy_import.js").read_text(encoding="utf-8")


def parse_reference(text: str) -> list[dict[str, str]]:
    value = text.strip()
    if value.startswith("```"):
        lines = value.splitlines()
        value = "\n".join(lines[1:-1]).strip()
    parsed = json.loads(value)
    items = parsed if isinstance(parsed, list) else parsed.get("items")
    if not isinstance(items, list) or not 1 <= len(items) <= 6:
        raise ValueError("文案数量必须为 1–6 条")
    result: list[dict[str, str]] = []
    seen: set[str] = set()
    for index, item in enumerate(items):
        number = int(str(item.get("id", index + 1)).lstrip("0") or "0")
        item_id = f"{number:02d}"
        title = str(item.get("title", "")).strip()
        description = str(item.get("description", item.get("desc", ""))).strip()
        if not title or not description:
            raise ValueError("字段缺失")
        if item_id in seen:
            raise ValueError("编号重复")
        seen.add(item_id)
        result.append({"id": item_id, "title": title, "description": description})
    return result


class CopyImportContractTests(unittest.TestCase):
    def test_reference_parser_accepts_numbered_payload(self) -> None:
        payload = '{"items":[{"id":"01","title":"领口按扣结构","description":"领口加入按扣细节，强化整体层次与利落造型。"}]}'
        items = parse_reference(payload)
        self.assertEqual(items[0]["id"], "01")

    def test_reference_parser_rejects_empty_items(self) -> None:
        with self.assertRaisesRegex(ValueError, "1–6"):
            parse_reference('{"items":[]}')

    def test_source_contains_id_mapping_and_prompt_rules(self) -> None:
        self.assertIn("编号必须与图片中的01、02、03", SOURCE)
        self.assertIn("function orderById(items, expectedCount)", SOURCE)
        self.assertIn("缺少文案编号", SOURCE)
        self.assertIn("不得把装饰拉链写成口袋", SOURCE)
        self.assertIn('"id": "01"', SOURCE)
        self.assertIn("空文案必须报错", SOURCE)


if __name__ == "__main__":
    unittest.main()
