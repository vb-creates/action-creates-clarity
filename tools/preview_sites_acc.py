"""Run the actual Sites gateway + ACC owner routes on new synthetic data only."""
import json
import os
import secrets
import subprocess
import tempfile
import threading
from contextlib import ExitStack
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parent.parent


def main():
    exists = Path.exists
    with ExitStack() as stack:
        stack.enter_context(patch.object(Path, "exists", lambda p: False if p.name == ".env" else exists(p)))
        stack.enter_context(patch.dict(os.environ, {"ACC_AI_MODE": "offline", "OPENAI_API_KEY": "",
            "SOCIALDATA_API_KEY": "", "ACC_SOCIAL_PROVIDER": "disabled", "OPENAI_MODEL": "offline-only"}))
        from tools.sites_synthetic_fixture import create_fixture, close_fixture
        from tools.sites_backend_boundary import protect_handler
        from src.owner_routes import make_owner_handler
        from tools.private_owners_runtime import offline_runtime
        temporary_root = ROOT / ".tmp" / "sites-preview"
        temporary_root.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(prefix="acc-sites-synthetic-", dir=temporary_root) as directory:
            if not Path(directory).resolve().is_relative_to(temporary_root.resolve()):
                raise ValueError("Synthetic preview must stay within its temporary workspace.")
            registry, bridge = create_fixture(directory)
            try:
                paths = [o.db.path for o in registry.owners.values()]
                backups = [Path(directory) / (o.id + "-backup.sqlite3") for o in registry.owners.values()]
                with offline_runtime(paths, backups=backups):
                    token = secrets.token_urlsafe(48)
                    handler = protect_handler(make_owner_handler(registry, project_bridge=bridge), token=token,
                        site_origin="https://acc-preview.example", site_user="synthetic-sites-owner")
                    with ThreadingHTTPServer(("127.0.0.1", 0), handler) as backend:
                        threading.Thread(target=backend.serve_forever, daemon=True).start()
                        child = subprocess.Popen(["node", str(ROOT / "sites/acc-web/scripts/local-preview.mjs")],
                                                 stdin=subprocess.PIPE, text=True, cwd=ROOT)
                        try:
                            child.stdin.write(json.dumps({"backend": f"http://127.0.0.1:{backend.server_port}", "token": token}) + "\n")
                            child.stdin.flush()
                            child.wait()
                        finally:
                            child.terminate()
                            child.wait()
                            child.stdin.close()
                            backend.shutdown()
            finally:
                close_fixture(registry)


if __name__ == "__main__":
    main()
