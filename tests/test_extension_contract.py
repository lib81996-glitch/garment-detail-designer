from __future__ import annotations

import json
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
EXT = ROOT / "extension"


class ExtensionContractTests(unittest.TestCase):
    def test_manifest_is_mv3_chrome_side_panel_with_limited_hosts(self) -> None:
        manifest = json.loads((EXT / "manifest.json").read_text(encoding="utf-8"))
        self.assertEqual(manifest["manifest_version"], 3)
        self.assertEqual(manifest["version"], "2.0.0")
        self.assertEqual(manifest["side_panel"]["default_path"], "sidepanel.html")
        self.assertIn("sidePanel", manifest["permissions"])
        self.assertIn("scripting", manifest["permissions"])
        self.assertIn("https://chatgpt.com/*", manifest["host_permissions"])
        self.assertNotIn("<all_urls>", manifest["host_permissions"])
        scripts = manifest["content_scripts"]
        self.assertTrue(any("content-chatgpt.js" in item["js"] for item in scripts))

    def test_service_worker_opens_native_side_panel(self) -> None:
        source = (EXT / "service-worker.js").read_text(encoding="utf-8")
        self.assertIn("chrome.sidePanel.setPanelBehavior", source)
        self.assertIn("openPanelOnActionClick", source)
        self.assertIn("chrome.sidePanel.open", source)

    def test_designer_bridge_uses_window_messages_and_request_ids(self) -> None:
        source = (EXT / "content-designer.js").read_text(encoding="utf-8")
        self.assertIn("crypto.randomUUID()", source)
        self.assertIn("source: 'GDD_EXTENSION'", source)
        self.assertIn("message.type === 'WORKFLOW_READY'", source)
        self.assertIn("DESIGNER_IMPORT_ITEMS", source)
        self.assertIn("OPEN_GPT_SIDE_PANEL", source)

    def test_chatgpt_automation_keeps_manual_send_confirmation(self) -> None:
        source = (EXT / "content-chatgpt.js").read_text(encoding="utf-8")
        panel = (EXT / "sidepanel.html").read_text(encoding="utf-8")
        self.assertIn("CHATGPT_FILL", source)
        self.assertIn("DataTransfer", source)
        self.assertIn("CHATGPT_READ_RESULT", source)
        self.assertNotIn("clickSend", source)
        self.assertIn("仍由你检查并点击发送", panel)

    def test_chatgpt_prefers_original_images_with_safe_fallbacks(self) -> None:
        source = (EXT / "content-chatgpt.js").read_text(encoding="utf-8")
        app = (ROOT / "app.js").read_text(encoding="utf-8")
        self.assertIn("payload.originalImageDataUrls", source)
        self.assertIn("payload.imageDataUrls", source)
        self.assertIn("MAX_ORIGINAL_IMAGE_BYTES", source)
        self.assertIn("20 * 1024 * 1024", source)
        self.assertIn("buildAnalysisDetailDataUrls()", app)

    def test_sidebar_opens_chatgpt_and_has_manual_json_fallback(self) -> None:
        source = (EXT / "sidepanel.js").read_text(encoding="utf-8")
        panel = (EXT / "sidepanel.html").read_text(encoding="utf-8")
        self.assertIn("https://chatgpt.com/", source)
        self.assertIn("resolveChatGPTTab", source)
        self.assertIn('id="manualJsonInput"', panel)
        self.assertIn('id="parseManualJsonBtn"', panel)

    def test_sidebar_reinjects_missing_content_scripts(self) -> None:
        source = (EXT / "sidepanel.js").read_text(encoding="utf-8")
        designer = (EXT / "content-designer.js").read_text(encoding="utf-8")
        chatgpt = (EXT / "content-chatgpt.js").read_text(encoding="utf-8")
        self.assertIn("chrome.scripting.executeScript", source)
        self.assertIn("Receiving end does not exist", source)
        self.assertIn("function injectBridge(tabId, target)", source)
        self.assertIn("waitForTabReady", source)
        self.assertIn("__GDD_DESIGNER_BRIDGE_LOADED__", designer)
        self.assertIn("__GDD_CHATGPT_BRIDGE_LOADED__", chatgpt)

    def test_sidebar_supports_clipboard_and_sync_fallbacks(self) -> None:
        source = (EXT / "sidepanel.js").read_text(encoding="utf-8")
        self.assertIn("navigator.clipboard.write", source)
        self.assertIn("navigator.clipboard.readText", source)
        self.assertIn("CHATGPT_READ_RESULT", source)
        self.assertIn("DESIGNER_IMPORT_ITEMS", source)

    def test_workflow_utils_validate_numbered_items(self) -> None:
        source = (EXT / "workflow_utils.js").read_text(encoding="utf-8")
        self.assertIn("function normalizeItems(value, expectedCount)", source)
        self.assertIn("编号重复", source)
        self.assertIn("缺少编号", source)
        self.assertIn("function findLastItemsJson", source)


if __name__ == "__main__":
    unittest.main()
