from __future__ import annotations

import json
import threading
import unittest
import urllib.error
import urllib.request
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

import server  # noqa: E402


class ServerTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls._logger_disabled = server.LOGGER.disabled
        server.LOGGER.disabled = True

    @classmethod
    def tearDownClass(cls) -> None:
        server.LOGGER.disabled = cls._logger_disabled

    def test_server_serves_index_and_accepts_client_log(self) -> None:
        httpd = server.build_server("127.0.0.1", 0)
        thread = threading.Thread(target=httpd.serve_forever, daemon=True)
        thread.start()
        host, port = httpd.server_address
        try:
            with urllib.request.urlopen(f"http://{host}:{port}/", timeout=1) as response:
                body = response.read().decode("utf-8")
                self.assertEqual(response.status, 200)
                self.assertIn("服装细节设计器", body)

            payload = json.dumps({"message": "test browser error", "stack": "test stack"}).encode("utf-8")
            request = urllib.request.Request(
                f"http://{host}:{port}/client-log",
                data=payload,
                method="POST",
                headers={"Content-Type": "application/json"},
            )
            with urllib.request.urlopen(request, timeout=1) as response:
                self.assertEqual(response.status, 204)
        finally:
            httpd.shutdown()
            httpd.server_close()
            thread.join(timeout=1)

    def test_server_rejects_invalid_port(self) -> None:
        with self.assertRaisesRegex(ValueError, "port"):
            server.build_server("127.0.0.1", 70000)

    def test_server_rejects_unknown_post_path(self) -> None:
        httpd = server.build_server("127.0.0.1", 0)
        thread = threading.Thread(target=httpd.serve_forever, daemon=True)
        thread.start()
        host, port = httpd.server_address
        try:
            request = urllib.request.Request(
                f"http://{host}:{port}/not-allowed",
                data=b"{}",
                method="POST",
                headers={"Content-Type": "application/json"},
            )
            with self.assertRaises(urllib.error.HTTPError) as context:
                urllib.request.urlopen(request, timeout=1)
            self.assertEqual(context.exception.code, 404)
            context.exception.close()
        finally:
            httpd.shutdown()
            httpd.server_close()
            thread.join(timeout=1)


if __name__ == "__main__":
    unittest.main()
