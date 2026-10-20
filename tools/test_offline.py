"""Run unittest with .env loading disabled and external sockets denied.

Use: python -B tools/test_offline.py discover -s tests -v
All test databases must still be temporary fixtures. No application server starts here.
"""

import ipaddress
import os
import socket
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))


def configure_offline():
    os.environ.update(ACC_AI_MODE="offline", ACC_SOCIAL_PROVIDER="disabled", OPENAI_API_KEY="", SOCIALDATA_API_KEY="")
    original_exists = Path.exists

    def safe_exists(path):
        return False if path == ROOT / ".env" else original_exists(path)

    # Import-time config is the only .env reader. Never inspect or read that file.
    with patch.object(Path, "exists", safe_exists):
        import src.config  # noqa: F401


def allow_loopback(host):
    if host == "localhost":
        return
    try:
        if ipaddress.ip_address(host).is_loopback:
            return
    except ValueError:
        pass
    raise RuntimeError("External network access denied by offline test runner")


if __name__ == "__main__":
    configure_offline()
    original_resolve, original_connect = socket.getaddrinfo, socket.socket.connect

    def resolve(host, *args, **kwargs):
        allow_loopback(host)
        return original_resolve(host, *args, **kwargs)

    def connect(sock, address):
        if sock.family in (socket.AF_INET, socket.AF_INET6):
            allow_loopback(address[0])
        return original_connect(sock, address)

    with patch.object(socket, "getaddrinfo", resolve), patch.object(socket.socket, "connect", connect):
        unittest.main(module=None)
