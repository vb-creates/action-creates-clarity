"""Deployment artifact/data boundary and container configuration checks."""
import json
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


class HostedPackagingTests(unittest.TestCase):
    def setUp(self):
        temporary_root = ROOT / ".tmp/hosted-packaging-tests"
        temporary_root.mkdir(parents=True, exist_ok=True)
        self.temp = tempfile.TemporaryDirectory(dir=temporary_root)
        self.assertTrue(Path(self.temp.name).resolve().is_relative_to(temporary_root.resolve()))
        self.addCleanup(self.temp.cleanup)
        self.folder = Path(self.temp.name)

    def test_build_context_only_contains_code_and_declared_configuration(self):
        from tools.prepare_hosted_bundle import prepare
        target = self.folder / "bundle"
        files = prepare(target)
        self.assertIn("tools/hosted_owners.py", files)
        self.assertIn("src/owner_database.py", files)
        self.assertIn("Dockerfile", files)
        for name in files:
            path = Path(name)
            self.assertNotIn(path.suffix, {".sqlite3", ".db", ".jsonl", ".key", ".pem"})
            self.assertNotIn("data", path.parts)
            self.assertNotIn(".codex", path.parts)
            self.assertNotIn(".agents", path.parts)
            self.assertNotEqual(path.name, ".env")
        self.assertEqual((target / "src/owner_database.py").read_bytes(), (ROOT / "src/owner_database.py").read_bytes())
        with self.assertRaises(ValueError):
            prepare(target)

    def test_compose_has_no_public_backend_port_and_readonly_metadata_and_history(self):
        compose = json.loads((ROOT / "deploy/acc-backend/compose.json").read_text())
        app = compose["services"]["backend"]
        self.assertNotIn("ports", app)
        self.assertEqual(app["networks"], ["backend"])
        self.assertTrue(compose["networks"]["backend"]["internal"])
        self.assertTrue(app["read_only"])
        self.assertEqual(app["user"], "10001:10001")
        self.assertEqual(app["cap_drop"], ["ALL"])
        mounts = {m["target"]: m for m in app["volumes"]}
        self.assertTrue(mounts["/var/lib/acc/history"]["read_only"])
        self.assertTrue(mounts["/var/lib/acc/metadata"]["read_only"])
        self.assertTrue(mounts["/var/lib/acc/backups"]["read_only"])
        self.assertTrue(all(not m["bind"]["create_host_path"] for m in app["volumes"]))
        self.assertNotIn("ACC_BACKEND_TOKEN", app["environment"])
        self.assertIn("ACC_BACKEND_TOKEN_FILE", app["environment"])
        self.assertTrue(all("127.0.0.1" in p for p in compose["services"]["proxy"]["ports"]))
        self.assertNotIn("secrets", compose["services"]["proxy"])
        self.assertEqual(compose["services"]["storage"]["network_mode"], "none")

    def test_proxy_has_no_automatic_upstream_retry_or_insecure_tls_setting(self):
        config = (ROOT / "deploy/acc-backend/Caddyfile").read_text()
        self.assertIn("reverse_proxy backend:8010", config)
        self.assertNotIn("lb_try_duration", config)
        self.assertNotIn("tls_insecure_skip_verify", config)
        self.assertNotIn("log {", config)


if __name__ == "__main__":
    unittest.main()
