"""Sites -> authenticated service -> original ACC owner routes, synthetic stores only."""
import http.client
import json
import os
import secrets
import subprocess
import tempfile
import threading
import unittest
from pathlib import Path
from http.server import ThreadingHTTPServer
from unittest.mock import patch

ROOT = Path(__file__).resolve().parent.parent


class SitesIntegrationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        temporary_root = ROOT / ".tmp" / "sites-tests"
        temporary_root.mkdir(parents=True, exist_ok=True)
        cls.temp = tempfile.TemporaryDirectory(prefix="acc-sites-test-", dir=temporary_root)
        assert Path(cls.temp.name).resolve().is_relative_to(temporary_root.resolve())
        cls.addClassCleanup(cls.temp.cleanup)
        exists = Path.exists
        no_env = patch.object(Path, "exists", lambda p: False if p.name == ".env" else exists(p))
        no_env.start(); cls.addClassCleanup(no_env.stop)
        environment = patch.dict(os.environ, {"ACC_AI_MODE": "offline", "OPENAI_API_KEY": "", "SOCIALDATA_API_KEY": "",
                                             "ACC_SOCIAL_PROVIDER": "disabled", "OPENAI_MODEL": "offline-only"})
        environment.start(); cls.addClassCleanup(environment.stop)
        from tools.sites_synthetic_fixture import create_fixture, close_fixture
        from tools.sites_backend_boundary import protect_handler
        from src.owner_routes import make_owner_handler
        from tools.private_owners_runtime import offline_runtime
        cls.registry, cls.bridge = create_fixture(cls.temp.name)
        cls.addClassCleanup(close_fixture, cls.registry)
        runtime = offline_runtime([o.db.path for o in cls.registry.owners.values()],
            backups=[Path(cls.temp.name) / (o.id + "-backup.sqlite3") for o in cls.registry.owners.values()])
        runtime.__enter__(); cls.addClassCleanup(runtime.__exit__, None, None, None)
        cls.token = secrets.token_urlsafe(48)
        cls.host = ThreadingHTTPServer(("127.0.0.1", 0), protect_handler(
            make_owner_handler(cls.registry, project_bridge=cls.bridge), token=cls.token,
            site_origin="https://acc-preview.example", site_user="synthetic-sites-owner"))
        threading.Thread(target=cls.host.serve_forever, daemon=True).start()
        cls.addClassCleanup(cls.host.server_close); cls.addClassCleanup(cls.host.shutdown)

    def request(self, path, owner="sample-native", method="GET", data=None, headers=None):
        from src.owner_config import digest
        packet = {"backend": f"http://127.0.0.1:{self.host.server_port}", "token": self.token, "path": path,
                  "method": method, "data": data,
                  "headers": {"Origin": "https://acc-preview.example", "Content-Type": "application/json",
                              "X-ACC-Storage-Owner": owner, "X-ACC-Ownership-Manifest": digest(self.registry.manifest), **(headers or {})}}
        output = subprocess.run(["node", str(ROOT / "tests/sites_gateway_client.mjs")],
            input=json.dumps(packet) + "\n", text=True, capture_output=True, check=True, timeout=30)
        return json.loads(output.stdout)

    def test_real_native_conversation_is_saved_and_reopened_without_provider_or_other_owner(self):
        response = self.request("/api/brain-dump/threads", method="POST", data={
            "id": "through-sites", "date": "2026-11-02", "title": "Synthetic gateway conversation"})
        self.assertEqual(response["status"], 201, response)
        result = self.request("/api/brain-dump/threads/through-sites/turns", method="POST", data={
            "text": "SYNTHETIC ONLY: help me choose one small experiment.", "input_method": "text"})
        self.assertEqual(result["status"], 200, result)
        loaded = self.request("/api/brain-dump/threads/through-sites")
        self.assertEqual(loaded["status"], 200, loaded)
        owner = self.registry.owners["sample-native"]
        saved = owner.native.get_brain_dump_thread("through-sites")
        self.assertIn("SYNTHETIC ONLY", json.dumps(saved))
        self.assertEqual(loaded["body"], saved)
        self.assertEqual(loaded["headers"]["x-acc-storage-owner"], owner.id)
        self.assertEqual(self.request("/api/brain-dump/threads/through-sites", "sample-native-two")["status"], 404)

    def test_actual_founder_review_and_revision_conflict_survive_the_gateway(self):
        listing = self.request("/api/project-context")
        self.assertEqual(listing["status"], 200, listing)
        proposal = listing["body"]["proposals"][0]
        data = {"revision": 0, "payload_sha256": proposal["payload_sha256"], "action": "accept", "wording": proposal["text"]}
        path = "/api/project-context/proposals/synthetic-decision/review"
        self.assertEqual(self.request(path, "sample-native-two", "POST", data)["status"], 403)
        result = self.request(path, method="POST", data=data)
        self.assertEqual(result["status"], 200, result)
        self.assertEqual(result["body"]["status"], "accepted")
        self.assertEqual(result["body"]["revision"], 1)
        self.assertFalse(result["body"]["execution_authorized"])
        data.update(action="edit", wording="SYNTHETIC stale edit must be refused.")
        self.assertEqual(self.request(path, method="POST", data=data)["status"], 409)
        reread = self.request("/api/project-context")["body"]["proposals"][0]
        self.assertEqual(reread["wording"], proposal["text"])
        self.assertEqual(reread["review"]["revision"] if "review" in reread else reread["reviews"][-1]["revision"], 1)

    def test_catalog_memory_history_and_capabilities_use_existing_owner_routes(self):
        self.assertEqual(self.request("/api/storage-owners")["body"]["default_selection"], None)
        self.assertEqual(self.request("/api/sessions", "sample-history")["body"][0]["id"], "sample-session")
        self.assertEqual(self.request("/api/memory", "sample-history")["status"], 200)
        cap = self.request("/api/capabilities")["body"]
        self.assertTrue(cap["native_brain_dump"])
        self.assertTrue(cap["project_context_connected"])
        self.assertFalse(cap["providers"])
        self.assertEqual(self.request("/api/sessions", headers={"X-ACC-Ownership-Manifest": "wrong"})["status"], 403)

    def test_direct_backend_cannot_bypass_sites_service_boundary(self):
        for headers in [{}, {"Authorization": "Bearer " + self.token},
                        {"Authorization": "Bearer " + self.token, "X-ACC-Sites-User": "other", "Origin": "https://acc-preview.example"}]:
            connection = http.client.HTTPConnection("127.0.0.1", self.host.server_port, timeout=5)
            connection.request("GET", "/api/storage-owners", headers=headers)
            response = connection.getresponse()
            self.assertEqual(response.status, 403)
            response.read(); connection.close()

    def test_saved_writing_edits_keep_original_source_and_reject_stale_saves(self):
        listing = self.request("/api/writing", "sample-writing")
        self.assertEqual(listing["status"], 200, listing)
        original = listing["body"][0]
        path = "/api/writing/" + original["id"]
        update = {"text": "SYNTHETIC ONLY: revised working draft.", "revision": original["revision"]}
        response = self.request(path, "sample-writing", "PATCH", update)
        self.assertEqual(response["status"], 200, response)
        self.assertEqual(response["body"]["revision"], original["revision"] + 1)
        self.assertEqual(response["body"]["source_quote"], original["source_quote"])
        self.assertEqual(self.request(path, "sample-writing", "PATCH", update)["status"], 409)
        self.assertEqual(self.request(path, "sample-native")["status"], 404)

    def test_boundary_configuration_does_not_open_databases(self):
        from tools.sites_backend_boundary import protect_handler
        from http.server import BaseHTTPRequestHandler
        with self.assertRaises(ValueError):
            protect_handler(BaseHTTPRequestHandler, token="weak", site_origin="http://bad.example", site_user="user")

    def test_today_action_review_retains_source_and_requires_exact_revision(self):
        # Synthetic saved turns only; no AI or actual founder action is invented.
        owner = self.registry.owners["sample-native"]
        native = owner.native
        native.create_brain_dump_thread({"id": "sample-action", "date": "2026-11-02", "title": "Synthetic approval check"})
        with owner.db.connect() as con:
            con.execute("INSERT INTO conversation_turns(id,conversation_id,sequence,speaker,text,input_method,created_at) "
                        "VALUES('sample-user-action','sample-action',1,'user','Compare two sample ideas.','text','2026-11-02T00:00:00+00:00')")
            action = {"action": "Compare two sample ideas.", "reason": "Synthetic hosting approval test.", "sources": [
                {"conversation_id": "sample-action", "turn_id": "sample-user-action", "quote": "Compare two sample ideas.",
                 "text_start": 0, "text_end": len("Compare two sample ideas.")}]}
            con.execute("INSERT INTO conversation_turns(id,conversation_id,sequence,speaker,text,input_method,response_diagnostic,created_at) "
                        "VALUES('sample-assistant-action','sample-action',2,'assistant','Synthetic suggestion.','system',?,'2026-11-02T00:00:01+00:00')",
                        (json.dumps({"business_action": action}),))
        thread = self.request("/api/brain-dump/threads/sample-action")["body"]
        proposal = thread["business_actions"]["proposal"]
        self.assertEqual(proposal["status"], "unsaved")
        path = "/api/brain-dump/threads/sample-action/business-actions/sample-assistant-action/review"
        data = {"proposal_sha256": proposal["proposal_sha256"], "revision": 0, "action": "approve", "wording": action["action"]}
        self.assertEqual(self.request(path, method="POST", data={**data, "proposal_sha256": "wrong"})["status"], 409)
        response = self.request(path, method="POST", data=data)
        self.assertEqual(response["status"], 200, response)
        current = response["body"]["current"]
        self.assertEqual(current["revision"], 1)
        self.assertEqual(current["source_record"]["turn_id"], "sample-assistant-action")
        self.assertFalse(current["execution_authorized"])
        self.assertEqual(self.request(path, "sample-native-two", "POST", data)["status"], 404)


if __name__ == "__main__":
    unittest.main()
