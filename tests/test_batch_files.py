from __future__ import annotations

import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BATCH_FILES = (
    "check_env.bat",
    "start_chrome.bat",
    "install_extension.bat",
    "install_chrome_extension.bat",
    "diagnose_chrome.bat",
    "run_tests.bat",
)


def validate_batch_bytes(data: bytes) -> None:
    if any(byte > 127 for byte in data):
        raise ValueError("batch file must be ASCII-only")
    remainder = data.replace(b"\r\n", b"")
    if b"\r" in remainder or b"\n" in remainder:
        raise ValueError("batch file must use CRLF line endings")
    if not data.startswith(b"@echo off\r\n"):
        raise ValueError("batch file must start with @echo off")


class BatchFileTests(unittest.TestCase):
    def test_batch_files_are_ascii_crlf(self) -> None:
        for name in BATCH_FILES:
            with self.subTest(name=name):
                validate_batch_bytes((ROOT / name).read_bytes())

    def test_invalid_batch_encoding_is_rejected(self) -> None:
        with self.assertRaisesRegex(ValueError, "ASCII"):
            validate_batch_bytes("@echo off\n中文".encode("utf-8"))

    def test_portable_launch_does_not_install_python_or_dotnet(self) -> None:
        combined = "\n".join((ROOT / name).read_text(encoding="ascii") for name in BATCH_FILES).lower()
        self.assertNotIn("winget install", combined)
        self.assertNotIn("python.org", combined)
        self.assertNotIn("dotnet-sdk", combined)
        self.assertNotIn("cscript", combined)
        self.assertNotIn("wscript", combined)
        self.assertIn("portable_server.ps1", combined)

    def test_chrome_scripts_detect_common_install_paths(self) -> None:
        installer = (ROOT / "install_chrome_extension.bat").read_text(encoding="ascii")
        launcher = (ROOT / "start_chrome.bat").read_text(encoding="ascii")
        self.assertIn("google\\chrome\\application\\chrome.exe", installer.lower())
        self.assertIn("chrome://extensions/", installer)
        self.assertIn("portable_server.ps1", launcher)

    def test_chrome_launcher_waits_for_server_health(self) -> None:
        launcher = (ROOT / "start_chrome.bat").read_text(encoding="ascii")
        diagnosis = (ROOT / "diagnose_chrome.bat").read_text(encoding="ascii")
        self.assertIn("Invoke-WebRequest", launcher)
        self.assertIn("for /L %%I in (1,1,20)", launcher)
        self.assertIn("portable-server.log", launcher)
        self.assertIn("netstat -ano", diagnosis)
        self.assertIn("HTTP check", diagnosis)

    def test_extension_installer_is_chrome_only(self) -> None:
        script = (ROOT / "install_extension.bat").read_text(encoding="ascii")
        self.assertIn("install_chrome_extension.bat", script)
        self.assertNotIn("edge://extensions/", script)


if __name__ == "__main__":
    unittest.main()
