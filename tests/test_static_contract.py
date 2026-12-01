from __future__ import annotations

import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


class StaticContractTests(unittest.TestCase):
    def test_fixed_canvas_sizes_and_templates_exist(self) -> None:
        app = (ROOT / "app.js").read_text(encoding="utf-8")
        html = (ROOT / "index.html").read_text(encoding="utf-8")
        self.assertIn("portrait: { width: 1800, height: 2400", app)
        self.assertIn("square: { width: 2000, height: 2000", app)
        self.assertIn("templateMode: 4", app)
        self.assertIn('id="newTaskTemplateSelect"', html)
        self.assertIn("4图固定布局", html)
        self.assertIn("6图固定布局", html)
        self.assertNotIn('id="alignFourDetailsBtn"', html)
        self.assertNotIn('id="alignSixDetailsBtn"', html)

    def test_person_is_exact_size_static_background(self) -> None:
        html = (ROOT / "index.html").read_text(encoding="utf-8")
        app = (ROOT / "app.js").read_text(encoding="utf-8")
        styles = (ROOT / "styles.css").read_text(encoding="utf-8")
        self.assertIn('id="personCanvas"', html)
        self.assertIn('id="designCanvas"', html)
        self.assertIn("人物图尺寸必须为", app)
        self.assertIn("ctx.drawImage(image, 0, 0)", app)
        self.assertIn("function renderBackground()", app)
        self.assertIn("person-canvas", styles)
        self.assertIn("design-canvas", styles)
        self.assertNotIn("drag = { type: 'person'", app)
        self.assertNotIn("drag = { type: 'circle'", app)

    def test_preview_canvas_and_full_resolution_export_are_separated(self) -> None:
        app = (ROOT / "app.js").read_text(encoding="utf-8")
        self.assertIn("PREVIEW_SCALES = { portrait: 0.30, square: 0.36 }", app)
        self.assertIn("DETAIL_PREVIEW_MAX_EDGE = 800", app)
        self.assertIn("function previewDimensions(layoutKey)", app)
        self.assertIn("function createPreviewSource(image, maxEdge)", app)
        self.assertIn("function renderSceneCache()", app)
        self.assertIn("sceneCacheDirty", app)
        self.assertIn("drawDetailImages(sceneCacheCtx, true)", app)
        self.assertIn("drawOverlayToContext(outputCtx, false, 1, false, false)", app)
        self.assertIn("previewCache.details", app)
        self.assertIn("size.width / rect.width", app)
        self.assertNotIn("outputCtx.drawImage(el.designCanvas", app)

    def test_fixed_slots_are_created_before_images(self) -> None:
        app = (ROOT / "app.js").read_text(encoding="utf-8")
        self.assertIn("function drawEmptySlots(ctx)", app)
        self.assertIn("A.buildSlots(layoutKey, count", app)
        self.assertIn("function reflowFixedSlots()", app)
        self.assertIn("槽位已满", app)
        self.assertNotIn("function alignDetailFramesPreset", app)

    def test_shape_crop_and_text_controls_exist(self) -> None:
        html = (ROOT / "index.html").read_text(encoding="utf-8")
        app = (ROOT / "app.js").read_text(encoding="utf-8")
        for element_id in [
            "detailShapeInput", "rectWidthInput", "rectHeightInput", "cornerRadiusInput",
            "cropScaleInput", "textModeBtn", "textBoxWidthInput", "titleFontSizeInput",
            "descriptionFontSizeInput", "textStrokeColorInput", "textStrokeWidthInput",
        ]:
            self.assertIn(f'id="{element_id}"', html)
        self.assertIn("ctx.roundRect", app)
        self.assertIn("ctx.strokeText", app)
        self.assertIn("detailBoundaryPoint(item", app)

    def test_duplicate_replace_and_global_style_contracts_exist(self) -> None:
        html = (ROOT / "index.html").read_text(encoding="utf-8")
        app = (ROOT / "app.js").read_text(encoding="utf-8")
        for element_id in [
            "duplicateDetailBtn", "replaceDetailBtn", "replaceDetailInput",
            "titleColorInput", "descriptionColorInput", "lineColorInput",
            "anchorColorInput", "circleStrokeColorInput",
        ]:
            self.assertIn(f'id="{element_id}"', html)
        self.assertIn("function duplicateSelectedDetail()", app)
        self.assertIn("function replaceSelectedDetailImage(event)", app)
        self.assertIn("item.cropScale = 1", app)
        self.assertIn("ctx.strokeStyle = style.lineColor", app)
        self.assertIn("ctx.fillStyle = style.titleColor", app)

    def test_version_10_validation_and_old_project_migration_exist(self) -> None:
        app = (ROOT / "app.js").read_text(encoding="utf-8")
        self.assertIn("project.version !== 10", app)
        self.assertIn("if (project.version === 8)", app)
        self.assertIn("工程文件中的固定布局模式无效", app)
        self.assertIn("人物3:4必须为1800×2400", app)
        self.assertIn("人物1:1必须为2000×2000", app)
        self.assertIn("统一样式颜色无效", app)

    def test_detail_styles_are_synchronized_between_layouts(self) -> None:
        app = (ROOT / "app.js").read_text(encoding="utf-8")
        html = (ROOT / "index.html").read_text(encoding="utf-8")
        self.assertIn("SYNCED_DETAIL_VISUAL_FIELDS", app)
        self.assertIn("function syncDetailVisualStyle(assetId, sourceLayoutKey)", app)
        self.assertIn("function normalizeSynchronizedStyles(project)", app)
        self.assertIn("globalStyle()[field + 'Portrait'] = value", app)
        self.assertIn("globalStyle()[field + 'Square'] = value", app)
        self.assertIn("形状、尺寸、圆角和框内裁切会同步到另一个尺寸", html)

    def test_high_resolution_analysis_images_exist(self) -> None:
        app = (ROOT / "app.js").read_text(encoding="utf-8")
        self.assertIn("var boardWidth = 2400", app)
        self.assertIn("function buildAnalysisDetailDataUrls()", app)
        self.assertIn("canvas.width = 1600", app)
        self.assertIn("originalImageDataUrls: buildOriginalDetailDataUrls()", app)
        self.assertIn("imageDataUrls: buildAnalysisDetailDataUrls()", app)

    def test_task_list_and_direct_detail_export_contracts_exist(self) -> None:
        html = (ROOT / "index.html").read_text(encoding="utf-8")
        app = (ROOT / "app.js").read_text(encoding="utf-8")
        task_files = (ROOT / "task_files.js").read_text(encoding="utf-8")
        for element_id in [
            "selectTaskRootBtn", "taskRootMeta", "currentTaskMeta", "newTaskNameInput",
            "newTaskTemplateSelect", "createTaskBtn", "taskList", "exportDetailFilesBtn",
        ]:
            self.assertIn(f'id="{element_id}"', html)
        self.assertIn("function createTaskFromInput()", app)
        self.assertIn("function switchTask(taskId, skipSave)", app)
        self.assertIn("function exportDetailImagesToTask()", app)
        self.assertIn("function exportDetailImages(rootDirectory, task, details)", task_files)
        self.assertNotIn("application/zip", app)
        self.assertNotIn("function buildZip", app)

    def test_numbered_gpt_workflow_contracts_exist(self) -> None:
        html = (ROOT / "index.html").read_text(encoding="utf-8")
        app = (ROOT / "app.js").read_text(encoding="utf-8")
        parser = (ROOT / "copy_import.js").read_text(encoding="utf-8")
        for element_id in [
            "extensionBridgeStatus", "prepareExtensionWorkflowBtn", "deepSeekPromptOutput",
            "batchCopyInput", "batchCopyList", "applyBatchCopyBtn",
        ]:
            self.assertIn(f'id="{element_id}"', html)
        self.assertIn("function buildAnalysisBoardDataUrl()", app)
        self.assertIn("function buildExtensionWorkflowPayload()", app)
        self.assertIn("function onExtensionBridgeMessage(event)", app)
        self.assertIn("C.orderById", app)
        self.assertIn("function orderById(items, expectedCount)", parser)

    def test_cached_elements_exist_in_html(self) -> None:
        html = (ROOT / "index.html").read_text(encoding="utf-8")
        app = (ROOT / "app.js").read_text(encoding="utf-8")
        cache_block = app.split("function cacheElements()", 1)[1].split("function bindEvents()", 1)[0]
        cached_ids = re.findall(r"'([A-Za-z][A-Za-z0-9]+)'", cache_block)
        missing = [element_id for element_id in cached_ids if f'id="{element_id}"' not in html]
        self.assertEqual(missing, [])

    def test_runtime_self_tests_execute(self) -> None:
        app = (ROOT / "app.js").read_text(encoding="utf-8")
        for marker in ["G.selfTest();", "C.selfTest();", "T.selfTest();", "A.selfTest();"]:
            self.assertIn(marker, app)

    def test_required_runtime_files_exist(self) -> None:
        required = [
            "index.html", "styles.css", "app.js", "geometry.js", "copy_import.js",
            "task_files.js", "detail_alignment.js", "portable_server.ps1",
            "start_chrome.bat", "install_extension.bat",
            "check_env.bat", "run_tests.bat",
            "extension/manifest.json", "extension/sidepanel.html", "extension/sidepanel.js",
            "extension/content-designer.js", "extension/content-chatgpt.js",
        ]
        missing = [name for name in required if not (ROOT / name).is_file()]
        self.assertEqual(missing, [])

    def test_no_external_dependencies_in_designer_page(self) -> None:
        html = (ROOT / "index.html").read_text(encoding="utf-8")
        self.assertNotIn("https://", html)
        self.assertNotIn("http://", html)
        for script in ["geometry.js", "copy_import.js", "task_files.js", "detail_alignment.js", "app.js"]:
            self.assertIn(f'script src="{script}"', html)


if __name__ == "__main__":
    unittest.main()
