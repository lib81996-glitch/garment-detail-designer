#!/usr/bin/env python3
"""Local static server for the garment detail designer."""
from __future__ import annotations

import argparse
import json
import logging
import os
import sys
import tempfile
import threading
import webbrowser
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Final

APP_DIR: Final[Path] = Path(__file__).resolve().parent
LOG_PATH: Final[Path] = Path(tempfile.gettempdir()) / "garment_detail_designer.log"
MAX_CLIENT_LOG_BYTES: Final[int] = 64 * 1024


def configure_logging(verbose: bool = False) -> logging.Logger:
    """Configure terminal and file logging and return the app logger."""
    logger = logging.getLogger("garment_detail_designer")
    logger.setLevel(logging.DEBUG if verbose else logging.INFO)
    logger.handlers.clear()

    formatter = logging.Formatter("%(asctime)s | %(levelname)s | %(message)s")
    file_handler = logging.FileHandler(LOG_PATH, encoding="utf-8")
    file_handler.setFormatter(formatter)
    logger.addHandler(file_handler)

    stream_handler = logging.StreamHandler(sys.stdout)
    stream_handler.setFormatter(formatter)
    logger.addHandler(stream_handler)
    return logger


LOGGER = configure_logging(False)


class AppRequestHandler(SimpleHTTPRequestHandler):
    """Serve app files and accept browser error logs."""

    server_version = "GarmentDetailDesigner/1.0"

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(APP_DIR), **kwargs)

    def end_headers(self) -> None:
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def do_POST(self) -> None:  # noqa: N802 - stdlib handler API
        if self.path != "/client-log":
            self.send_error(HTTPStatus.NOT_FOUND)
            return

        length_header = self.headers.get("Content-Length", "0")
        try:
            length = int(length_header)
        except ValueError:
            self.send_error(HTTPStatus.BAD_REQUEST, "Invalid Content-Length")
            return

        if length <= 0 or length > MAX_CLIENT_LOG_BYTES:
            self.send_error(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, "Invalid log payload size")
            return

        try:
            payload = json.loads(self.rfile.read(length).decode("utf-8"))
            message = str(payload.get("message", "unknown browser error"))[:2000]
            stack = str(payload.get("stack", ""))[:8000]
            LOGGER.error("Browser error: %s\n%s", message, stack)
        except (UnicodeDecodeError, json.JSONDecodeError) as exc:
            LOGGER.warning("Rejected malformed browser log: %s", exc)
            self.send_error(HTTPStatus.BAD_REQUEST, "Malformed JSON")
            return

        self.send_response(HTTPStatus.NO_CONTENT)
        self.end_headers()

    def log_message(self, fmt: str, *args) -> None:
        LOGGER.info("%s | %s", self.client_address[0], fmt % args)


def build_server(host: str, port: int) -> ThreadingHTTPServer:
    """Create the HTTP server without starting it."""
    if not 0 <= port <= 65535:
        raise ValueError("port must be between 0 and 65535")
    return ThreadingHTTPServer((host, port), AppRequestHandler)


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Run the local garment detail designer.")
    parser.add_argument("--host", default="127.0.0.1", help="Bind host. Default: 127.0.0.1")
    parser.add_argument("--port", type=int, default=8765, help="Bind port. Default: 8765")
    parser.add_argument("--open", action="store_true", help="Open the default browser after startup")
    parser.add_argument("--verbose", action="store_true", help="Enable verbose logging")
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    global LOGGER
    args = parse_args(argv)
    LOGGER = configure_logging(args.verbose)

    try:
        server = build_server(args.host, args.port)
    except OSError as exc:
        LOGGER.critical("Cannot start server on %s:%s: %s", args.host, args.port, exc)
        return 2
    except ValueError as exc:
        LOGGER.critical("Invalid server configuration: %s", exc)
        return 2

    url = f"http://{args.host}:{args.port}/"
    LOGGER.info("Designer started: %s", url)
    LOGGER.info("Log file: %s", LOG_PATH)

    if args.open:
        threading.Timer(0.4, lambda: webbrowser.open(url)).start()

    try:
        server.serve_forever(poll_interval=0.25)
    except KeyboardInterrupt:
        LOGGER.info("Shutdown requested by user")
    except Exception:
        LOGGER.exception("Unexpected server failure")
        return 1
    finally:
        server.server_close()
        LOGGER.info("Server stopped")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
