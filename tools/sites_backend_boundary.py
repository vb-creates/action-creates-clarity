"""Opt-in service boundary around an already constructed ACC owner handler.

No databases, owners, providers, receipts or connections are opened here.
The ordinary localhost handler and its origin rules remain unchanged.
"""
import hmac
import json
import re
import sqlite3
from pathlib import Path
from urllib.parse import urlsplit

ROUTES_PATH = Path(__file__).resolve().parent.parent / "sites/acc-web/route-policy.json"


def protect_handler(base, *, token, site_origin, site_user, allow_local_preview=False, readiness=None):
    url = urlsplit(site_origin)
    local = allow_local_preview and url.scheme == "http" and url.hostname in {"127.0.0.1", "localhost"}
    if (not isinstance(token, str) or len(token) < 32 or not site_user or len(site_user) > 200
            or (url.scheme != "https" and not local) or not url.netloc
            or url.username or url.password or url.path or url.query or url.fragment):
        raise ValueError("Pin a strong service token, exact Sites origin and owner identity.")
    # Shared, reviewed route policy. No broad forwarding to local admin/runtime routes.
    policy = json.loads(ROUTES_PATH.read_text(encoding="utf8"))
    patterns = {method: [re.compile("^(?:" + pattern + ")$") for pattern in values]
                for method, values in policy.items()}

    class HostedHandler(base):
        def log_message(self, *args):
            pass  # Do not log request paths, source identities, tokens or user text.

        def safe_origin(self):
            supplied = self.headers.get("Authorization", "")
            return (hmac.compare_digest(supplied.encode(), ("Bearer " + token).encode())
                    and self.headers.get("X-ACC-Sites-User") == site_user
                    and self.headers.get("Origin") == site_origin)

        def do_GET(self):
            if urlsplit(self.path).path == "/api/hosting-health" and readiness is not None:
                if not self.safe_origin():
                    return self.respond(403, {"error": "Authenticated service access required."})
                try:
                    readiness()
                    return self.respond(200, {"status": "ready", "storage": "ready", "providers": False,
                                              "connected_ingestion": False})
                except (OSError, RuntimeError, ValueError, sqlite3.DatabaseError):
                    return self.respond(503, {"status": "unavailable", "error": "Hosted storage readiness failed."})
            return super().do_GET()

        def parse_request(self):
            if not super().parse_request():
                return False
            self.connection.settimeout(25)
            if not self.safe_origin():
                self.respond(403, {"error": "Authenticated ACC Sites service access required."})
                self.close_connection = True
                return False
            path = urlsplit(self.path).path
            if (not self.path.startswith("/api/") or "%" in path or "\\" in path
                    or not any(p.fullmatch(path) for p in patterns.get(self.command, []))):
                self.respond(403, {"error": "This operation is not enabled for hosted ACC."})
                self.close_connection = True
                return False
            if self.headers.get("Transfer-Encoding") or len(self.headers.get_all("Content-Length", [])) > 1:
                self.respond(400, {"error": "Use one bounded Content-Length."})
                self.close_connection = True
                return False
            try:
                size = int(self.headers.get("Content-Length", "0"))
            except ValueError:
                size = -1
            if not 0 <= size <= 600000 or (self.command != "GET" and size == 0) or (self.command == "GET" and size):
                self.respond(413, {"error": "Use a bounded JSON request."})
                self.close_connection = True
                return False
            return True

    return HostedHandler
